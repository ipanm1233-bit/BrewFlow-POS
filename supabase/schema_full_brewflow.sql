-- =============================================================================
-- BrewFlow POS — Skema Database Lengkap (Standalone, Idempotent, RLS Per-Role)
-- =============================================================================
-- Jalankan SELURUH isi file ini di Supabase Dashboard -> SQL Editor.
-- 100% STANDALONE & IDEMPOTENT: aman dijalankan pada proyek Supabase baru
-- maupun proyek yang sudah berjalan (tidak menghapus data lama).
--
-- Mencakup:
--   1. Karyawan, Google OAuth, Login Username (rate-limiting 5x/15 mnt), Sesi 7 Hari
--   2. Strict RLS Per-Role (Owner vs Manager vs Cashier) + proteksi kolom password_hash
--   3. RPC Atomik POS: `checkout_order_atomic` (nomor urut harian, unit_hpp historis,
--      potong stok relatif, poin member relatif, kuota voucher atomik)
--   4. RPC Atomik Pembatalan: `cancel_order_atomic` (pulihkan stok, poin, kuota voucher)
--   5. RPC Aman untuk Kasir: `get_pos_stock_levels()` & `get_pos_store_settings()`
--   6. Tabel Multi-Perangkat: `vendors`, `restock_requests`, `operational_notifications`, `whatsapp_logs`
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. TABEL KARYAWAN, AUDIT LOGIN, RATE LIMIT, DAN SESI (STANDALONE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  email text NOT NULL UNIQUE,
  username text UNIQUE,
  password_hash text,
  role text NOT NULL CHECK (role IN ('owner', 'manager', 'head_barista', 'cashier')) DEFAULT 'cashier',
  phone_number text DEFAULT '-',
  is_active boolean NOT NULL DEFAULT true,
  shift text DEFAULT 'Shift Pagi (07:00 - 15:00)',
  position text DEFAULT 'Barista & Kasir',
  employment_status text DEFAULT 'Kontrak',
  monthly_salary numeric(12,2) DEFAULT 0,
  join_date date DEFAULT current_date,
  emergency_contact text DEFAULT '',
  notes text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS username text;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE public.employees DROP CONSTRAINT IF EXISTS employees_role_check;
ALTER TABLE public.employees
  ADD CONSTRAINT employees_role_check
  CHECK (role IN ('owner', 'manager', 'head_barista', 'cashier'));

CREATE UNIQUE INDEX IF NOT EXISTS employees_username_lower_unique_idx
  ON public.employees (lower(trim(username)))
  WHERE username IS NOT NULL AND trim(username) <> '';

CREATE TABLE IF NOT EXISTS public.login_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  username text NOT NULL,
  employee_name text NOT NULL,
  role text NOT NULL,
  owner_email text NOT NULL DEFAULT 'parisramaproject@gmail.com',
  logged_in_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  username text PRIMARY KEY,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_attempt_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.app_sessions (
  token text PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  role text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_sessions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.normalize_employee_email()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.email := lower(trim(NEW.email));
  IF NEW.username IS NOT NULL THEN
    NEW.username := nullif(lower(trim(regexp_replace(NEW.username, '^@+', ''))), '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_employee_email ON public.employees;
CREATE TRIGGER trg_normalize_employee_email
  BEFORE INSERT OR UPDATE OF email, username ON public.employees
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_employee_email();

CREATE OR REPLACE FUNCTION public.get_app_session_token()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT nullif(
    substring(
      coalesce((current_setting('request.headers', true)::jsonb ->> 'x-client-info'), '')
      FROM 'bf-sess=([a-f0-9]{64})'
    ),
    ''
  );
$$;

CREATE OR REPLACE FUNCTION public.get_current_employee_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (
      SELECT lower(trim(e.role::text))
      FROM public.app_sessions s
      JOIN public.employees e ON e.id = s.employee_id
      WHERE s.token = public.get_app_session_token()
        AND s.expires_at > now()
        AND e.is_active = true
      LIMIT 1
    ),
    (
      SELECT lower(trim(e.role::text))
      FROM auth.users u
      JOIN public.employees e
        ON (e.auth_user_id = u.id OR lower(trim(e.email)) = lower(trim(coalesce(u.email, ''))))
      WHERE u.id = auth.uid()
        AND e.is_active = true
      LIMIT 1
    ),
    (
      SELECT lower(trim(p.role::text))
      FROM public.profiles p
      WHERE p.id = auth.uid()
      LIMIT 1
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.get_current_employee_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (
      SELECT e.id
      FROM public.app_sessions s
      JOIN public.employees e ON e.id = s.employee_id
      WHERE s.token = public.get_app_session_token()
        AND s.expires_at > now()
        AND e.is_active = true
      LIMIT 1
    ),
    (
      SELECT e.id
      FROM auth.users u
      JOIN public.employees e
        ON (e.auth_user_id = u.id OR lower(trim(e.email)) = lower(trim(coalesce(u.email, ''))))
      WHERE u.id = auth.uid()
        AND u.email_confirmed_at IS NOT NULL
        AND e.is_active = true
      LIMIT 1
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_employee()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_current_employee_role() IN ('owner', 'manager', 'head_barista', 'cashier');
$$;

CREATE OR REPLACE FUNCTION public.is_active_manager_or_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_current_employee_role() IN ('owner', 'manager');
$$;

CREATE OR REPLACE FUNCTION public.is_active_head_barista_or_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_current_employee_role() IN ('owner', 'head_barista');
$$;

CREATE OR REPLACE FUNCTION public.is_active_calibration_manager()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_current_employee_role() IN ('owner', 'manager', 'head_barista');
$$;

CREATE OR REPLACE FUNCTION public.is_active_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_current_employee_role() = 'owner';
$$;

CREATE OR REPLACE FUNCTION public.get_my_employee_profile()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_confirmed timestamptz;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT lower(trim(coalesce(u.email, ''))), u.email_confirmed_at
  INTO v_email, v_confirmed
  FROM auth.users u
  WHERE u.id = auth.uid()
  LIMIT 1;

  IF v_confirmed IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_email IS NOT NULL AND v_email <> '' THEN
    SELECT (to_jsonb(e) - 'password_hash') || jsonb_build_object('has_password', (e.password_hash IS NOT NULL AND e.password_hash <> ''))
    INTO v_result
    FROM public.employees e
    WHERE lower(trim(e.email)) = v_email
       OR e.auth_user_id = auth.uid()
    LIMIT 1;
  END IF;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.authenticate_employee_username(
  p_username text,
  p_password text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_username text;
  v_emp public.employees%ROWTYPE;
  v_rl public.login_rate_limits%ROWTYPE;
  v_next_attempts integer;
  v_wait_minutes integer;
  v_token text;
BEGIN
  v_clean_username := lower(trim(regexp_replace(coalesce(p_username, ''), '^@+', '')));

  IF v_clean_username = '' OR coalesce(p_password, '') = '' THEN
    RETURN jsonb_build_object('status', 'invalid', 'message', 'Username dan kata sandi wajib diisi.');
  END IF;

  SELECT * INTO v_rl
  FROM public.login_rate_limits
  WHERE username = v_clean_username
  FOR UPDATE;

  IF FOUND AND v_rl.locked_until IS NOT NULL AND v_rl.locked_until > now() THEN
    v_wait_minutes := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_rl.locked_until - now())) / 60.0)::integer);
    RETURN jsonb_build_object(
      'status', 'locked',
      'message', format('Terlalu banyak percobaan gagal. Coba lagi dalam %s menit.', v_wait_minutes)
    );
  END IF;

  SELECT *
  INTO v_emp
  FROM public.employees e
  WHERE lower(trim(coalesce(e.username, ''))) = v_clean_username
  LIMIT 1;

  IF NOT FOUND OR v_emp.password_hash IS NULL OR v_emp.password_hash = '' OR v_emp.password_hash <> crypt(p_password, v_emp.password_hash) THEN
    v_next_attempts := CASE
      WHEN v_rl.username IS NULL THEN 1
      WHEN v_rl.locked_until IS NOT NULL AND v_rl.locked_until <= now() THEN 1
      ELSE v_rl.failed_attempts + 1
    END;

    INSERT INTO public.login_rate_limits (username, failed_attempts, locked_until, last_attempt_at)
    VALUES (
      v_clean_username,
      v_next_attempts,
      CASE WHEN v_next_attempts >= 5 THEN now() + interval '15 minutes' ELSE NULL END,
      now()
    )
    ON CONFLICT (username) DO UPDATE
    SET
      failed_attempts = EXCLUDED.failed_attempts,
      locked_until = EXCLUDED.locked_until,
      last_attempt_at = now();

    IF v_next_attempts >= 5 THEN
      RETURN jsonb_build_object(
        'status', 'locked',
        'message', 'Terlalu banyak percobaan login gagal (5 kali). Akun dikunci sementara selama 15 menit.'
      );
    END IF;

    RETURN jsonb_build_object('status', 'invalid', 'message', 'Username atau kata sandi tidak sesuai.');
  END IF;

  IF v_emp.is_active = false THEN
    RETURN jsonb_build_object(
      'status', 'inactive',
      'message', format('Akun karyawan "%s" (@%s) sedang berstatus Nonaktif. Hubungi Owner.', v_emp.full_name, v_emp.username)
    );
  END IF;

  DELETE FROM public.login_rate_limits WHERE username = v_clean_username;
  DELETE FROM public.app_sessions WHERE expires_at < now();

  v_token := encode(gen_random_bytes(32), 'hex');
  INSERT INTO public.app_sessions (token, employee_id, role, expires_at)
  VALUES (v_token, v_emp.id, v_emp.role::text, now() + interval '7 days');

  INSERT INTO public.login_audit_logs (employee_id, username, employee_name, role, owner_email)
  VALUES (v_emp.id, v_emp.username, v_emp.full_name, v_emp.role::text, 'parisramaproject@gmail.com');

  RETURN jsonb_build_object(
    'status', 'ok',
    'session_token', v_token,
    'employee', (to_jsonb(v_emp) - 'password_hash') || jsonb_build_object('has_password', true)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_app_session_profile()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token text;
  v_emp public.employees%ROWTYPE;
BEGIN
  v_token := public.get_app_session_token();
  IF v_token IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT e.*
  INTO v_emp
  FROM public.app_sessions s
  JOIN public.employees e ON e.id = s.employee_id
  WHERE s.token = v_token
    AND s.expires_at > now()
  LIMIT 1;

  IF NOT FOUND THEN
    DELETE FROM public.app_sessions WHERE token = v_token;
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  IF v_emp.is_active = false THEN
    DELETE FROM public.app_sessions WHERE token = v_token;
    RETURN jsonb_build_object(
      'status', 'inactive',
      'message', format('Akun karyawan "%s" (@%s) sedang berstatus Nonaktif. Hubungi Owner.', v_emp.full_name, coalesce(v_emp.username, v_emp.email))
    );
  END IF;

  UPDATE public.app_sessions
  SET expires_at = now() + interval '7 days'
  WHERE token = v_token;

  RETURN jsonb_build_object(
    'status', 'ok',
    'employee', (to_jsonb(v_emp) - 'password_hash') || jsonb_build_object('has_password', true)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_app_session()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token text;
BEGIN
  v_token := public.get_app_session_token();
  IF v_token IS NOT NULL THEN
    DELETE FROM public.app_sessions WHERE token = v_token;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_all_employee_sessions(
  p_employee_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF NOT public.is_active_owner() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hanya Owner aktif yang dapat mencabut sesi karyawan.');
  END IF;

  IF p_employee_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ID karyawan tidak valid.');
  END IF;

  DELETE FROM public.app_sessions WHERE employee_id = p_employee_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'revoked_count', v_deleted);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_employee_username_credentials(
  p_email text,
  p_username text,
  p_password text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_email text;
  v_clean_username text;
  v_emp_id uuid;
BEGIN
  IF NOT public.is_active_owner() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hanya Owner aktif yang dapat mengatur username & kata sandi karyawan.');
  END IF;

  v_clean_email := lower(trim(coalesce(p_email, '')));
  v_clean_username := nullif(lower(trim(regexp_replace(coalesce(p_username, ''), '^@+', ''))), '');

  IF v_clean_email = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Email karyawan wajib diisi.');
  END IF;

  IF v_clean_username IS NOT NULL AND length(v_clean_username) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Username minimal 3 karakter.');
  END IF;

  IF p_password IS NOT NULL AND trim(p_password) <> '' AND length(trim(p_password)) < 8 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Kata sandi minimal 8 karakter.');
  END IF;

  IF v_clean_username IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE lower(trim(coalesce(e.username, ''))) = v_clean_username
      AND lower(trim(e.email)) <> v_clean_email
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', format('Username "@%s" sudah dipakai karyawan lain.', v_clean_username));
  END IF;

  UPDATE public.employees
  SET
    username = v_clean_username,
    password_hash = CASE
      WHEN v_clean_username IS NULL THEN NULL
      WHEN p_password IS NOT NULL AND trim(p_password) <> '' THEN crypt(p_password, gen_salt('bf', 10))
      ELSE password_hash
    END
  WHERE lower(trim(email)) = v_clean_email
  RETURNING id INTO v_emp_id;

  IF v_emp_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Data karyawan tidak ditemukan di tabel employees. Simpan data karyawan ke Supabase terlebih dahulu.');
  END IF;

  IF v_clean_username IS NULL OR (p_password IS NOT NULL AND trim(p_password) <> '') THEN
    DELETE FROM public.app_sessions
    WHERE employee_id = v_emp_id
      AND token <> coalesce(public.get_app_session_token(), '');
  END IF;
  IF v_clean_username IS NOT NULL THEN
    DELETE FROM public.login_rate_limits WHERE username = v_clean_username;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_all_employees_for_owner()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_rows jsonb;
BEGIN
  v_role := public.get_current_employee_role();
  IF v_role NOT IN ('owner', 'head_barista') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hanya Owner atau Head Barista aktif yang dapat membaca daftar karyawan.');
  END IF;

  IF v_role = 'owner' THEN
    SELECT coalesce(
      jsonb_agg(
        (to_jsonb(e) - 'password_hash')
        || jsonb_build_object('has_password', (e.password_hash IS NOT NULL AND e.password_hash <> ''))
        ORDER BY e.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_rows
    FROM public.employees e;
  ELSE
    -- Head Barista hanya membutuhkan direktori staf untuk pengaturan shift & jatah (tanpa gaji/kredensial)
    SELECT coalesce(
      jsonb_agg(
        (to_jsonb(e) - 'password_hash' - 'monthly_salary' - 'emergency_contact' - 'notes')
        || jsonb_build_object('monthly_salary', 0, 'has_password', false)
        ORDER BY e.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_rows
    FROM public.employees e;
  END IF;

  RETURN jsonb_build_object('ok', true, 'employees', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_employee_by_owner(
  p_id uuid DEFAULT NULL,
  p_previous_email text DEFAULT NULL,
  p_full_name text DEFAULT 'Karyawan',
  p_email text DEFAULT '',
  p_username text DEFAULT NULL,
  p_role text DEFAULT 'cashier',
  p_phone_number text DEFAULT '-',
  p_is_active boolean DEFAULT true,
  p_shift text DEFAULT 'Shift Pagi (07:00 - 15:00)',
  p_position text DEFAULT 'Barista & Kasir',
  p_employment_status text DEFAULT 'Kontrak',
  p_monthly_salary numeric DEFAULT 0,
  p_join_date date DEFAULT current_date,
  p_emergency_contact text DEFAULT '',
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_email text;
  v_clean_prev_email text;
  v_clean_username text;
  v_clean_role text;
  v_existing_id uuid;
  v_saved public.employees%ROWTYPE;
BEGIN
  IF NOT public.is_active_owner() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hanya Owner aktif yang dapat menambah atau mengubah data karyawan.');
  END IF;

  v_clean_email := lower(trim(coalesce(p_email, '')));
  v_clean_prev_email := nullif(lower(trim(coalesce(p_previous_email, ''))), '');
  v_clean_username := nullif(lower(trim(regexp_replace(coalesce(p_username, ''), '^@+', ''))), '');
  v_clean_role := CASE
    WHEN lower(trim(coalesce(p_role, ''))) IN ('owner', 'manager', 'head_barista', 'cashier') THEN lower(trim(p_role))
    ELSE 'cashier'
  END;

  IF v_clean_email = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Email karyawan wajib diisi.');
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT id INTO v_existing_id FROM public.employees WHERE id = p_id LIMIT 1;
  END IF;
  IF v_existing_id IS NULL AND v_clean_prev_email IS NOT NULL THEN
    SELECT id INTO v_existing_id FROM public.employees WHERE lower(trim(email)) = v_clean_prev_email LIMIT 1;
  END IF;
  IF v_existing_id IS NULL THEN
    SELECT id INTO v_existing_id FROM public.employees WHERE lower(trim(email)) = v_clean_email LIMIT 1;
  END IF;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.employees
    SET
      full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
      email = v_clean_email,
      username = CASE WHEN p_username IS NULL THEN username ELSE v_clean_username END,
      role = v_clean_role,
      phone_number = coalesce(nullif(trim(p_phone_number), ''), '-'),
      is_active = coalesce(p_is_active, true),
      shift = coalesce(p_shift, shift),
      position = coalesce(p_position, position),
      employment_status = coalesce(p_employment_status, employment_status),
      monthly_salary = coalesce(p_monthly_salary, 0),
      join_date = coalesce(p_join_date, join_date),
      emergency_contact = coalesce(p_emergency_contact, ''),
      notes = coalesce(p_notes, '')
    WHERE id = v_existing_id
    RETURNING * INTO v_saved;

    IF v_saved.is_active = false THEN
      DELETE FROM public.app_sessions WHERE employee_id = v_saved.id;
    END IF;
  ELSE
    INSERT INTO public.employees (
      full_name, email, username, role, phone_number, is_active, shift,
      position, employment_status, monthly_salary, join_date, emergency_contact, notes
    )
    VALUES (
      coalesce(nullif(trim(p_full_name), ''), 'Karyawan'),
      v_clean_email,
      v_clean_username,
      v_clean_role,
      coalesce(nullif(trim(p_phone_number), ''), '-'),
      coalesce(p_is_active, true),
      coalesce(p_shift, 'Shift Pagi (07:00 - 15:00)'),
      coalesce(p_position, 'Barista & Kasir'),
      coalesce(p_employment_status, 'Kontrak'),
      coalesce(p_monthly_salary, 0),
      coalesce(p_join_date, current_date),
      coalesce(p_emergency_contact, ''),
      coalesce(p_notes, '')
    )
    RETURNING * INTO v_saved;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'employee', (to_jsonb(v_saved) - 'password_hash') || jsonb_build_object('has_password', (v_saved.password_hash IS NOT NULL AND v_saved.password_hash <> ''))
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Email atau username sudah digunakan karyawan lain di Supabase.');
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_employee_by_owner(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_email text;
BEGIN
  IF NOT public.is_active_owner() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hanya Owner aktif yang dapat menghapus karyawan.');
  END IF;

  v_clean_email := lower(trim(coalesce(p_email, '')));
  IF v_clean_email = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Email karyawan tidak valid.');
  END IF;

  DELETE FROM public.employees WHERE lower(trim(email)) = v_clean_email;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Proteksi kolom `password_hash` di level PostgreSQL privilege
GRANT USAGE ON SCHEMA public TO anon, authenticated;
REVOKE ALL ON public.employees FROM anon, authenticated;
GRANT SELECT (
  id, auth_user_id, full_name, email, username, role, phone_number,
  is_active, shift, position, employment_status, monthly_salary,
  join_date, emergency_contact, notes, created_at
) ON public.employees TO anon, authenticated;
GRANT INSERT (
  full_name, email, username, role, phone_number, is_active, shift,
  position, employment_status, monthly_salary, join_date, emergency_contact, notes
) ON public.employees TO anon, authenticated;
GRANT UPDATE (
  full_name, email, username, role, phone_number, is_active, shift,
  position, employment_status, monthly_salary, join_date, emergency_contact, notes
) ON public.employees TO anon, authenticated;
GRANT DELETE ON public.employees TO anon, authenticated;

GRANT SELECT ON public.login_audit_logs TO anon, authenticated;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner can read login audit logs" ON public.login_audit_logs;
CREATE POLICY "Owner can read login audit logs"
  ON public.login_audit_logs FOR SELECT TO anon, authenticated
  USING (public.is_active_owner());

DROP POLICY IF EXISTS "Employees read own or owner reads all" ON public.employees;
CREATE POLICY "Employees read own or owner reads all"
  ON public.employees FOR SELECT TO anon, authenticated
  USING (id = public.get_current_employee_id() OR public.is_active_owner());

DROP POLICY IF EXISTS "Owner can insert employees" ON public.employees;
CREATE POLICY "Owner can insert employees"
  ON public.employees FOR INSERT TO anon, authenticated
  WITH CHECK (public.is_active_owner());

DROP POLICY IF EXISTS "Owner can update employees" ON public.employees;
CREATE POLICY "Owner can update employees"
  ON public.employees FOR UPDATE TO anon, authenticated
  USING (public.is_active_owner()) WITH CHECK (public.is_active_owner());

DROP POLICY IF EXISTS "Owner can delete employees" ON public.employees;
CREATE POLICY "Owner can delete employees"
  ON public.employees FOR DELETE TO anon, authenticated
  USING (public.is_active_owner());

-- Seed akun Owner default (hanya jika belum ada)
INSERT INTO public.employees (full_name, email, role, phone_number, is_active, shift, position, employment_status)
VALUES
  ('Owner BrewFlow', 'parisramaproject@gmail.com', 'owner', '', true, 'Full Access', 'Owner & Founder', 'Tetap')
ON CONFLICT (email) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. TABEL KATEGORI MENU
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  icon_name text NOT NULL DEFAULT 'coffee',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS icon_name text NOT NULL DEFAULT 'coffee';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

-- -----------------------------------------------------------------------------
-- 3. TABEL INVENTORI (BAHAN BAKU, KEMASAN, ASET, OPERASIONAL)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  sku text NOT NULL UNIQUE,
  category_type text NOT NULL DEFAULT 'raw_material',
  expense_category text DEFAULT 'pembelian_bahan_baku',
  unit text NOT NULL DEFAULT 'pcs',
  current_stock numeric(14,2) NOT NULL DEFAULT 0,
  min_stock_threshold numeric(14,2) NOT NULL DEFAULT 0,
  last_purchase_price numeric(14,2) NOT NULL DEFAULT 0,
  asset_condition text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS expense_category text DEFAULT 'pembelian_bahan_baku';
ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS asset_condition text;
ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 4. TABEL MENU & RESEP HPP (BILL OF MATERIALS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.menus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
  name text NOT NULL,
  description text DEFAULT '',
  image_url text,
  selling_price numeric(14,2) NOT NULL DEFAULT 0,
  is_available boolean NOT NULL DEFAULT true,
  visual_tone text DEFAULT 'espresso',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.menus ADD COLUMN IF NOT EXISTS visual_tone text DEFAULT 'espresso';
ALTER TABLE public.menus ADD COLUMN IF NOT EXISTS description text DEFAULT '';
ALTER TABLE public.menus ADD COLUMN IF NOT EXISTS image_url text;
ALTER TABLE public.menus ADD COLUMN IF NOT EXISTS is_available boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.menu_recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id uuid NOT NULL REFERENCES public.menus(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  quantity_needed numeric(14,2) NOT NULL DEFAULT 0
);

-- -----------------------------------------------------------------------------
-- 5. TABEL PELANGGAN / MEMBERSHIP
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone_number text NOT NULL,
  email text DEFAULT '',
  points integer NOT NULL DEFAULT 0,
  tier text NOT NULL DEFAULT 'Silver',
  total_spent numeric(14,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email text DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS points integer NOT NULL DEFAULT 0;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS tier text NOT NULL DEFAULT 'Silver';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS total_spent numeric(14,2) NOT NULL DEFAULT 0;

-- -----------------------------------------------------------------------------
-- 6. TABEL TRANSAKSI POS (ORDERS, ORDER_ITEMS, DAILY SEQUENCE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_order_counters (
  order_date date PRIMARY KEY,
  last_seq integer NOT NULL DEFAULT 0
);
ALTER TABLE public.daily_order_counters ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE,
  cashier_id uuid,
  cashier_name text DEFAULT '',
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text,
  order_type text NOT NULL DEFAULT 'dine_in',
  table_number text DEFAULT '',
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  voucher_code text,
  voucher_discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount numeric(14,2) NOT NULL DEFAULT 0,
  total_amount numeric(14,2) NOT NULL DEFAULT 0,
  points_earned integer NOT NULL DEFAULT 0,
  payment_method text NOT NULL DEFAULT 'cash',
  status text NOT NULL DEFAULT 'completed',
  notes text DEFAULT '',
  stock_deductions_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cashier_name text DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_name text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notes text DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS voucher_code text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS voucher_discount_amount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS points_earned integer NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS stock_deductions_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_id uuid REFERENCES public.menus(id) ON DELETE SET NULL,
  menu_name text DEFAULT '',
  quantity integer NOT NULL DEFAULT 1,
  unit_price numeric(14,2) NOT NULL DEFAULT 0,
  unit_hpp numeric(14,2) NOT NULL DEFAULT 0,
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  notes text
);
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS menu_name text DEFAULT '';
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS unit_hpp numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS notes text;

-- -----------------------------------------------------------------------------
-- 7. TABEL PEMBELIAN & PENGELUARAN (PURCHASES & PURCHASE_ITEMS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_category text NOT NULL DEFAULT 'pembelian_bahan_baku',
  supplier_name text NOT NULL,
  invoice_number text NOT NULL,
  total_cost numeric(14,2) NOT NULL DEFAULT 0,
  payment_method text DEFAULT 'transfer',
  notes text DEFAULT '',
  purchased_by uuid,
  purchased_by_name text DEFAULT '',
  purchase_date timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS expense_category text NOT NULL DEFAULT 'pembelian_bahan_baku';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS payee_type text NOT NULL DEFAULT 'supplier';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS payment_method text DEFAULT 'transfer';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS payment_source text NOT NULL DEFAULT 'kas_cafe';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS payment_term text NOT NULL DEFAULT 'cash_immediate';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'paid';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS paid_by_name text DEFAULT '';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS settlement_payment_method text;
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS settlement_notes text DEFAULT '';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS notes text DEFAULT '';
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS purchased_by_name text DEFAULT '';

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  item_name text DEFAULT '',
  unit text DEFAULT 'pcs',
  quantity numeric(14,2) NOT NULL DEFAULT 1,
  unit_price numeric(14,2) NOT NULL DEFAULT 0
);
ALTER TABLE public.purchase_items ADD COLUMN IF NOT EXISTS item_name text DEFAULT '';
ALTER TABLE public.purchase_items ADD COLUMN IF NOT EXISTS unit text DEFAULT 'pcs';

-- -----------------------------------------------------------------------------
-- 8. TABEL STOCK OPNAME (SCHEDULES, LOGS, DETAILS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_opname_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  frequency text NOT NULL DEFAULT 'daily',
  execution_time text NOT NULL DEFAULT '21:00',
  day_of_week integer,
  day_of_month integer,
  target_category text NOT NULL DEFAULT 'raw_material',
  is_active boolean NOT NULL DEFAULT true,
  is_due_now boolean NOT NULL DEFAULT false,
  last_completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.stock_opname_schedules ADD COLUMN IF NOT EXISTS is_due_now boolean NOT NULL DEFAULT false;
ALTER TABLE public.stock_opname_schedules ADD COLUMN IF NOT EXISTS last_completed_at timestamptz;

CREATE TABLE IF NOT EXISTS public.stock_opname_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid REFERENCES public.stock_opname_schedules(id) ON DELETE SET NULL,
  schedule_title text DEFAULT 'Stock Opname',
  performed_by uuid,
  performed_by_name text DEFAULT '',
  notes text DEFAULT '',
  total_items_checked integer NOT NULL DEFAULT 0,
  discrepancy_count integer NOT NULL DEFAULT 0,
  whatsapp_sent boolean NOT NULL DEFAULT false,
  completed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.stock_opname_logs ADD COLUMN IF NOT EXISTS schedule_title text DEFAULT 'Stock Opname';
ALTER TABLE public.stock_opname_logs ADD COLUMN IF NOT EXISTS performed_by_name text DEFAULT '';
ALTER TABLE public.stock_opname_logs ADD COLUMN IF NOT EXISTS total_items_checked integer NOT NULL DEFAULT 0;
ALTER TABLE public.stock_opname_logs ADD COLUMN IF NOT EXISTS discrepancy_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.stock_opname_logs ADD COLUMN IF NOT EXISTS whatsapp_sent boolean NOT NULL DEFAULT false;

-- Lepas FK ketat pada performed_by / cashier_id / purchased_by jika berasal dari skema lama
DO $$
DECLARE
  v_rec record;
BEGIN
  FOR v_rec IN
    SELECT tc.table_name, tc.constraint_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
     AND tc.table_schema = kcu.table_schema
    WHERE tc.table_schema = 'public'
      AND tc.constraint_type = 'FOREIGN KEY'
      AND (
        (tc.table_name = 'stock_opname_logs' AND kcu.column_name = 'performed_by')
        OR (tc.table_name = 'orders' AND kcu.column_name = 'cashier_id')
        OR (tc.table_name = 'purchases' AND kcu.column_name = 'purchased_by')
      )
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', v_rec.table_name, v_rec.constraint_name);
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS public.stock_opname_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opname_log_id uuid NOT NULL REFERENCES public.stock_opname_logs(id) ON DELETE CASCADE,
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  item_name text DEFAULT '',
  sku text DEFAULT '',
  unit text DEFAULT 'pcs',
  system_stock numeric(14,2) NOT NULL DEFAULT 0,
  actual_stock numeric(14,2) NOT NULL DEFAULT 0,
  variance numeric(14,2) GENERATED ALWAYS AS (actual_stock - system_stock) STORED,
  unit_price numeric(14,2) NOT NULL DEFAULT 0,
  reason text
);
ALTER TABLE public.stock_opname_details ADD COLUMN IF NOT EXISTS item_name text DEFAULT '';
ALTER TABLE public.stock_opname_details ADD COLUMN IF NOT EXISTS sku text DEFAULT '';
ALTER TABLE public.stock_opname_details ADD COLUMN IF NOT EXISTS unit text DEFAULT 'pcs';
ALTER TABLE public.stock_opname_details ADD COLUMN IF NOT EXISTS unit_price numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.stock_opname_details ADD COLUMN IF NOT EXISTS reason text;

-- -----------------------------------------------------------------------------
-- 9. PENGATURAN TOKO, PROGRAM MEMBERSHIP, DISPLAY TV STORE, VOUCHER
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.store_settings (
  id text PRIMARY KEY DEFAULT 'default',
  shop_name text NOT NULL DEFAULT 'BrewFlow Coffee & Roastery',
  address text DEFAULT '',
  phone text DEFAULT '',
  customer_service_contact text DEFAULT '',
  shop_logo_url text,
  tax_enabled boolean NOT NULL DEFAULT true,
  tax_percent numeric(5,2) NOT NULL DEFAULT 10,
  tax_label text DEFAULT 'PB1 / Pajak Restoran',
  receipt_paper_width text DEFAULT '58mm',
  receipt_header_text text DEFAULT '',
  receipt_footer_text text DEFAULT '',
  receipt_show_logo boolean NOT NULL DEFAULT true,
  receipt_show_cashier_and_table boolean NOT NULL DEFAULT true,
  receipt_show_member_info boolean NOT NULL DEFAULT true,
  receipt_show_customer_service boolean NOT NULL DEFAULT true,
  printer_connection_type text DEFAULT 'browser',
  printer_device_name text DEFAULT '',
  printer_network_ip text DEFAULT '192.168.1.100',
  printer_network_port integer DEFAULT 9100,
  printer_network_bridge_url text DEFAULT 'http://localhost:8765/print',
  printer_baud_rate integer DEFAULT 9600,
  printer_auto_cut boolean DEFAULT true,
  printer_open_cash_drawer boolean DEFAULT false,
  printer_auto_print_after_payment boolean DEFAULT false,
  printer_copies integer DEFAULT 1,
  whatsapp_gateway_provider text DEFAULT 'fonnte',
  whatsapp_gateway_url text DEFAULT 'https://api.fonnte.com/send',
  whatsapp_owner_phone text DEFAULT '',
  whatsapp_manager_phone text DEFAULT '',
  whatsapp_auto_receipt boolean DEFAULT true,
  whatsapp_auto_opname_reminder boolean DEFAULT true,
  whatsapp_auto_low_stock boolean DEFAULT true,
  whatsapp_auto_shift_alert boolean DEFAULT true,
  whatsapp_auto_restock_request boolean DEFAULT true,
  whatsapp_auto_periodic_recap boolean DEFAULT true,
  whatsapp_periodic_recap_hours integer DEFAULT 5,
  owner_login_alert_email text DEFAULT 'parisramaproject@gmail.com',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS owner_login_alert_email text DEFAULT 'parisramaproject@gmail.com';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS printer_connection_type text DEFAULT 'browser';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_gateway_provider text DEFAULT 'fonnte';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_gateway_url text DEFAULT 'https://api.fonnte.com/send';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_owner_phone text DEFAULT '';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_manager_phone text DEFAULT '';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_receipt boolean DEFAULT true;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_opname_reminder boolean DEFAULT true;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_low_stock boolean DEFAULT true;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_shift_alert boolean DEFAULT true;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_restock_request boolean DEFAULT true;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_auto_periodic_recap boolean DEFAULT true;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS whatsapp_periodic_recap_hours integer DEFAULT 5;

CREATE TABLE IF NOT EXISTS public.membership_program_settings (
  id text PRIMARY KEY DEFAULT 'default',
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.member_redemption_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  reward_id text,
  promo_id text,
  label text NOT NULL,
  points_spent integer NOT NULL DEFAULT 0,
  redeemed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.store_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subtitle text DEFAULT '',
  source_type text NOT NULL DEFAULT 'mp4',
  url text NOT NULL,
  embed_url text,
  is_active boolean NOT NULL DEFAULT true,
  show_promo_ticker boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_by_name text DEFAULT 'BrewFlow Staff',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  description text DEFAULT '',
  scheme_type text NOT NULL DEFAULT 'percentage_discount'
    CHECK (scheme_type IN ('percentage_discount', 'fixed_discount', 'special_item_price', 'buy_x_get_y', 'bundle_price')),
  discount_percent numeric(6,2) DEFAULT 0,
  max_discount_amount numeric(14,2) DEFAULT 0,
  discount_amount numeric(14,2) DEFAULT 0,
  special_price numeric(14,2) DEFAULT 0,
  buy_quantity integer DEFAULT 1,
  free_quantity integer DEFAULT 1,
  bundle_quantity integer DEFAULT 2,
  bundle_price numeric(14,2) DEFAULT 0,
  target_menu_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  min_purchase_amount numeric(14,2) NOT NULL DEFAULT 0,
  valid_from_date date NOT NULL DEFAULT current_date,
  valid_until_date date NOT NULL DEFAULT (current_date + interval '30 days')::date,
  start_time text NOT NULL DEFAULT '00:00',
  end_time text NOT NULL DEFAULT '23:59',
  active_days jsonb NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb,
  max_usage_quota integer NOT NULL DEFAULT 0,
  used_count integer NOT NULL DEFAULT 0,
  stackable_with_member_discount boolean NOT NULL DEFAULT false,
  is_rush_hour boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_by_name text DEFAULT 'Owner',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 9B. TABEL MULTI-PERANGKAT: VENDOR, RESTOCK REQUEST, NOTIFIKASI, WHATSAPP LOGS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  contact_person text DEFAULT '',
  phone text DEFAULT '',
  email text DEFAULT '',
  category_type text NOT NULL DEFAULT 'raw_material',
  supplied_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  address text DEFAULT '',
  payment_terms text DEFAULT 'Cash / Transfer',
  notes text DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS phone text DEFAULT '';
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS category_type text NOT NULL DEFAULT 'raw_material';

CREATE TABLE IF NOT EXISTS public.restock_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  unit text DEFAULT 'pcs',
  current_stock numeric(14,2) NOT NULL DEFAULT 0,
  requested_quantity numeric(14,2) NOT NULL DEFAULT 1,
  urgency text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'urgent')),
  notes text DEFAULT '',
  requested_by_id text DEFAULT '',
  requested_by_name text NOT NULL DEFAULT 'Kasir',
  requested_by_role text NOT NULL DEFAULT 'cashier',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ordered', 'completed')),
  handled_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.restock_requests ADD COLUMN IF NOT EXISTS handled_by_name text;
ALTER TABLE public.restock_requests ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Pastikan FK ke inventory_items pada tabel riwayat selalu ON DELETE SET NULL (bukan RESTRICT/NO ACTION)
-- agar item inventori yang sudah habis dapat dihapus tanpa merusak riwayat Stock Opname / Pembelian / Restock.
DO $$
DECLARE
  v_rec record;
BEGIN
  FOR v_rec IN
    SELECT
      conrelid::regclass::text AS tbl_name,
      conname AS constraint_name
    FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid = 'public.inventory_items'::regclass
      AND conrelid IN (
        'public.stock_opname_details'::regclass,
        'public.purchase_items'::regclass,
        'public.restock_requests'::regclass,
        'public.menu_recipes'::regclass
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', v_rec.tbl_name, v_rec.constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.stock_opname_details ALTER COLUMN inventory_item_id DROP NOT NULL;
ALTER TABLE public.stock_opname_details
  ADD CONSTRAINT stock_opname_details_inventory_item_id_fkey
  FOREIGN KEY (inventory_item_id) REFERENCES public.inventory_items(id) ON DELETE SET NULL;

ALTER TABLE public.purchase_items ALTER COLUMN inventory_item_id DROP NOT NULL;
ALTER TABLE public.purchase_items
  ADD CONSTRAINT purchase_items_inventory_item_id_fkey
  FOREIGN KEY (inventory_item_id) REFERENCES public.inventory_items(id) ON DELETE SET NULL;

ALTER TABLE public.restock_requests ALTER COLUMN inventory_item_id DROP NOT NULL;
ALTER TABLE public.restock_requests
  ADD CONSTRAINT restock_requests_inventory_item_id_fkey
  FOREIGN KEY (inventory_item_id) REFERENCES public.inventory_items(id) ON DELETE SET NULL;

ALTER TABLE public.menu_recipes
  ADD CONSTRAINT menu_recipes_inventory_item_id_fkey
  FOREIGN KEY (inventory_item_id) REFERENCES public.inventory_items(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS public.operational_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL DEFAULT 'owner_message',
  title text NOT NULL,
  message text NOT NULL,
  target_page text DEFAULT 'dashboard',
  target_roles jsonb NOT NULL DEFAULT '["owner","manager","cashier"]'::jsonb,
  sender_name text DEFAULT 'BrewFlow System',
  sender_role text DEFAULT 'owner',
  restock_request_id text,
  unread boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS target_page text DEFAULT 'dashboard';
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS target_roles jsonb NOT NULL DEFAULT '["owner","manager","cashier"]'::jsonb;
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS sender_name text DEFAULT 'BrewFlow System';
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS sender_role text DEFAULT 'owner';
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS restock_request_id text;
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS unread boolean NOT NULL DEFAULT true;
ALTER TABLE public.operational_notifications ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.stock_opname_schedules ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Aktifkan Supabase Realtime untuk notifikasi & pengajuan restock lintas perangkat (Kasir <-> Owner)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'operational_notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.operational_notifications;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'restock_requests'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.restock_requests;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.whatsapp_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  targets jsonb NOT NULL DEFAULT '[]'::jsonb,
  preview text NOT NULL DEFAULT '',
  mode text NOT NULL DEFAULT 'edge_function',
  status text NOT NULL DEFAULT 'sent',
  error text,
  sent_at timestamptz NOT NULL DEFAULT now()
);

-- Shift Kasir Multi-Perangkat (Kasir mulai/tutup shift -> Owner memantau real-time)
CREATE TABLE IF NOT EXISTS public.cashier_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_number text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  cashier_id text NOT NULL DEFAULT '',
  cashier_name text NOT NULL DEFAULT 'Kasir',
  cashier_role text NOT NULL DEFAULT 'cashier',
  shift_label text NOT NULL DEFAULT 'Shift',
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  opening_cash numeric(14,2) NOT NULL DEFAULT 0,
  has_cash_sales boolean NOT NULL DEFAULT false,
  expected_cash_total numeric(14,2) NOT NULL DEFAULT 0,
  counted_cash_total numeric(14,2),
  cash_discrepancy numeric(14,2),
  cash_reconciliation_status text,
  denominations jsonb,
  notes text DEFAULT '',
  summary jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cashier_shifts_started_at_idx
  ON public.cashier_shifts (started_at DESC);

-- Transaksi Petty Cash Multi-Perangkat (dicatat kasir/staff, terhitung di laporan bulanan & rekap 5 jam)
CREATE TABLE IF NOT EXISTS public.petty_cash_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number text NOT NULL UNIQUE,
  entry_type text NOT NULL DEFAULT 'expense' CHECK (entry_type IN ('expense', 'topup')),
  category text NOT NULL DEFAULT 'lainnya',
  title text NOT NULL,
  recipient text DEFAULT '',
  amount numeric(14,2) NOT NULL DEFAULT 0,
  transaction_date timestamptz NOT NULL DEFAULT now(),
  recorded_by_id text NOT NULL DEFAULT '',
  recorded_by_name text NOT NULL DEFAULT 'Kasir',
  recorded_by_role text NOT NULL DEFAULT 'cashier',
  receipt_note text DEFAULT '',
  notes text DEFAULT '',
  finance_approval_status text NOT NULL DEFAULT 'confirmed'
    CHECK (finance_approval_status IN ('pending', 'confirmed', 'rejected')),
  finance_confirmed_by_name text DEFAULT '',
  finance_confirmed_at timestamptz,
  finance_confirmation_note text DEFAULT '',
  linked_finance_record_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.petty_cash_transactions
  ADD COLUMN IF NOT EXISTS finance_approval_status text NOT NULL DEFAULT 'confirmed';
ALTER TABLE public.petty_cash_transactions
  DROP CONSTRAINT IF EXISTS petty_cash_transactions_finance_approval_status_check;
ALTER TABLE public.petty_cash_transactions
  ADD CONSTRAINT petty_cash_transactions_finance_approval_status_check
  CHECK (finance_approval_status IN ('pending', 'confirmed', 'rejected'));
ALTER TABLE public.petty_cash_transactions
  ADD COLUMN IF NOT EXISTS finance_confirmed_by_name text DEFAULT '';
ALTER TABLE public.petty_cash_transactions
  ADD COLUMN IF NOT EXISTS finance_confirmed_at timestamptz;
ALTER TABLE public.petty_cash_transactions
  ADD COLUMN IF NOT EXISTS finance_confirmation_note text DEFAULT '';
ALTER TABLE public.petty_cash_transactions
  ADD COLUMN IF NOT EXISTS linked_finance_record_id text;

CREATE INDEX IF NOT EXISTS petty_cash_transactions_date_idx
  ON public.petty_cash_transactions (transaction_date DESC);

CREATE INDEX IF NOT EXISTS petty_cash_transactions_approval_idx
  ON public.petty_cash_transactions (finance_approval_status, transaction_date DESC);

-- Anggaran Mingguan Petty Cash Multi-Perangkat (ditentukan kasir / manager / owner per Senin-Minggu)
CREATE TABLE IF NOT EXISTS public.petty_cash_weekly_budgets (
  week_start date PRIMARY KEY,
  week_end date NOT NULL,
  allocated_amount numeric(14,2) NOT NULL DEFAULT 0,
  opening_balance numeric(14,2) NOT NULL DEFAULT 0,
  set_by_id text NOT NULL DEFAULT '',
  set_by_name text NOT NULL DEFAULT 'Kasir',
  set_by_role text NOT NULL DEFAULT 'cashier',
  notes text DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Pemasukan Non-Penjualan (investor, modal, penjualan non-POS) — lintas perangkat
CREATE TABLE IF NOT EXISTS public.finance_incomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  source_name text NOT NULL,
  reference_number text NOT NULL,
  amount numeric NOT NULL DEFAULT 0 CHECK (amount >= 0),
  payment_method text NOT NULL DEFAULT 'transfer',
  notes text,
  recorded_by_name text NOT NULL DEFAULT '',
  income_date timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS finance_incomes_income_date_idx
  ON public.finance_incomes (income_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS finance_incomes_reference_number_unique
  ON public.finance_incomes (upper(btrim(reference_number)));

-- Role anon/authenticated butuh izin tabel eksplisit; RLS tetap yang membatasi baris.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.finance_incomes TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- 10. RPC AMAN UNTUK KASIR & OPERASI POS ATOMIK (ANTI RACE-CONDITION)
-- -----------------------------------------------------------------------------

-- 10a. Stok aman untuk Kasir (tanpa kolom harga modal `last_purchase_price`)
CREATE OR REPLACE FUNCTION public.get_pos_stock_levels()
RETURNS TABLE (
  id uuid,
  name text,
  sku text,
  category_type text,
  expense_category text,
  unit text,
  current_stock numeric,
  min_stock_threshold numeric,
  asset_condition text,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_employee() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  RETURN QUERY
  SELECT
    i.id,
    i.name,
    i.sku,
    i.category_type::text,
    i.expense_category::text,
    i.unit,
    i.current_stock,
    i.min_stock_threshold,
    i.asset_condition::text,
    i.updated_at
  FROM public.inventory_items i
  ORDER BY i.name ASC;
END;
$$;

-- 10b. Pengaturan toko aman untuk Kasir (tanpa nomor WA privat Owner / email alert / URL gateway)
CREATE OR REPLACE FUNCTION public.get_pos_store_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.store_settings%ROWTYPE;
BEGIN
  IF NOT public.is_active_employee() THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_row FROM public.store_settings WHERE id = 'default' LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'shop_name', v_row.shop_name,
    'address', v_row.address,
    'phone', v_row.phone,
    'customer_service_contact', v_row.customer_service_contact,
    'shop_logo_url', v_row.shop_logo_url,
    'tax_enabled', v_row.tax_enabled,
    'tax_percent', v_row.tax_percent,
    'tax_label', v_row.tax_label,
    'receipt_paper_width', v_row.receipt_paper_width,
    'receipt_header_text', v_row.receipt_header_text,
    'receipt_footer_text', v_row.receipt_footer_text,
    'receipt_show_logo', v_row.receipt_show_logo,
    'receipt_show_cashier_and_table', v_row.receipt_show_cashier_and_table,
    'receipt_show_member_info', v_row.receipt_show_member_info,
    'receipt_show_customer_service', v_row.receipt_show_customer_service,
    'whatsapp_auto_receipt', coalesce(v_row.whatsapp_auto_receipt, true),
    'whatsapp_auto_opname_reminder', coalesce(v_row.whatsapp_auto_opname_reminder, true),
    'whatsapp_auto_low_stock', coalesce(v_row.whatsapp_auto_low_stock, true),
    'whatsapp_auto_shift_alert', coalesce(v_row.whatsapp_auto_shift_alert, true),
    'whatsapp_auto_restock_request', coalesce(v_row.whatsapp_auto_restock_request, true),
    'whatsapp_auto_periodic_recap', coalesce(v_row.whatsapp_auto_periodic_recap, true),
    'whatsapp_periodic_recap_hours', coalesce(v_row.whatsapp_periodic_recap_hours, 5)
  );
END;
$$;

-- 10c. Generator nomor pesanan harian atomik: BF-YYMMDD-NNN (zona waktu WIB / Asia/Jakarta)
CREATE OR REPLACE FUNCTION public.next_order_number()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today date;
  v_prefix text;
  v_existing_max integer := 0;
  v_seq integer;
BEGIN
  v_today := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_prefix := 'BF-' || to_char(v_today, 'YYMMDD') || '-';

  INSERT INTO public.daily_order_counters (order_date, last_seq)
  VALUES (v_today, 0)
  ON CONFLICT (order_date) DO NOTHING;

  SELECT last_seq INTO v_seq
  FROM public.daily_order_counters
  WHERE order_date = v_today
  FOR UPDATE;

  SELECT coalesce(max(substring(o.order_number FROM '([0-9]+)$')::integer), 0)
  INTO v_existing_max
  FROM public.orders o
  WHERE o.order_number LIKE (v_prefix || '%');

  v_seq := GREATEST(coalesce(v_seq, 0), v_existing_max) + 1;

  UPDATE public.daily_order_counters
  SET last_seq = v_seq
  WHERE order_date = v_today;

  RETURN v_prefix || lpad(v_seq::text, 3, '0');
END;
$$;

-- 10d. Checkout Atomik (Idempoten + Anti-Oversell + Validasi Harga/Pajak/Poin Server-Side + Snapshot Potongan Stok)
CREATE OR REPLACE FUNCTION public.checkout_order_atomic(
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_emp_id uuid;
  v_client_order_id uuid;
  v_existing_order public.orders%ROWTYPE;
  v_requested_order_number text;
  v_order_number text;
  v_order_id uuid;
  v_status text;
  v_customer_id uuid;
  v_customer_tier text;
  v_customer_total_spent numeric(14,2) := 0;
  v_voucher_code text;
  v_voucher public.vouchers%ROWTYPE;
  v_voucher_found boolean := false;
  v_voucher_updated integer := 0;
  v_is_employee_allowance boolean := false;

  -- Server-side pricing, tax, and loyalty calculation
  v_item jsonb;
  v_menu_uuid uuid;
  v_menu_price numeric(14,2);
  v_qty integer;
  v_unit_price numeric(14,2);
  v_unit_hpp numeric(14,2);
  v_line_subtotal numeric(14,2);
  v_validated_items jsonb := '[]'::jsonb;
  v_server_subtotal numeric(14,2) := 0;
  v_client_discount numeric(14,2) := 0;
  v_client_voucher_discount numeric(14,2) := 0;
  v_server_voucher_discount numeric(14,2) := 0;
  v_member_discount_pct numeric(6,2) := 0;
  v_server_member_discount numeric(14,2) := 0;
  v_server_discount numeric(14,2) := 0;
  v_tax_enabled boolean := true;
  v_tax_percent numeric(6,2) := 10;
  v_taxable numeric(14,2) := 0;
  v_server_tax numeric(14,2) := 0;
  v_server_total numeric(14,2) := 0;
  v_point_step numeric(14,2) := 10000;
  v_membership_cfg jsonb;
  v_server_points_earned integer := 0;
  v_next_tier text;
  v_new_total_spent numeric(14,2) := 0;

  -- Aggregated stock deductions & snapshot
  v_deduction_rec record;
  v_stock_snapshot jsonb := '[]'::jsonb;
  v_inv_name text;
  v_inv_avail numeric(14,2);
  v_inv_unit text;
BEGIN
  IF NOT public.is_active_employee() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sesi tidak valid atau karyawan tidak aktif.');
  END IF;

  -- Tolak keranjang kosong. Tanpa guard ini, payload tanpa item tetap membuat order
  -- berstatus 'completed' dengan total Rp 0 yang mengotori laporan penjualan.
  IF coalesce(jsonb_typeof(p_payload->'items'), 'null') <> 'array'
     OR jsonb_array_length(coalesce(p_payload->'items', '[]'::jsonb)) = 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Keranjang kosong: pesanan harus memiliki minimal satu item.'
    );
  END IF;

  -- 1. Idempotency check using stable client UUID (`client_order_id` or `id`)
  BEGIN
    v_client_order_id := nullif(trim(coalesce(p_payload->>'client_order_id', p_payload->>'id', '')), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_client_order_id := NULL;
  END;

  IF v_client_order_id IS NOT NULL THEN
    SELECT * INTO v_existing_order
    FROM public.orders
    WHERE id = v_client_order_id;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'id', v_existing_order.id,
        'order_id', v_existing_order.id,
        'order_number', v_existing_order.order_number,
        'subtotal', v_existing_order.subtotal,
        'discount_amount', v_existing_order.discount_amount,
        'tax_amount', v_existing_order.tax_amount,
        'total_amount', v_existing_order.total_amount,
        'points_earned', v_existing_order.points_earned
      );
    END IF;
  END IF;

  v_emp_id := public.get_current_employee_id();
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), 'completed');
  IF v_status NOT IN ('completed', 'draft', 'cancelled') THEN
    v_status := 'completed';
  END IF;

  v_is_employee_allowance :=
    coalesce((p_payload->>'is_employee_allowance')::boolean, false)
    OR position('[JATAH KARYAWAN' IN upper(coalesce(p_payload->>'notes', ''))) > 0;

  v_voucher_code := nullif(upper(trim(coalesce(p_payload->>'voucher_code', ''))), '');

  BEGIN
    v_customer_id := nullif(trim(coalesce(p_payload->>'customer_id', '')), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_customer_id := NULL;
  END;

  -- 2. Validate & recompute item prices, line subtotals, and historical unit_hpp from DB
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb))
  LOOP
    v_qty := GREATEST(1, coalesce((v_item->>'quantity')::integer, 1));
    v_menu_uuid := NULL;
    BEGIN
      v_menu_uuid := nullif(trim(coalesce(v_item->>'menu_id', '')), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      v_menu_uuid := NULL;
    END;

    v_unit_price := GREATEST(0, coalesce((v_item->>'unit_price')::numeric, 0));
    v_unit_hpp := GREATEST(0, coalesce((v_item->>'unit_hpp')::numeric, 0));

    IF v_menu_uuid IS NOT NULL THEN
      SELECT m.selling_price INTO v_menu_price
      FROM public.menus m
      WHERE m.id = v_menu_uuid;

      IF FOUND AND v_menu_price IS NOT NULL THEN
        v_unit_price := GREATEST(0, v_menu_price);
      END IF;

      SELECT coalesce(round(sum(mr.quantity_needed * coalesce(ii.last_purchase_price, 0))::numeric, 2), v_unit_hpp)
      INTO v_unit_hpp
      FROM public.menu_recipes mr
      JOIN public.inventory_items ii ON ii.id = mr.inventory_item_id
      WHERE mr.menu_id = v_menu_uuid;
    END IF;

    v_line_subtotal := round((v_unit_price * v_qty)::numeric, 2);
    v_server_subtotal := v_server_subtotal + v_line_subtotal;

    v_validated_items := v_validated_items || jsonb_build_array(
      jsonb_build_object(
        'menu_id', v_menu_uuid,
        'menu_name', coalesce(v_item->>'menu_name', 'Menu'),
        'quantity', v_qty,
        'unit_price', v_unit_price,
        'unit_hpp', coalesce(v_unit_hpp, 0),
        'subtotal', v_line_subtotal,
        'notes', nullif(v_item->>'notes', '')
      )
    );
  END LOOP;

  -- 3. Load tax config from store_settings & loyalty config from membership_program_settings
  SELECT
    coalesce(tax_enabled, true),
    GREATEST(0, coalesce(tax_percent, 10))
  INTO v_tax_enabled, v_tax_percent
  FROM public.store_settings
  WHERE id = 'default'
  LIMIT 1;

  IF NOT FOUND THEN
    v_tax_enabled := true;
    v_tax_percent := 10;
  END IF;

  SELECT config INTO v_membership_cfg
  FROM public.membership_program_settings
  WHERE id = 'default'
  LIMIT 1;

  IF v_membership_cfg IS NOT NULL THEN
    v_point_step := GREATEST(1, coalesce((v_membership_cfg->'limits'->>'point_earning_step_rupiah')::numeric, 10000));
  END IF;

  -- 4. Validate voucher & atomically increment quota for completed orders
  v_client_voucher_discount := GREATEST(0, coalesce((p_payload->>'voucher_discount_amount')::numeric, 0));
  IF v_voucher_code IS NOT NULL THEN
    SELECT * INTO v_voucher
    FROM public.vouchers
    WHERE upper(trim(code)) = v_voucher_code
    FOR UPDATE;

    IF FOUND THEN
      v_voucher_found := true;
      IF v_status = 'completed' THEN
        IF NOT v_voucher.is_active OR (v_voucher.max_usage_quota > 0 AND v_voucher.used_count >= v_voucher.max_usage_quota) THEN
          RETURN jsonb_build_object('ok', false, 'error', format('Kuota voucher %s sudah habis atau tidak aktif.', v_voucher_code));
        END IF;

        UPDATE public.vouchers
        SET used_count = used_count + 1
        WHERE id = v_voucher.id;
        GET DIAGNOSTICS v_voucher_updated = ROW_COUNT;
      END IF;

      IF v_server_subtotal >= coalesce(v_voucher.min_purchase_amount, 0) THEN
        IF v_voucher.scheme_type = 'percentage_discount' THEN
          v_server_voucher_discount := round((v_server_subtotal * GREATEST(0, coalesce(v_voucher.discount_percent, 0)) / 100.0)::numeric, 2);
          IF coalesce(v_voucher.max_discount_amount, 0) > 0 THEN
            v_server_voucher_discount := LEAST(v_server_voucher_discount, v_voucher.max_discount_amount);
          END IF;
        ELSIF v_voucher.scheme_type = 'fixed_discount' THEN
          v_server_voucher_discount := LEAST(v_server_subtotal, GREATEST(0, coalesce(v_voucher.discount_amount, 0)));
        ELSE
          v_server_voucher_discount := LEAST(v_server_subtotal, v_client_voucher_discount);
        END IF;
      END IF;
    ELSE
      v_server_voucher_discount := 0;
    END IF;
  END IF;

  -- 5. Compute server-side member tier discount, total discount, tax, total, and points
  IF v_customer_id IS NOT NULL THEN
    SELECT tier, coalesce(total_spent, 0)
    INTO v_customer_tier, v_customer_total_spent
    FROM public.customers
    WHERE id = v_customer_id
    FOR UPDATE;

    IF FOUND THEN
      IF v_membership_cfg IS NOT NULL AND jsonb_typeof(v_membership_cfg->'tiers') = 'array' THEN
        SELECT GREATEST(0, coalesce((t->>'discount_percent')::numeric, 0))
        INTO v_member_discount_pct
        FROM jsonb_array_elements(v_membership_cfg->'tiers') t
        WHERE lower(trim(coalesce(t->>'tier', ''))) = lower(trim(coalesce(v_customer_tier, '')))
        LIMIT 1;
      ELSE
        v_member_discount_pct := CASE lower(trim(coalesce(v_customer_tier, '')))
          WHEN 'platinum' THEN 15
          WHEN 'gold' THEN 10
          ELSE 0
        END;
      END IF;
      v_server_member_discount := round((v_server_subtotal * coalesce(v_member_discount_pct, 0) / 100.0)::numeric, 2);
    END IF;
  END IF;

  v_client_discount := GREATEST(0, coalesce((p_payload->>'discount_amount')::numeric, 0));

  IF v_is_employee_allowance THEN
    v_server_discount := LEAST(v_server_subtotal, v_client_discount);
  ELSIF v_voucher_found AND v_server_voucher_discount > 0 THEN
    IF coalesce(v_voucher.stackable_with_member_discount, false) THEN
      v_server_discount := LEAST(v_server_subtotal, v_server_member_discount + v_server_voucher_discount);
    ELSE
      v_server_discount := LEAST(v_server_subtotal, GREATEST(v_server_member_discount, v_server_voucher_discount));
    END IF;
  ELSE
    v_server_discount := LEAST(v_server_subtotal, v_server_member_discount);
  END IF;

  v_taxable := GREATEST(0, v_server_subtotal - v_server_discount);
  v_server_tax := CASE
    WHEN v_tax_enabled AND v_taxable > 0
      THEN round((v_taxable * v_tax_percent / 100.0)::numeric, 0)
    ELSE 0
  END;
  v_server_total := GREATEST(0, round((v_taxable + v_server_tax)::numeric, 0));

  IF v_status = 'completed' AND v_customer_id IS NOT NULL AND NOT v_is_employee_allowance THEN
    v_server_points_earned := GREATEST(0, floor(v_server_total / GREATEST(1, v_point_step))::integer);
  ELSE
    v_server_points_earned := 0;
  END IF;

  -- 6. Honor unused client order_number if valid, otherwise generate atomically via internal next_order_number()
  v_requested_order_number := nullif(trim(coalesce(p_payload->>'order_number', '')), '');
  IF v_requested_order_number IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.orders WHERE order_number = v_requested_order_number) THEN
    v_order_number := v_requested_order_number;
  ELSE
    v_order_number := public.next_order_number();
  END IF;

  -- 7. Deduct inventory atomically with strict oversell rejection (NO GREATEST(0, ...))
  --    Combines DB menu_recipes (for UUID menus) + fallback_deductions (for non-UUID/bundle items only)
  IF v_status = 'completed' THEN
    FOR v_deduction_rec IN
      WITH recipe_needs AS (
        SELECT
          mr.inventory_item_id AS inv_id,
          round(sum(mr.quantity_needed * ((it->>'quantity')::integer))::numeric, 2) AS qty_needed
        FROM jsonb_array_elements(v_validated_items) it
        JOIN public.menu_recipes mr
          ON mr.menu_id = (it->>'menu_id')::uuid
        WHERE nullif(trim(coalesce(it->>'menu_id', '')), '') IS NOT NULL
        GROUP BY mr.inventory_item_id
      ),
      fallback_needs AS (
        SELECT
          (fd->>'inventory_item_id')::uuid AS inv_id,
          round(sum(GREATEST(0, coalesce((fd->>'quantity_deducted')::numeric, 0)))::numeric, 2) AS qty_needed
        FROM jsonb_array_elements(coalesce(p_payload->'fallback_deductions', '[]'::jsonb)) fd
        WHERE (fd->>'inventory_item_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND coalesce((fd->>'quantity_deducted')::numeric, 0) > 0
        GROUP BY (fd->>'inventory_item_id')::uuid
      ),
      combined_needs AS (
        SELECT inv_id, round(sum(qty_needed)::numeric, 2) AS total_needed
        FROM (
          SELECT inv_id, qty_needed FROM recipe_needs
          UNION ALL
          SELECT inv_id, qty_needed FROM fallback_needs
        ) all_needs
        WHERE qty_needed > 0
        GROUP BY inv_id
        ORDER BY inv_id ASC
      )
      SELECT inv_id, total_needed FROM combined_needs
    LOOP
      UPDATE public.inventory_items
      SET
        current_stock = round((current_stock - v_deduction_rec.total_needed)::numeric, 2),
        updated_at = now()
      WHERE id = v_deduction_rec.inv_id
        AND current_stock >= v_deduction_rec.total_needed;

      IF NOT FOUND THEN
        SELECT name, current_stock, unit
        INTO v_inv_name, v_inv_avail, v_inv_unit
        FROM public.inventory_items
        WHERE id = v_deduction_rec.inv_id;

        RAISE EXCEPTION 'INSUFFICIENT_STOCK: Stok bahan baku "%" tidak mencukupi (tersedia: % %, dibutuhkan: % %)',
          coalesce(v_inv_name, v_deduction_rec.inv_id::text),
          coalesce(v_inv_avail, 0),
          coalesce(v_inv_unit, ''),
          v_deduction_rec.total_needed,
          coalesce(v_inv_unit, '');
      END IF;

      v_stock_snapshot := v_stock_snapshot || jsonb_build_array(
        jsonb_build_object(
          'inventory_item_id', v_deduction_rec.inv_id,
          'quantity_deducted', v_deduction_rec.total_needed
        )
      );
    END LOOP;
  END IF;

  -- 8. Insert order header with stable UUID and stock_deductions_snapshot
  INSERT INTO public.orders (
    id,
    order_number,
    cashier_id,
    cashier_name,
    customer_id,
    customer_name,
    order_type,
    table_number,
    subtotal,
    discount_amount,
    voucher_code,
    voucher_discount_amount,
    tax_amount,
    total_amount,
    points_earned,
    payment_method,
    status,
    notes,
    stock_deductions_snapshot
  )
  VALUES (
    coalesce(v_client_order_id, gen_random_uuid()),
    v_order_number,
    v_emp_id,
    coalesce(p_payload->>'cashier_name', 'Kasir'),
    v_customer_id,
    nullif(p_payload->>'customer_name', ''),
    coalesce(nullif(p_payload->>'order_type', ''), 'dine_in'),
    coalesce(p_payload->>'table_number', ''),
    v_server_subtotal,
    v_server_discount,
    v_voucher_code,
    v_server_voucher_discount,
    v_server_tax,
    v_server_total,
    v_server_points_earned,
    coalesce(nullif(p_payload->>'payment_method', ''), 'cash'),
    v_status,
    coalesce(p_payload->>'notes', ''),
    v_stock_snapshot
  )
  RETURNING id INTO v_order_id;

  -- 9. Insert validated order_items
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_validated_items)
  LOOP
    INSERT INTO public.order_items (
      order_id, menu_id, menu_name, quantity, unit_price, unit_hpp, subtotal, notes
    )
    VALUES (
      v_order_id,
      nullif(trim(coalesce(v_item->>'menu_id', '')), '')::uuid,
      coalesce(v_item->>'menu_name', 'Menu'),
      GREATEST(1, coalesce((v_item->>'quantity')::integer, 1)),
      coalesce((v_item->>'unit_price')::numeric, 0),
      coalesce((v_item->>'unit_hpp')::numeric, 0),
      coalesce((v_item->>'subtotal')::numeric, 0),
      nullif(v_item->>'notes', '')
    );
  END LOOP;

  -- 10. Update member points, total_spent, and tier server-side
  IF v_status = 'completed' AND v_customer_id IS NOT NULL THEN
    v_new_total_spent := GREATEST(0, v_customer_total_spent + v_server_total);
    IF v_membership_cfg IS NOT NULL AND jsonb_typeof(v_membership_cfg->'tiers') = 'array' THEN
      SELECT t->>'tier'
      INTO v_next_tier
      FROM jsonb_array_elements(v_membership_cfg->'tiers') t
      WHERE v_new_total_spent >= coalesce((t->>'min_spent')::numeric, 0)
      ORDER BY coalesce((t->>'min_spent')::numeric, 0) DESC
      LIMIT 1;
    ELSE
      v_next_tier := CASE
        WHEN v_new_total_spent >= 5000000 THEN 'Platinum'
        WHEN v_new_total_spent >= 3000000 THEN 'Gold'
        ELSE 'Silver'
      END;
    END IF;

    UPDATE public.customers
    SET
      points = GREATEST(0, points + v_server_points_earned),
      total_spent = v_new_total_spent,
      tier = coalesce(v_next_tier, tier)
    WHERE id = v_customer_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'id', v_order_id,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'subtotal', v_server_subtotal,
    'discount_amount', v_server_discount,
    'tax_amount', v_server_tax,
    'total_amount', v_server_total,
    'points_earned', v_server_points_earned
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- 10e. Pembatalan Pesanan Atomik: Khusus Manager/Owner -> ubah status -> pulihkan seluruh stok (termasuk bundle/fallback) -> balikkan poin/belanja -> pulihkan kuota voucher
CREATE OR REPLACE FUNCTION public.cancel_order_atomic(
  p_order_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_next_notes text;
  v_item record;
  v_snap jsonb;
  v_inv_uuid uuid;
  v_restore_qty numeric(14,2);
BEGIN
  IF NOT public.is_active_manager_or_owner() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Akses ditolak: hanya Manager atau Owner yang berwenang membatalkan pesanan.'
    );
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pesanan tidak ditemukan.');
  END IF;

  IF v_order.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', true, 'already_cancelled', true);
  END IF;

  v_next_notes := CASE
    WHEN p_reason IS NOT NULL AND trim(p_reason) <> '' THEN trim(p_reason)
    ELSE v_order.notes
  END;

  UPDATE public.orders
  SET
    status = 'cancelled',
    notes = coalesce(v_next_notes, notes)
  WHERE id = p_order_id;

  IF v_order.status = 'completed' THEN
    -- 1. Pulihkan stok: utamakan stock_deductions_snapshot (mencakup resep DB + bundle/fallback_deductions)
    IF jsonb_array_length(coalesce(v_order.stock_deductions_snapshot, '[]'::jsonb)) > 0 THEN
      FOR v_snap IN SELECT * FROM jsonb_array_elements(v_order.stock_deductions_snapshot)
      LOOP
        BEGIN
          v_inv_uuid := (v_snap->>'inventory_item_id')::uuid;
          v_restore_qty := GREATEST(0, coalesce((v_snap->>'quantity_deducted')::numeric, 0));
          IF v_restore_qty > 0 THEN
            UPDATE public.inventory_items
            SET
              current_stock = round((current_stock + v_restore_qty)::numeric, 2),
              updated_at = now()
            WHERE id = v_inv_uuid;
          END IF;
        EXCEPTION WHEN invalid_text_representation THEN
          NULL;
        END;
      END LOOP;
    ELSE
      -- Fallback untuk order lama yang dibuat sebelum kolom stock_deductions_snapshot tersedia
      FOR v_item IN
        SELECT oi.menu_id, oi.quantity
        FROM public.order_items oi
        WHERE oi.order_id = p_order_id
          AND oi.menu_id IS NOT NULL
      LOOP
        UPDATE public.inventory_items ii
        SET
          current_stock = round((ii.current_stock + (mr.quantity_needed * v_item.quantity))::numeric, 2),
          updated_at = now()
        FROM public.menu_recipes mr
        WHERE mr.menu_id = v_item.menu_id
          AND ii.id = mr.inventory_item_id;
      END LOOP;
    END IF;

    -- 2. Balikkan poin & total belanja member
    IF v_order.customer_id IS NOT NULL THEN
      UPDATE public.customers
      SET
        points = GREATEST(0, points - coalesce(v_order.points_earned, 0)),
        total_spent = GREATEST(0, total_spent - coalesce(v_order.total_amount, 0))
      WHERE id = v_order.customer_id;
    END IF;

    -- 3. Pulihkan kuota voucher jika ada
    IF v_order.voucher_code IS NOT NULL AND trim(v_order.voucher_code) <> '' THEN
      UPDATE public.vouchers
      SET used_count = GREATEST(0, used_count - 1)
      WHERE upper(trim(code)) = upper(trim(v_order.voucher_code));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'restored_stock', v_order.status = 'completed');
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- 10f. Ambil daftar email Owner aktif untuk tujuan notifikasi keamanan login (hanya mengembalikan kolom email)
CREATE OR REPLACE FUNCTION public.get_owner_alert_emails()
RETURNS TABLE(email text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_employee() THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT DISTINCT lower(trim(e.email)) AS email
  FROM public.employees e
  WHERE e.role = 'owner'
    AND e.is_active = true
    AND e.email IS NOT NULL
    AND position('@' IN trim(e.email)) > 1
  ORDER BY 1;
END;
$$;

-- 10c. Tabel Jadwal Shifting Karyawan, Jatah Karyawan, dan Kalibrasi Shift Pembukaan
CREATE TABLE IF NOT EXISTS public.employee_shift_schedules (
  id text PRIMARY KEY,
  employee_id text NOT NULL,
  employee_name text NOT NULL DEFAULT 'Karyawan',
  date date NOT NULL,
  shift_label text NOT NULL,
  start_time text NOT NULL DEFAULT '07:00',
  end_time text NOT NULL DEFAULT '15:00',
  station text NOT NULL DEFAULT 'Barista & Kasir',
  type text NOT NULL DEFAULT 'work' CHECK (type IN ('work', 'off', 'sick')),
  notes text DEFAULT '',
  created_by text NOT NULL DEFAULT 'Owner',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS employee_shift_schedules_date_idx
  ON public.employee_shift_schedules (date DESC, employee_id);

CREATE TABLE IF NOT EXISTS public.employee_allowance_quotas (
  employee_id text PRIMARY KEY,
  daily_drink_quota integer NOT NULL DEFAULT 1,
  daily_food_quota integer NOT NULL DEFAULT 1,
  monthly_budget_limit numeric(12,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.employee_allowance_logs (
  id text PRIMARY KEY,
  employee_id text NOT NULL,
  employee_name text NOT NULL,
  menu_id text NOT NULL,
  menu_name text NOT NULL,
  category_kind text NOT NULL DEFAULT 'drink' CHECK (category_kind IN ('drink', 'food')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_hpp numeric(12,2) NOT NULL DEFAULT 0,
  total_hpp numeric(12,2) NOT NULL DEFAULT 0,
  selling_price_value numeric(12,2) NOT NULL DEFAULT 0,
  notes text DEFAULT '',
  recorded_by_name text NOT NULL DEFAULT 'Owner',
  consumed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS employee_allowance_logs_consumed_idx
  ON public.employee_allowance_logs (consumed_at DESC);

CREATE TABLE IF NOT EXISTS public.shift_calibrations (
  id text PRIMARY KEY,
  shift_id text NOT NULL,
  shift_number text NOT NULL,
  menu_id text NOT NULL,
  menu_name text NOT NULL,
  inventory_item_id text NOT NULL,
  inventory_item_name text NOT NULL,
  inventory_unit text NOT NULL DEFAULT 'gram',
  dose_grams numeric(10,2) NOT NULL CHECK (dose_grams > 0),
  shots_count integer NOT NULL DEFAULT 1 CHECK (shots_count > 0),
  total_grams numeric(10,2) NOT NULL CHECK (total_grams > 0),
  deducted_stock_qty numeric(12,4) NOT NULL CHECK (deducted_stock_qty > 0),
  yield_ml numeric(10,2),
  extraction_seconds numeric(10,2),
  grind_setting text DEFAULT '',
  taste_result text NOT NULL DEFAULT 'balanced' CHECK (taste_result IN ('under', 'balanced', 'over')),
  notes text DEFAULT '',
  barista_id text DEFAULT '',
  barista_name text NOT NULL,
  barista_role text NOT NULL DEFAULT 'head_barista',
  stock_before numeric(12,4) NOT NULL DEFAULT 0,
  stock_after numeric(12,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shift_calibrations_shift_idx
  ON public.shift_calibrations (shift_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.record_shift_calibration_atomic(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text;
  v_inv_id uuid;
  v_inv_row public.inventory_items%ROWTYPE;
  v_deduct numeric(12,4);
  v_stock_before numeric(12,4);
  v_stock_after numeric(12,4);
  v_taste text;
BEGIN
  IF NOT public.is_active_employee() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hanya staf aktif yang dapat mencatat kalibrasi shift.');
  END IF;

  v_id := coalesce(nullif(trim(p_payload ->> 'id'), ''), 'cal-' || replace(gen_random_uuid()::text, '-', ''));
  v_deduct := coalesce((p_payload ->> 'deducted_stock_qty')::numeric, 0);
  IF v_deduct <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Jumlah pemakaian biji kopi harus lebih dari 0.');
  END IF;

  v_taste := CASE
    WHEN lower(trim(coalesce(p_payload ->> 'taste_result', ''))) IN ('under', 'balanced', 'over')
      THEN lower(trim(p_payload ->> 'taste_result'))
    ELSE 'balanced'
  END;

  BEGIN
    v_inv_id := (p_payload ->> 'inventory_item_id')::uuid;
  EXCEPTION
    WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ID stok biji kopi tidak valid.');
  END;

  SELECT * INTO v_inv_row
  FROM public.inventory_items
  WHERE id = v_inv_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Stok biji kopi tidak ditemukan di database.');
  END IF;

  v_stock_before := coalesce(v_inv_row.current_stock, 0);
  IF v_stock_before + 0.0001 < v_deduct THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', format('Stok "%s" tidak mencukupi (%s %s tersisa, butuh %s %s).', v_inv_row.name, v_stock_before, v_inv_row.unit, v_deduct, v_inv_row.unit)
    );
  END IF;

  v_stock_after := greatest(0, round((v_stock_before - v_deduct)::numeric, 4));

  UPDATE public.inventory_items
  SET current_stock = v_stock_after,
      updated_at = now()
  WHERE id = v_inv_id;

  INSERT INTO public.shift_calibrations (
    id, shift_id, shift_number, menu_id, menu_name,
    inventory_item_id, inventory_item_name, inventory_unit,
    dose_grams, shots_count, total_grams, deducted_stock_qty,
    yield_ml, extraction_seconds, grind_setting, taste_result,
    notes, barista_id, barista_name, barista_role,
    stock_before, stock_after, created_at
  )
  VALUES (
    v_id,
    coalesce(p_payload ->> 'shift_id', ''),
    coalesce(p_payload ->> 'shift_number', ''),
    coalesce(p_payload ->> 'menu_id', ''),
    coalesce(p_payload ->> 'menu_name', ''),
    v_inv_id::text,
    coalesce(nullif(trim(p_payload ->> 'inventory_item_name'), ''), v_inv_row.name),
    coalesce(nullif(trim(p_payload ->> 'inventory_unit'), ''), v_inv_row.unit),
    coalesce((p_payload ->> 'dose_grams')::numeric, 18),
    greatest(1, coalesce((p_payload ->> 'shots_count')::integer, 1)),
    coalesce((p_payload ->> 'total_grams')::numeric, v_deduct),
    v_deduct,
    NULLIF(p_payload ->> 'yield_ml', '')::numeric,
    NULLIF(p_payload ->> 'extraction_seconds', '')::numeric,
    coalesce(p_payload ->> 'grind_setting', ''),
    v_taste,
    coalesce(p_payload ->> 'notes', ''),
    coalesce(p_payload ->> 'barista_id', ''),
    coalesce(nullif(trim(p_payload ->> 'barista_name'), ''), 'Barista'),
    coalesce(nullif(trim(p_payload ->> 'barista_role'), ''), public.get_current_employee_role()),
    v_stock_before,
    v_stock_after,
    coalesce(NULLIF(p_payload ->> 'created_at', '')::timestamptz, now())
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'stock_before', v_stock_before,
    'stock_after', v_stock_after
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_shift_calibration_atomic(p_calibration_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cal public.shift_calibrations%ROWTYPE;
  v_inv_id uuid;
  v_new_stock numeric(12,4);
BEGIN
  IF NOT public.is_active_calibration_manager() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hanya Owner, Manager, atau Head Barista yang dapat menghapus catatan kalibrasi.');
  END IF;

  SELECT * INTO v_cal
  FROM public.shift_calibrations
  WHERE id = p_calibration_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Catatan kalibrasi tidak ditemukan.');
  END IF;

  BEGIN
    v_inv_id := v_cal.inventory_item_id::uuid;
    UPDATE public.inventory_items
    SET current_stock = round((coalesce(current_stock, 0) + coalesce(v_cal.deducted_stock_qty, 0))::numeric, 4),
        updated_at = now()
    WHERE id = v_inv_id
    RETURNING current_stock INTO v_new_stock;
  EXCEPTION
    WHEN others THEN
      v_new_stock := NULL;
  END;

  DELETE FROM public.shift_calibrations WHERE id = p_calibration_id;

  RETURN jsonb_build_object(
    'ok', true,
    'restored_qty', v_cal.deducted_stock_qty,
    'new_stock', v_new_stock
  );
END;
$$;

-- Izinkan eksekusi fungsi helper & RPC oleh anon/authenticated (validasi role dilakukan di dalam fungsi)
GRANT EXECUTE ON FUNCTION public.get_app_session_token() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_employee_role() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_employee_id() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_employee() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_manager_or_owner() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_head_barista_or_owner() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_calibration_manager() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_owner() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_employee_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.authenticate_employee_username(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_session_profile() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_app_session() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_all_employee_sessions(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_employee_username_credentials(text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_all_employees_for_owner() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_employee_by_owner(uuid, text, text, text, text, text, text, boolean, text, text, text, numeric, date, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_employee_by_owner(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pos_stock_levels() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pos_store_settings() TO anon, authenticated;
-- next_order_number() hanya dipanggil secara internal oleh checkout_order_atomic (SECURITY DEFINER)
REVOKE EXECUTE ON FUNCTION public.next_order_number() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_order_atomic(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_atomic(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_shift_calibration_atomic(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_shift_calibration_atomic(text) TO anon, authenticated;
CREATE OR REPLACE FUNCTION public.update_menu_item_atomic(
  p_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated public.menus%ROWTYPE;
BEGIN
  IF NOT public.is_active_manager_or_owner() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Hanya Owner atau Manager aktif yang dapat mengubah harga/data menu.'
    );
  END IF;

  UPDATE public.menus
  SET
    name = CASE WHEN p_payload ? 'name' THEN coalesce(nullif(trim(p_payload->>'name'), ''), name) ELSE name END,
    selling_price = CASE WHEN p_payload ? 'selling_price' THEN (p_payload->>'selling_price')::numeric(14,2) ELSE selling_price END,
    is_available = CASE WHEN p_payload ? 'is_available' THEN coalesce((p_payload->>'is_available')::boolean, is_available) ELSE is_available END,
    description = CASE WHEN p_payload ? 'description' THEN coalesce(p_payload->>'description', '') ELSE description END,
    image_url = CASE WHEN p_payload ? 'image_url' THEN nullif(p_payload->>'image_url', '') ELSE image_url END,
    visual_tone = CASE WHEN p_payload ? 'visual_tone' THEN coalesce(nullif(p_payload->>'visual_tone', ''), visual_tone) ELSE visual_tone END,
    category_id = CASE
      WHEN p_payload ? 'category_id' AND nullif(p_payload->>'category_id', '') IS NOT NULL
      THEN (p_payload->>'category_id')::uuid
      ELSE category_id
    END
  WHERE id = p_id
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Menu tidak ditemukan di database.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_updated.id,
    'selling_price', v_updated.selling_price,
    'name', v_updated.name,
    'is_available', v_updated.is_available
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_owner_alert_emails() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_menu_item_atomic(uuid, jsonb) TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- 11. STRICT RLS PER-ROLE (OWNER vs MANAGER vs HEAD BARISTA vs CASHIER)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'categories',
    'inventory_items',
    'menus',
    'menu_recipes',
    'customers',
    'orders',
    'order_items',
    'purchases',
    'purchase_items',
    'stock_opname_schedules',
    'stock_opname_logs',
    'stock_opname_details',
    'store_settings',
    'membership_program_settings',
    'member_redemption_logs',
    'store_videos',
    'vouchers',
    'vendors',
    'restock_requests',
    'operational_notifications',
    'whatsapp_logs',
    'cashier_shifts',
    'petty_cash_transactions',
    'petty_cash_weekly_budgets',
    'employee_shift_schedules',
    'employee_allowance_quotas',
    'employee_allowance_logs',
    'shift_calibrations'
  ]
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon, authenticated', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "Active staff full access" ON public.%I', t);
  END LOOP;
END $$;

-- A. Master katalog & promo: semua staf baca; hanya Owner/Manager ubah
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'categories',
    'menus',
    'menu_recipes',
    'vouchers',
    'membership_program_settings',
    'store_videos',
    'stock_opname_schedules'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Staff read catalog" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Staff read catalog" ON public.%I FOR SELECT TO anon, authenticated USING (public.is_active_employee())', t);

    EXECUTE format('DROP POLICY IF EXISTS "Manager/Owner manage catalog" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Manager/Owner manage catalog" ON public.%I FOR ALL TO anon, authenticated USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner())', t);
  END LOOP;
END $$;

-- B. Data biaya sensitif (Inventori penuh termasuk HPP/harga beli, Pembelian, Vendor): HANYA Owner & Manager!
--    Kasir membaca ketersediaan stok lewat RPC aman `get_pos_stock_levels()` (tanpa last_purchase_price).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'inventory_items',
    'purchases',
    'purchase_items',
    'vendors'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Manager/Owner manage cost data" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Manager/Owner manage cost data" ON public.%I FOR ALL TO anon, authenticated USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner())', t);
  END LOOP;
END $$;

-- C. Pengaturan Toko (memuat nomor WA Owner/Manager & email alert): baca/ubah terbatas!
--    Kasir membaca konfigurasi struk & pajak lewat RPC aman `get_pos_store_settings()`.
DROP POLICY IF EXISTS "Manager/Owner read store_settings" ON public.store_settings;
CREATE POLICY "Manager/Owner read store_settings"
  ON public.store_settings FOR SELECT TO anon, authenticated
  USING (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Owner manage store_settings" ON public.store_settings;
CREATE POLICY "Owner manage store_settings"
  ON public.store_settings FOR ALL TO anon, authenticated
  USING (public.is_active_owner()) WITH CHECK (public.is_active_owner());

-- D. Transaksi POS (orders & order_items): Transaksi selesai/batal bersifat permanen (tidak dapat dihapus siapa pun termasuk Owner); hanya draft POS sementara yang boleh dibersihkan saat selesai dibayar.
DROP POLICY IF EXISTS "Staff read orders" ON public.orders;
CREATE POLICY "Staff read orders"
  ON public.orders FOR SELECT TO anon, authenticated
  USING (public.is_active_employee());

DROP POLICY IF EXISTS "Staff insert orders" ON public.orders;
CREATE POLICY "Staff insert orders"
  ON public.orders FOR INSERT TO anon, authenticated
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Manager/Owner or draft update orders" ON public.orders;
CREATE POLICY "Manager/Owner or draft update orders"
  ON public.orders FOR UPDATE TO anon, authenticated
  USING (public.is_active_manager_or_owner() OR (public.is_active_employee() AND status = 'draft'))
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Manager/Owner or draft delete orders" ON public.orders;
DROP POLICY IF EXISTS "Owner or draft delete orders" ON public.orders;
DROP POLICY IF EXISTS "Draft only delete orders" ON public.orders;
CREATE POLICY "Draft only delete orders"
  ON public.orders FOR DELETE TO anon, authenticated
  USING (public.is_active_employee() AND status = 'draft');

DROP POLICY IF EXISTS "Staff read order_items" ON public.order_items;
CREATE POLICY "Staff read order_items"
  ON public.order_items FOR SELECT TO anon, authenticated
  USING (public.is_active_employee());

DROP POLICY IF EXISTS "Staff insert order_items" ON public.order_items;
CREATE POLICY "Staff insert order_items"
  ON public.order_items FOR INSERT TO anon, authenticated
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Manager/Owner modify order_items" ON public.order_items;
DROP POLICY IF EXISTS "Manager/Owner update order_items" ON public.order_items;
CREATE POLICY "Manager/Owner update order_items"
  ON public.order_items FOR UPDATE TO anon, authenticated
  USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Draft only delete order_items" ON public.order_items;
CREATE POLICY "Draft only delete order_items"
  ON public.order_items FOR DELETE TO anon, authenticated
  USING (
    public.is_active_employee()
    AND EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.status = 'draft'
    )
  );

-- E. Pelanggan & Penukaran Poin: Kasir boleh baca/tambah/edit; hapus hanya Owner/Manager
DROP POLICY IF EXISTS "Staff read customers" ON public.customers;
CREATE POLICY "Staff read customers"
  ON public.customers FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert customers" ON public.customers;
CREATE POLICY "Staff insert customers"
  ON public.customers FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Staff update customers" ON public.customers;
CREATE POLICY "Staff update customers"
  ON public.customers FOR UPDATE TO anon, authenticated USING (public.is_active_employee()) WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner delete customers" ON public.customers;
CREATE POLICY "Manager/Owner delete customers"
  ON public.customers FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Staff read redemptions" ON public.member_redemption_logs;
CREATE POLICY "Staff read redemptions"
  ON public.member_redemption_logs FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert redemptions" ON public.member_redemption_logs;
CREATE POLICY "Staff insert redemptions"
  ON public.member_redemption_logs FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner manage redemptions" ON public.member_redemption_logs;
CREATE POLICY "Manager/Owner manage redemptions"
  ON public.member_redemption_logs FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

-- F. Log Stock Opname: staf boleh baca & kirim hasil hitung; edit/hapus hanya Owner/Manager
DROP POLICY IF EXISTS "Staff read opname logs" ON public.stock_opname_logs;
CREATE POLICY "Staff read opname logs"
  ON public.stock_opname_logs FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert opname logs" ON public.stock_opname_logs;
CREATE POLICY "Staff insert opname logs"
  ON public.stock_opname_logs FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner modify opname logs" ON public.stock_opname_logs;
CREATE POLICY "Manager/Owner modify opname logs"
  ON public.stock_opname_logs FOR UPDATE TO anon, authenticated USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner());
DROP POLICY IF EXISTS "Manager/Owner delete opname logs" ON public.stock_opname_logs;
CREATE POLICY "Manager/Owner delete opname logs"
  ON public.stock_opname_logs FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Staff read opname details" ON public.stock_opname_details;
CREATE POLICY "Staff read opname details"
  ON public.stock_opname_details FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert opname details" ON public.stock_opname_details;
CREATE POLICY "Staff insert opname details"
  ON public.stock_opname_details FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner update opname details" ON public.stock_opname_details;
CREATE POLICY "Manager/Owner update opname details"
  ON public.stock_opname_details FOR UPDATE TO anon, authenticated USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner());
DROP POLICY IF EXISTS "Manager/Owner manage opname details" ON public.stock_opname_details;
CREATE POLICY "Manager/Owner manage opname details"
  ON public.stock_opname_details FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

-- G. Pengajuan Restock: Kasir boleh baca & mengajukan; hanya Owner/Manager yang menyetujui/menolak
DROP POLICY IF EXISTS "Staff read restock_requests" ON public.restock_requests;
CREATE POLICY "Staff read restock_requests"
  ON public.restock_requests FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert restock_requests" ON public.restock_requests;
CREATE POLICY "Staff insert restock_requests"
  ON public.restock_requests FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner update restock_requests" ON public.restock_requests;
CREATE POLICY "Manager/Owner update restock_requests"
  ON public.restock_requests FOR UPDATE TO anon, authenticated USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner());
DROP POLICY IF EXISTS "Manager/Owner delete restock_requests" ON public.restock_requests;
CREATE POLICY "Manager/Owner delete restock_requests"
  ON public.restock_requests FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

-- H. Notifikasi Operasional: staf membaca notifikasi untuk role-nya (atau Owner melihat semua)
DROP POLICY IF EXISTS "Staff read operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff read operational_notifications"
  ON public.operational_notifications FOR SELECT TO anon, authenticated
  USING (
    public.is_active_owner()
    OR (
      public.is_active_employee()
      AND (
        target_roles ? public.get_current_employee_role()
        OR target_roles ? 'all'
      )
    )
  );
DROP POLICY IF EXISTS "Staff insert operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff insert operational_notifications"
  ON public.operational_notifications FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Staff update operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff update operational_notifications"
  ON public.operational_notifications FOR UPDATE TO anon, authenticated USING (public.is_active_employee()) WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner delete operational_notifications" ON public.operational_notifications;
DROP POLICY IF EXISTS "Staff delete operational_notifications" ON public.operational_notifications;
CREATE POLICY "Staff delete operational_notifications"
  ON public.operational_notifications FOR DELETE TO anon, authenticated
  USING (
    public.is_active_manager_or_owner()
    OR (
      public.is_active_employee()
      AND (
        target_roles ? public.get_current_employee_role()
        OR target_roles ? 'all'
      )
    )
  );

-- I. Log WhatsApp: staf boleh mencatat log struk; baca & hapus hanya Owner/Manager
DROP POLICY IF EXISTS "Manager/Owner read whatsapp_logs" ON public.whatsapp_logs;
CREATE POLICY "Manager/Owner read whatsapp_logs"
  ON public.whatsapp_logs FOR SELECT TO anon, authenticated USING (public.is_active_manager_or_owner());
DROP POLICY IF EXISTS "Staff insert whatsapp_logs" ON public.whatsapp_logs;
CREATE POLICY "Staff insert whatsapp_logs"
  ON public.whatsapp_logs FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner delete whatsapp_logs" ON public.whatsapp_logs;
CREATE POLICY "Manager/Owner delete whatsapp_logs"
  ON public.whatsapp_logs FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

-- J. Shift Kasir & Petty Cash Multi-Perangkat:
--    Kasir & staf aktif boleh memulai/menutup shift, menetapkan alokasi mingguan petty cash,
--    dan mencatat transaksi petty cash; hapus transaksi orang lain hanya Owner/Manager.
DROP POLICY IF EXISTS "Staff read cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Staff read cashier_shifts"
  ON public.cashier_shifts FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Staff insert cashier_shifts"
  ON public.cashier_shifts FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Staff update cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Staff update cashier_shifts"
  ON public.cashier_shifts FOR UPDATE TO anon, authenticated USING (public.is_active_employee()) WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner delete cashier_shifts" ON public.cashier_shifts;
CREATE POLICY "Manager/Owner delete cashier_shifts"
  ON public.cashier_shifts FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Staff read petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Staff read petty_cash_transactions"
  ON public.petty_cash_transactions FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Staff insert petty_cash_transactions"
  ON public.petty_cash_transactions FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner update petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Manager/Owner update petty_cash_transactions"
  ON public.petty_cash_transactions FOR UPDATE TO anon, authenticated USING (public.is_active_manager_or_owner()) WITH CHECK (public.is_active_manager_or_owner());
DROP POLICY IF EXISTS "Owner or author delete petty_cash_transactions" ON public.petty_cash_transactions;
CREATE POLICY "Owner or author delete petty_cash_transactions"
  ON public.petty_cash_transactions FOR DELETE TO anon, authenticated
  USING (
    public.is_active_manager_or_owner()
    OR (
      public.is_active_employee()
      AND recorded_by_id = coalesce(public.get_current_employee_id()::text, '')
    )
  );

DROP POLICY IF EXISTS "Staff read petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Staff read petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Staff insert petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Staff update petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Staff update petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR UPDATE TO anon, authenticated USING (public.is_active_employee()) WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/Owner delete petty_cash_weekly_budgets" ON public.petty_cash_weekly_budgets;
CREATE POLICY "Manager/Owner delete petty_cash_weekly_budgets"
  ON public.petty_cash_weekly_budgets FOR DELETE TO anon, authenticated USING (public.is_active_manager_or_owner());

DROP POLICY IF EXISTS "Staff read finance_incomes" ON public.finance_incomes;
CREATE POLICY "Staff read finance_incomes"
  ON public.finance_incomes FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Owner insert finance_incomes" ON public.finance_incomes;
CREATE POLICY "Owner insert finance_incomes"
  ON public.finance_incomes FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_owner());
DROP POLICY IF EXISTS "Owner update finance_incomes" ON public.finance_incomes;
CREATE POLICY "Owner update finance_incomes"
  ON public.finance_incomes FOR UPDATE TO anon, authenticated USING (public.is_active_owner()) WITH CHECK (public.is_active_owner());
DROP POLICY IF EXISTS "Owner delete finance_incomes" ON public.finance_incomes;
CREATE POLICY "Owner delete finance_incomes"
  ON public.finance_incomes FOR DELETE TO anon, authenticated USING (public.is_active_owner());

DROP POLICY IF EXISTS "Staff read employee_shift_schedules" ON public.employee_shift_schedules;
CREATE POLICY "Staff read employee_shift_schedules"
  ON public.employee_shift_schedules FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Owner/HeadBarista manage employee_shift_schedules" ON public.employee_shift_schedules;
CREATE POLICY "Owner/HeadBarista manage employee_shift_schedules"
  ON public.employee_shift_schedules FOR ALL TO anon, authenticated
  USING (public.is_active_head_barista_or_owner())
  WITH CHECK (public.is_active_head_barista_or_owner());

DROP POLICY IF EXISTS "Staff read employee_allowance_quotas" ON public.employee_allowance_quotas;
CREATE POLICY "Staff read employee_allowance_quotas"
  ON public.employee_allowance_quotas FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Owner/HeadBarista manage employee_allowance_quotas" ON public.employee_allowance_quotas;
CREATE POLICY "Owner/HeadBarista manage employee_allowance_quotas"
  ON public.employee_allowance_quotas FOR ALL TO anon, authenticated
  USING (public.is_active_head_barista_or_owner())
  WITH CHECK (public.is_active_head_barista_or_owner());

DROP POLICY IF EXISTS "Staff read employee_allowance_logs" ON public.employee_allowance_logs;
CREATE POLICY "Staff read employee_allowance_logs"
  ON public.employee_allowance_logs FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Owner/HeadBarista manage employee_allowance_logs" ON public.employee_allowance_logs;
CREATE POLICY "Owner/HeadBarista manage employee_allowance_logs"
  ON public.employee_allowance_logs FOR ALL TO anon, authenticated
  USING (public.is_active_head_barista_or_owner())
  WITH CHECK (public.is_active_head_barista_or_owner());

DROP POLICY IF EXISTS "Staff read shift_calibrations" ON public.shift_calibrations;
CREATE POLICY "Staff read shift_calibrations"
  ON public.shift_calibrations FOR SELECT TO anon, authenticated USING (public.is_active_employee());
DROP POLICY IF EXISTS "Staff insert shift_calibrations" ON public.shift_calibrations;
CREATE POLICY "Staff insert shift_calibrations"
  ON public.shift_calibrations FOR INSERT TO anon, authenticated WITH CHECK (public.is_active_employee());
DROP POLICY IF EXISTS "Manager/HeadBarista/Owner delete shift_calibrations" ON public.shift_calibrations;
CREATE POLICY "Manager/HeadBarista/Owner delete shift_calibrations"
  ON public.shift_calibrations FOR DELETE TO anon, authenticated USING (public.is_active_calibration_manager());

-- Aktifkan publikasi Realtime untuk tabel sinkronisasi lintas perangkat
DO $$
DECLARE
  rt_tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH rt_tbl IN ARRAY ARRAY[
      'categories',
      'menus',
      'menu_recipes',
      'operational_notifications',
      'restock_requests',
      'cashier_shifts',
      'petty_cash_transactions',
      'petty_cash_weekly_budgets',
      'employee_shift_schedules',
      'employee_allowance_quotas',
      'employee_allowance_logs',
      'shift_calibrations'
    ]
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = rt_tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

-- Pastikan enum lama `item_category_type` (jika ada) mendukung nilai 'operational'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'item_category_type'
  ) THEN
    ALTER TYPE public.item_category_type ADD VALUE IF NOT EXISTS 'operational';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 12. KATEGORI DASAR AWAL (HANYA DIISI JIKA TABEL KATEGORI MASIH KOSONG)
-- Seluruh data inventori, menu, pesanan, keuangan, vendor, dan jadwal opname
-- dibiarkan bersih (kosong) siap untuk input / import data nyata client.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.categories) THEN
    INSERT INTO public.categories (name, icon_name, sort_order) VALUES
      ('Kopi & Espresso', 'coffee', 1),
      ('Non-Kopi & Teh', 'cup-soda', 2),
      ('Makanan Berat', 'utensils', 3),
      ('Pastry & Snack', 'cookie', 4);
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 13. WEB PUSH SUBSCRIPTIONS (NOTIFIKASI LATAR BELAKANG PWA)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL DEFAULT 'Karyawan',
  employee_role TEXT NOT NULL DEFAULT 'cashier'
    CHECK (employee_role IN ('owner', 'manager', 'head_barista', 'cashier')),
  device_label TEXT NOT NULL DEFAULT 'PWA Device',
  user_agent TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_role_active
  ON public.push_subscriptions (employee_role, is_active);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_employee_id
  ON public.push_subscriptions (employee_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff read push_subscriptions" ON public.push_subscriptions;
CREATE POLICY "Staff read push_subscriptions"
  ON public.push_subscriptions FOR SELECT TO anon, authenticated
  USING (public.is_active_employee());

DROP POLICY IF EXISTS "Staff insert push_subscriptions" ON public.push_subscriptions;
CREATE POLICY "Staff insert push_subscriptions"
  ON public.push_subscriptions FOR INSERT TO anon, authenticated
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Staff update push_subscriptions" ON public.push_subscriptions;
CREATE POLICY "Staff update push_subscriptions"
  ON public.push_subscriptions FOR UPDATE TO anon, authenticated
  USING (public.is_active_employee())
  WITH CHECK (public.is_active_employee());

DROP POLICY IF EXISTS "Staff delete push_subscriptions" ON public.push_subscriptions;
CREATE POLICY "Staff delete push_subscriptions"
  ON public.push_subscriptions FOR DELETE TO anon, authenticated
  USING (public.is_active_employee());

CREATE OR REPLACE FUNCTION public.upsert_push_subscription(
  p_id TEXT,
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_employee_id TEXT,
  p_employee_name TEXT,
  p_employee_role TEXT,
  p_device_label TEXT DEFAULT 'PWA Device',
  p_user_agent TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (auth.role() = 'service_role' OR public.is_active_employee()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya karyawan aktif yang dapat mendaftarkan push subscription';
  END IF;

  IF p_employee_role NOT IN ('owner', 'manager', 'head_barista', 'cashier') THEN
    RAISE EXCEPTION 'Role karyawan tidak valid: %', p_employee_role;
  END IF;

  INSERT INTO public.push_subscriptions (
    id, endpoint, p256dh, auth, employee_id, employee_name, employee_role,
    device_label, user_agent, is_active, created_at, updated_at, last_used_at
  )
  VALUES (
    p_id, p_endpoint, p_p256dh, p_auth,
    COALESCE(NULLIF(TRIM(p_employee_id), ''), 'unknown'),
    COALESCE(NULLIF(TRIM(p_employee_name), ''), 'Karyawan'),
    p_employee_role,
    COALESCE(NULLIF(TRIM(p_device_label), ''), 'PWA Device'),
    COALESCE(p_user_agent, ''),
    TRUE, NOW(), NOW(), NOW()
  )
  ON CONFLICT (endpoint) DO UPDATE SET
    id = EXCLUDED.id,
    p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth,
    employee_id = EXCLUDED.employee_id,
    employee_name = EXCLUDED.employee_name,
    employee_role = EXCLUDED.employee_role,
    device_label = EXCLUDED.device_label,
    user_agent = EXCLUDED.user_agent,
    is_active = TRUE,
    updated_at = NOW(),
    last_used_at = NOW();
END;
$$;

CREATE OR REPLACE FUNCTION public.deactivate_push_subscription(p_endpoint TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (auth.role() = 'service_role' OR public.is_active_employee()) THEN
    RAISE EXCEPTION 'Akses ditolak';
  END IF;

  UPDATE public.push_subscriptions
  SET is_active = FALSE, updated_at = NOW()
  WHERE endpoint = p_endpoint;
END;
$$;

GRANT EXECUTE ON FUNCTION public.upsert_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.deactivate_push_subscription(TEXT) TO anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 14. RPC PENYESUAIAN STOK OPNAME AMAN (OWNER, MANAGER & HEAD BARISTA)
-- Memperbarui current_stock & jadwal opname tanpa membuka kolom harga beli/HPP
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_stock_opname_adjustments(
  p_schedule_id uuid DEFAULT NULL,
  p_completed_at timestamptz DEFAULT now(),
  p_updates jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_item_id uuid;
  v_sku text;
  v_actual numeric;
  v_updated integer := 0;
  v_row_count integer := 0;
BEGIN
  IF NOT public.is_active_calibration_manager() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Hanya Owner, Manager, atau Head Barista yang dapat memperbarui stok opname.'
    );
  END IF;

  IF p_updates IS NOT NULL AND jsonb_typeof(p_updates) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_updates)
    LOOP
      v_actual := GREATEST(0, COALESCE((v_item->>'actual_stock')::numeric, 0));
      v_sku := NULLIF(TRIM(COALESCE(v_item->>'sku', '')), '');
      v_item_id := NULL;
      IF COALESCE(v_item->>'inventory_item_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
        v_item_id := (v_item->>'inventory_item_id')::uuid;
      END IF;

      IF v_item_id IS NOT NULL THEN
        UPDATE public.inventory_items
        SET current_stock = v_actual, updated_at = COALESCE(p_completed_at, now())
        WHERE id = v_item_id;
        GET DIAGNOSTICS v_row_count = ROW_COUNT;
        v_updated := v_updated + v_row_count;
      ELSIF v_sku IS NOT NULL THEN
        UPDATE public.inventory_items
        SET current_stock = v_actual, updated_at = COALESCE(p_completed_at, now())
        WHERE sku = v_sku;
        GET DIAGNOSTICS v_row_count = ROW_COUNT;
        v_updated := v_updated + v_row_count;
      END IF;
    END LOOP;
  END IF;

  IF p_schedule_id IS NOT NULL THEN
    UPDATE public.stock_opname_schedules
    SET last_completed_at = COALESCE(p_completed_at, now()), is_due_now = FALSE
    WHERE id = p_schedule_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'updated_count', v_updated);
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_stock_opname_adjustments(uuid, timestamptz, jsonb) TO anon, authenticated;

-- =============================================================================
-- 15. PROTEKSI ANTI-HAPUS TRANSAKSI (IMMUTABLE ORDERS) + SIAP ARSIP 60 HARI
-- =============================================================================
-- Memastikan pesanan berstatus selesai (completed) maupun dibatalkan (cancelled)
-- tidak dapat dihapus dari aplikasi oleh role apa pun termasuk Owner.
-- Untuk arsip data >60 hari ke Spreadsheet di masa depan, skrip arsip server/SQL
-- cukup menjalankan: SET LOCAL app.allow_order_archive = 'on'; dalam transaksi.

CREATE OR REPLACE FUNCTION public.prevent_non_draft_order_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status <> 'draft' AND COALESCE(current_setting('app.allow_order_archive', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Transaksi pesanan tidak dapat dihapus permanen demi integritas audit. Gunakan status Dibatalkan (cancelled).';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_non_draft_order_delete ON public.orders;
CREATE TRIGGER trg_prevent_non_draft_order_delete
  BEFORE DELETE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_non_draft_order_delete();

-- =============================================================================
-- 16. INDEX PERFORMA POLLING & LAPORAN
-- =============================================================================
-- Tanpa index, polling 30 detik dari beberapa perangkat dapat memicu full scan
-- pada orders/order_items/notifications. Index ini menjaga query tetap ringan
-- di Supabase Free dan mengurangi risiko connection timeout.
CREATE INDEX IF NOT EXISTS menus_category_id_idx ON public.menus (category_id);
CREATE INDEX IF NOT EXISTS menus_name_idx ON public.menus (name);
CREATE INDEX IF NOT EXISTS menu_recipes_menu_id_idx ON public.menu_recipes (menu_id);
CREATE INDEX IF NOT EXISTS menu_recipes_inventory_item_id_idx ON public.menu_recipes (inventory_item_id);
CREATE INDEX IF NOT EXISTS orders_created_at_idx ON public.orders (created_at DESC);
CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS order_items_menu_id_idx ON public.order_items (menu_id);
CREATE INDEX IF NOT EXISTS operational_notifications_created_at_idx ON public.operational_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS restock_requests_created_at_idx ON public.restock_requests (created_at DESC);
CREATE INDEX IF NOT EXISTS customers_created_at_idx ON public.customers (created_at DESC);
CREATE INDEX IF NOT EXISTS purchases_purchase_date_idx ON public.purchases (purchase_date DESC);
CREATE INDEX IF NOT EXISTS stock_opname_logs_completed_at_idx ON public.stock_opname_logs (completed_at DESC);
CREATE INDEX IF NOT EXISTS stock_opname_details_opname_log_id_idx ON public.stock_opname_details (opname_log_id);
CREATE INDEX IF NOT EXISTS login_audit_logs_logged_in_at_idx ON public.login_audit_logs (logged_in_at DESC);

-- =============================================================================
-- 17. RELASI ITEM PREP -> BAHAN INDUK
-- =============================================================================
-- Lihat supabase/20261211_p3_inventory_prep_components.sql untuk penjelasan.
-- 1 satuan prep_item membutuhkan quantity_per_unit satuan component_item.
CREATE TABLE IF NOT EXISTS public.inventory_prep_components (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prep_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  component_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  quantity_per_unit numeric(14, 4) NOT NULL CHECK (quantity_per_unit > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_prep_components_unique
  ON public.inventory_prep_components (prep_item_id, component_item_id);

CREATE INDEX IF NOT EXISTS inventory_prep_components_prep_idx
  ON public.inventory_prep_components (prep_item_id);

CREATE INDEX IF NOT EXISTS inventory_prep_components_component_idx
  ON public.inventory_prep_components (component_item_id);

-- Tabel baru via SQL Editor tidak otomatis mendapat izin anon/authenticated.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_prep_components TO anon, authenticated;

ALTER TABLE public.inventory_prep_components ENABLE ROW LEVEL SECURITY;

-- Semua staf (termasuk kasir) boleh membaca agar ketersediaan menu di POS akurat.
DROP POLICY IF EXISTS "Staff read inventory_prep_components" ON public.inventory_prep_components;
CREATE POLICY "Staff read inventory_prep_components"
  ON public.inventory_prep_components FOR SELECT TO anon, authenticated
  USING (public.is_active_employee());

-- Hanya Owner/Manager yang boleh mengubah relasi prep.
DROP POLICY IF EXISTS "Manager/Owner manage inventory_prep_components" ON public.inventory_prep_components;
CREATE POLICY "Manager/Owner manage inventory_prep_components"
  ON public.inventory_prep_components FOR ALL TO anon, authenticated
  USING (public.is_active_manager_or_owner())
  WITH CHECK (public.is_active_manager_or_owner());

-- ----------------------------------------------------------------------------
-- Verifikasi (jalankan manual, tidak otomatis)
-- ----------------------------------------------------------------------------
-- SELECT count(*) FROM public.inventory_prep_components;
-- SELECT p.name AS prep, c.name AS bahan, l.quantity_per_unit
--   FROM public.inventory_prep_components l
--   JOIN public.inventory_items p ON p.id = l.prep_item_id
--   JOIN public.inventory_items c ON c.id = l.component_item_id
--   ORDER BY p.name, c.name;
