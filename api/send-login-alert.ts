import type { IncomingMessage, ServerResponse } from 'http';
import nodemailer from 'nodemailer';
// Vercel menjalankan api/ sebagai Node ESM, jadi import relatif wajib ber-ekstensi .js.
import { isSameOriginRequest, parseSessionCookieHeader } from './auth-session.js';

const DEFAULT_OWNER_EMAIL = 'parisramaproject@gmail.com';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BODY_BYTES = 4096;

export type LoginAlertMethod = 'username' | 'email' | 'google';

export interface LoginAlertPayload {
  loginMethod?: LoginAlertMethod;
  username?: string;
  employeeName?: string;
  employeeEmail?: string;
  role?: string;
  shopName?: string;
  deviceInfo?: string;
  loggedInAt?: string;
}

export function normalizeGmailAppPassword(raw: string | undefined): string {
  // Google displays App Passwords in 4x4 groups with spaces (e.g. "abcd efgh ijkl mnop")
  return (raw ?? '').replace(/\s+/g, '').trim();
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function parseValidEmailList(raw: string | string[] | null | undefined): string[] {
  const parts = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,;\s]+/)
      : [];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const part of parts) {
    const cleaned = String(part ?? '').trim().toLowerCase();
    if (cleaned && EMAIL_PATTERN.test(cleaned) && !seen.has(cleaned)) {
      seen.add(cleaned);
      valid.push(cleaned);
    }
  }
  return valid;
}

export function resolveTargetOwnerEmail(
  env: Record<string, string | undefined>,
  registeredOwnerEmails?: string[]
): string {
  const fromEmployees = parseValidEmailList(registeredOwnerEmails);
  if (fromEmployees.length > 0) {
    return fromEmployees[0];
  }
  const configured = parseValidEmailList(env.OWNER_ALERT_EMAIL);
  if (configured.length > 0) {
    return configured[0];
  }
  const gmailUser = parseValidEmailList(env.GMAIL_USER);
  if (gmailUser.length > 0) {
    return gmailUser[0];
  }
  return DEFAULT_OWNER_EMAIL;
}

export function resolveTargetOwnerEmails(
  env: Record<string, string | undefined>,
  registeredOwnerEmails?: string[]
): string[] {
  const fromEmployees = parseValidEmailList(registeredOwnerEmails);
  if (fromEmployees.length > 0) return fromEmployees;
  const fromEnv = parseValidEmailList(env.OWNER_ALERT_EMAIL);
  if (fromEnv.length > 0) return fromEnv;
  const fromGmail = parseValidEmailList(env.GMAIL_USER);
  if (fromGmail.length > 0) return fromGmail;
  return [DEFAULT_OWNER_EMAIL];
}

function formatRoleLabel(role: string): string {
  const normalized = role.trim().toLowerCase();
  if (normalized === 'owner') return 'Owner';
  if (normalized === 'manager') return 'Manager';
  return 'Kasir';
}

function formatLoginMethodLabel(method: string | undefined): string {
  const normalized = (method ?? 'username').trim().toLowerCase();
  if (normalized === 'google') return 'Google OAuth';
  if (normalized === 'email') return 'Email & Kata Sandi';
  return 'Username & Kata Sandi';
}

function formatWibDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'full',
    timeStyle: 'medium',
    timeZone: 'Asia/Jakarta',
  }).format(parsed);
}

export function buildLoginAlertEmailContent(payload: LoginAlertPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const loginMethod = payload.loginMethod ?? 'username';
  const methodLabel = formatLoginMethodLabel(loginMethod);
  const username = String(payload.username ?? '').trim().slice(0, 64);
  const employeeName = String(payload.employeeName ?? 'Karyawan').trim().slice(0, 120);
  const employeeEmail = String(payload.employeeEmail ?? '-').trim().slice(0, 160);
  const roleLabel = formatRoleLabel(String(payload.role ?? 'cashier'));
  const shopName = String(payload.shopName ?? 'BrewFlow POS').trim().slice(0, 100);
  const deviceInfo = String(payload.deviceInfo ?? 'Web Browser').trim().slice(0, 140);
  const loggedInAt = formatWibDateTime(String(payload.loggedInAt ?? new Date().toISOString()));
  const accountIdentifier = username ? `@${username}` : employeeEmail;

  const subject =
    loginMethod === 'username'
      ? `[${shopName}] Konfirmasi Login Username: ${accountIdentifier} (${roleLabel})`
      : `[${shopName}] Notifikasi Login (${methodLabel}): ${employeeName} (${roleLabel})`;

  const text = [
    `Halo Owner ${shopName},`,
    '',
    `Terdeteksi aktivitas login ke sistem menggunakan ${methodLabel}:`,
    ...(username ? [`- Username: @${username}`] : []),
    `- Nama Karyawan: ${employeeName}`,
    `- Role Akses: ${roleLabel}`,
    `- Email Karyawan: ${employeeEmail}`,
    `- Metode Login: ${methodLabel}`,
    `- Waktu Login: ${loggedInAt} WIB`,
    `- Perangkat: ${deviceInfo}`,
    '',
    'Jika login ini tidak dikenali, segera ubah kata sandi atau nonaktifkan akun karyawan tersebut melalui menu Karyawan di BrewFlow POS.',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#F4F6F5; padding:24px; color:#1A2E26;">
      <div style="max-width:560px; margin:0 auto; background:#FFFFFF; border:1px solid #E5E7EB; border-radius:16px; padding:28px;">
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:16px;">
          <span style="display:inline-block; background:#109A58; color:#FFFFFF; font-weight:700; font-size:13px; padding:6px 12px; border-radius:8px;">${escapeHtml(shopName)}</span>
          <span style="font-size:12px; color:#6B7280;">Notifikasi Keamanan Login</span>
        </div>
        <h2 style="margin:0 0 8px; font-size:18px; color:#1A2E26;">Konfirmasi Login Sistem</h2>
        <p style="margin:0 0 18px; font-size:14px; color:#4B5563; line-height:1.5;">
          Seseorang baru saja masuk ke sistem <strong>${escapeHtml(shopName)}</strong> menggunakan <strong>${escapeHtml(methodLabel)}</strong>.
        </p>
        <table style="width:100%; border-collapse:collapse; font-size:13px; background:#F9FAFB; border-radius:12px; overflow:hidden;">
          ${username ? `<tr><td style="padding:10px 14px; color:#6B7280; border-bottom:1px solid #E5E7EB;">Username</td><td style="padding:10px 14px; font-weight:700; color:#1A2E26; border-bottom:1px solid #E5E7EB;">@${escapeHtml(username)}</td></tr>` : ''}
          <tr><td style="padding:10px 14px; color:#6B7280; border-bottom:1px solid #E5E7EB;">Nama Karyawan</td><td style="padding:10px 14px; font-weight:600; color:#1A2E26; border-bottom:1px solid #E5E7EB;">${escapeHtml(employeeName)}</td></tr>
          <tr><td style="padding:10px 14px; color:#6B7280; border-bottom:1px solid #E5E7EB;">Role Akses</td><td style="padding:10px 14px; font-weight:600; color:#109A58; border-bottom:1px solid #E5E7EB;">${escapeHtml(roleLabel)}</td></tr>
          <tr><td style="padding:10px 14px; color:#6B7280; border-bottom:1px solid #E5E7EB;">Email Terdaftar</td><td style="padding:10px 14px; color:#1A2E26; border-bottom:1px solid #E5E7EB;">${escapeHtml(employeeEmail)}</td></tr>
          <tr><td style="padding:10px 14px; color:#6B7280; border-bottom:1px solid #E5E7EB;">Metode Login</td><td style="padding:10px 14px; color:#1A2E26; border-bottom:1px solid #E5E7EB;">${escapeHtml(methodLabel)}</td></tr>
          <tr><td style="padding:10px 14px; color:#6B7280; border-bottom:1px solid #E5E7EB;">Waktu Login</td><td style="padding:10px 14px; color:#1A2E26; border-bottom:1px solid #E5E7EB;">${escapeHtml(loggedInAt)} WIB</td></tr>
          <tr><td style="padding:10px 14px; color:#6B7280;">Perangkat</td><td style="padding:10px 14px; color:#1A2E26;">${escapeHtml(deviceInfo)}</td></tr>
        </table>
        <p style="margin:18px 0 0; font-size:12px; color:#6B7280; line-height:1.5;">
          Jika aktivitas login ini tidak Anda kenali, segera buka menu <strong>Karyawan</strong> di BrewFlow POS untuk mengganti kata sandi atau menonaktifkan akun terkait.
        </p>
      </div>
    </div>
  `;

  return { subject, text, html };
}

function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0];
  return direct;
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<LoginAlertPayload | null> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed && typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) {
    return preParsed as LoginAlertPayload;
  }
  if (typeof preParsed === 'string') {
    if (Buffer.byteLength(preParsed, 'utf8') > MAX_BODY_BYTES) return null;
    try {
      const parsed = JSON.parse(preParsed);
      return parsed && typeof parsed === 'object' ? (parsed as LoginAlertPayload) : null;
    } catch {
      return null;
    }
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer | string) => {
      if (aborted) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        resolve(null);
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (aborted) return;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? (parsed as LoginAlertPayload) : null);
      } catch {
        resolve(null);
      }
    });

    req.on('error', () => {
      if (!aborted) {
        aborted = true;
        resolve(null);
      }
    });
  });
}

const APP_SESSION_TOKEN_REGEX = /^[a-f0-9]{64}$/i;

function resolveServerSupabaseConfig(env: Record<string, string | undefined>): {
  url: string;
  anonKey: string;
} | null {
  const url = (
    env.SUPABASE_URL ??
    env.VITE_SUPABASE_URL ??
    env.NEXT_PUBLIC_SUPABASE_URL ??
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (
    env.SUPABASE_ANON_KEY ??
    env.VITE_SUPABASE_ANON_KEY ??
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    ''
  ).trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

async function verifyCallerSessionWithSupabase(params: {
  sessionToken?: string | null;
  bearerToken?: string | null;
  env: Record<string, string | undefined>;
}): Promise<boolean> {
  const sbConfig = resolveServerSupabaseConfig(params.env);
  const candidateAppToken =
    params.sessionToken && APP_SESSION_TOKEN_REGEX.test(params.sessionToken)
      ? params.sessionToken
      : params.bearerToken && APP_SESSION_TOKEN_REGEX.test(params.bearerToken)
        ? params.bearerToken
        : null;

  // When Supabase env is configured on the server, cryptographically verify the session token / JWT
  if (sbConfig) {
    try {
      if (candidateAppToken) {
        const res = await fetch(`${sbConfig.url}/rest/v1/rpc/get_app_session_profile`, {
          method: 'POST',
          headers: {
            apikey: sbConfig.anonKey,
            Authorization: `Bearer ${sbConfig.anonKey}`,
            'Content-Type': 'application/json',
            'x-client-info': `brewflow-server bf-sess=${candidateAppToken.toLowerCase()}`,
          },
          body: '{}',
        });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as { status?: string } | null;
          if (data?.status === 'ok') return true;
        }
      }

      if (params.bearerToken && !APP_SESSION_TOKEN_REGEX.test(params.bearerToken)) {
        const userRes = await fetch(`${sbConfig.url}/auth/v1/user`, {
          method: 'GET',
          headers: {
            apikey: sbConfig.anonKey,
            Authorization: `Bearer ${params.bearerToken}`,
          },
        });
        if (userRes.ok) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  // Fallback only when server has no Supabase URL/key configured (local dev without Supabase env)
  return Boolean(candidateAppToken);
}

/**
 * Authoritatively resolves active Owner email(s) directly from Supabase on the server
 * (never trusting an arbitrary client-supplied recipient address as an open relay).
 * Lookup order:
 * 1. `rpc/get_owner_alert_emails` (SECURITY DEFINER RPC if deployed)
 * 2. `employees?role=eq.owner&is_active=eq.true&select=email` (using service role key or verified session)
 * 3. `store_settings?id=eq.default&select=owner_login_alert_email` (auto-synced from Data Karyawan)
 */
async function fetchRegisteredOwnerEmailsFromSupabase(params: {
  sessionToken?: string | null;
  bearerToken?: string | null;
  env: Record<string, string | undefined>;
}): Promise<string[]> {
  const sbConfig = resolveServerSupabaseConfig(params.env);
  if (!sbConfig) return [];

  const serviceRoleKey = (params.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const candidateAppToken =
    params.sessionToken && APP_SESSION_TOKEN_REGEX.test(params.sessionToken)
      ? params.sessionToken
      : params.bearerToken && APP_SESSION_TOKEN_REGEX.test(params.bearerToken)
        ? params.bearerToken
        : null;

  const baseHeaders: Record<string, string> = {
    apikey: serviceRoleKey || sbConfig.anonKey,
    Authorization: `Bearer ${
      serviceRoleKey ||
      (params.bearerToken && !APP_SESSION_TOKEN_REGEX.test(params.bearerToken)
        ? params.bearerToken
        : sbConfig.anonKey)
    }`,
    'Content-Type': 'application/json',
  };
  if (candidateAppToken && !serviceRoleKey) {
    baseHeaders['x-client-info'] = `brewflow-server bf-sess=${candidateAppToken.toLowerCase()}`;
  }

  // 1. Try SECURITY DEFINER RPC `get_owner_alert_emails` if installed
  try {
    const rpcRes = await fetch(`${sbConfig.url}/rest/v1/rpc/get_owner_alert_emails`, {
      method: 'POST',
      headers: baseHeaders,
      body: '{}',
    });
    if (rpcRes.ok) {
      const rpcData = (await rpcRes.json().catch(() => null)) as unknown;
      if (Array.isArray(rpcData)) {
        const extracted = rpcData.map((row) =>
          typeof row === 'string'
            ? row
            : row && typeof row === 'object' && 'email' in row
              ? String((row as { email?: unknown }).email ?? '')
              : ''
        );
        const valid = parseValidEmailList(extracted);
        if (valid.length > 0) return valid;
      }
    }
  } catch {
    // Fall through to direct table lookup
  }

  // 2. Query active Owner rows directly from `employees` table
  try {
    const empRes = await fetch(
      `${sbConfig.url}/rest/v1/employees?role=eq.owner&is_active=eq.true&select=email`,
      {
        method: 'GET',
        headers: baseHeaders,
      }
    );
    if (empRes.ok) {
      const rows = (await empRes.json().catch(() => null)) as Array<{ email?: string }> | null;
      if (Array.isArray(rows)) {
        const valid = parseValidEmailList(rows.map((r) => String(r.email ?? '')));
        if (valid.length > 0) return valid;
      }
    }
  } catch {
    // Fall through to store_settings lookup
  }

  // 3. Fallback to `store_settings.owner_login_alert_email` (kept synced with Data Karyawan)
  try {
    const settingsRes = await fetch(
      `${sbConfig.url}/rest/v1/store_settings?id=eq.default&select=owner_login_alert_email`,
      {
        method: 'GET',
        headers: baseHeaders,
      }
    );
    if (settingsRes.ok) {
      const rows = (await settingsRes.json().catch(() => null)) as
        | Array<{ owner_login_alert_email?: string }>
        | null;
      if (Array.isArray(rows) && rows[0]?.owner_login_alert_email) {
        const valid = parseValidEmailList(rows[0].owner_login_alert_email);
        if (valid.length > 0) return valid;
      }
    }
  } catch {
    // Fall through to env default
  }

  return [];
}

export default async function handleSendLoginAlertRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { sent: false, error: 'Method tidak diizinkan.' });
    return;
  }

  if (!isSameOriginRequest(req.headers)) {
    sendJson(res, 403, { sent: false, error: 'Permintaan tidak valid.' });
    return;
  }

  // Verify active app_sessions cookie OR authentic Bearer token against Supabase
  const sessionCookie = parseSessionCookieHeader(getHeaderValue(req.headers, 'cookie'));
  const authHeader = (getHeaderValue(req.headers, 'authorization') ?? '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : null;

  if (!sessionCookie && !bearerToken) {
    sendJson(res, 401, { sent: false, error: 'Sesi aktif diperlukan untuk mengirim notifikasi email.' });
    return;
  }

  const verified = await verifyCallerSessionWithSupabase({
    sessionToken: sessionCookie?.token ?? null,
    bearerToken,
    env: process.env,
  });
  if (!verified) {
    sendJson(res, 401, {
      sent: false,
      error: 'Token sesi tidak valid atau sudah kedaluwarsa.',
    });
    return;
  }

  const body = await readJsonBody(req);
  const hasIdentifier = Boolean(
    body && (String(body.username ?? '').trim() || String(body.employeeEmail ?? '').trim())
  );
  if (!body || !hasIdentifier) {
    sendJson(res, 400, { sent: false, error: 'Identitas login (username atau email) wajib disertakan.' });
    return;
  }

  const registeredOwnerEmails = await fetchRegisteredOwnerEmailsFromSupabase({
    sessionToken: sessionCookie?.token ?? null,
    bearerToken,
    env: process.env,
  });
  const targetOwnerEmails = resolveTargetOwnerEmails(process.env, registeredOwnerEmails);
  const targetOwnerEmailLabel = targetOwnerEmails.join(', ');
  const { subject, text, html } = buildLoginAlertEmailContent(body);
  const shopName = String(body.shopName ?? 'BrewFlow POS').trim().slice(0, 100);

  // Option 1 (Primary): Google Gmail SMTP using Sandi Aplikasi (App Password)
  const gmailUser = (process.env.GMAIL_USER ?? '').trim();
  const gmailAppPassword = normalizeGmailAppPassword(process.env.GMAIL_APP_PASSWORD);

  if (gmailUser && gmailAppPassword) {
    if (!EMAIL_PATTERN.test(gmailUser)) {
      sendJson(res, 200, {
        sent: false,
        configured: true,
        provider: 'gmail_smtp',
        error: 'Format GMAIL_USER pada Environment Variables tidak valid.',
      });
      return;
    }

    try {
      const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: {
          user: gmailUser,
          pass: gmailAppPassword,
        },
      });

      const info = await transporter.sendMail({
        from: `"${shopName.replaceAll('"', '')}" <${gmailUser}>`,
        to: targetOwnerEmails.join(', '),
        subject,
        text,
        html,
      });

      sendJson(res, 200, {
        sent: true,
        configured: true,
        provider: 'gmail_smtp',
        to: targetOwnerEmailLabel,
        id: info.messageId ?? null,
      });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim via Gmail SMTP.';
      sendJson(res, 200, {
        sent: false,
        configured: true,
        provider: 'gmail_smtp',
        to: targetOwnerEmailLabel,
        error: `Gmail SMTP gagal: ${msg}. Pastikan Verifikasi 2 Langkah aktif dan GMAIL_APP_PASSWORD adalah Sandi Aplikasi 16 karakter.`,
      });
      return;
    }
  }

  // Option 2 (Fallback): Resend API
  const resendApiKey = (process.env.RESEND_API_KEY ?? '').trim();
  if (resendApiKey) {
    try {
      const fromEmail =
        (process.env.ALERT_FROM_EMAIL ?? '').trim() || `${shopName} <onboarding@resend.dev>`;
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: targetOwnerEmails,
          subject,
          text,
          html,
        }),
      });
      const resendBody = (await resendRes.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };
      if (!resendRes.ok) {
        sendJson(res, 200, {
          sent: false,
          configured: true,
          provider: 'resend',
          to: targetOwnerEmailLabel,
          error: resendBody.message || `Resend API HTTP ${resendRes.status}`,
        });
        return;
      }
      sendJson(res, 200, {
        sent: true,
        configured: true,
        provider: 'resend',
        to: targetOwnerEmailLabel,
        id: resendBody.id ?? null,
      });
      return;
    } catch (err) {
      sendJson(res, 200, {
        sent: false,
        configured: true,
        provider: 'resend',
        error: err instanceof Error ? err.message : 'Gagal menghubungi Resend API.',
      });
      return;
    }
  }

  sendJson(res, 200, {
    sent: false,
    configured: false,
    to: targetOwnerEmailLabel,
    error:
      'GMAIL_USER & GMAIL_APP_PASSWORD belum dipasang di Vercel Environment Variables. Tambahkan keduanya untuk mengirim email langsung via Sandi Aplikasi Google.',
  });
}
