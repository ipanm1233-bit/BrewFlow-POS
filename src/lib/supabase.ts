import { createClient } from '@supabase/supabase-js';

const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {}) as Record<
  string,
  string | undefined
>;

export function normalizeSupabaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+(rest|auth|storage|realtime)\/v\d+\/?$/i, '').replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return trimmed.replace(/\/+(rest|auth|storage|realtime)\/v\d+\/?$/i, '').replace(/\/+$/, '');
  }
}

// Support both Vite (`VITE_*`) and Vercel-Supabase Marketplace (`NEXT_PUBLIC_*`) public env vars.
const supabaseUrl = normalizeSupabaseUrl(env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '');
const supabaseAnonKey = (
  env.VITE_SUPABASE_ANON_KEY ||
  env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
  ''
).trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

// In-memory cryptographic session token issued by Supabase `authenticate_employee_username` RPC.
// Never persisted to localStorage; sent over HTTPS inside the CORS-allowed `x-client-info` header.
let activeAppSessionToken: string | null = null;

export function setAppSessionToken(token: string | null): void {
  activeAppSessionToken = token && /^[a-f0-9]{64}$/i.test(token.trim()) ? token.trim() : null;
}

export function getAppSessionToken(): string | null {
  return activeAppSessionToken;
}

/**
 * Returns the public Supabase connection config used by browser clients.
 * Values are public (anon key), so they are safe to expose to UI helpers such as
 * the Storage uploader that needs to build its own request headers.
 */
export function getSupabaseClientConfig(): { url: string; anonKey: string } | null {
  return isSupabaseConfigured ? { url: supabaseUrl, anonKey: supabaseAnonKey } : null;
}

/**
 * Appends the username-session token (`bf-sess=<64 hex>`) to `x-client-info`.
 * Shared by the global fetch wrapper and direct XHR uploads (Storage progress).
 */
export function withAppSessionHeader(inputHeaders?: HeadersInit): Headers {
  const headers = new Headers(inputHeaders);
  if (activeAppSessionToken) {
    const currentClientInfo = headers.get('x-client-info') || 'supabase-js-web';
    if (!currentClientInfo.includes('bf-sess=')) {
      headers.set('x-client-info', `${currentClientInfo}; bf-sess=${activeAppSessionToken}`);
    }
  }
  return headers;
}

const sessionAwareFetch: typeof fetch = (input, init) => {
  const headers = withAppSessionHeader(
    init?.headers ?? (input instanceof Request ? input.headers : undefined)
  );
  return fetch(input, { ...init, headers, cache: 'no-store' });
};

/**
 * Limits concurrent GET/HEAD requests from one browser tab.
 *
 * Login and hydration fire many reads at once. On Supabase Free, a spike from
 * several devices can exhaust the Postgres/PostgREST pool and cause
 * `DbConnectionTimeout` / HTTP 544 for every user. Writes (POST/PATCH/DELETE)
 * deliberately bypass the queue so checkout and menu edits are never delayed.
 */
const MAX_CONCURRENT_READS = 4;
let activeReads = 0;
const readWaiters: Array<() => void> = [];

function acquireReadSlot(): Promise<void> {
  if (activeReads < MAX_CONCURRENT_READS) {
    activeReads += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    readWaiters.push(() => {
      activeReads += 1;
      resolve();
    });
  });
}

function releaseReadSlot(): void {
  activeReads = Math.max(0, activeReads - 1);
  const next = readWaiters.shift();
  if (next) next();
}

function resolveRequestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return input.method.toUpperCase();
  }
  return 'GET';
}

const limitedFetch: typeof fetch = async (input, init) => {
  const method = resolveRequestMethod(input, init);
  if (method !== 'GET' && method !== 'HEAD') {
    return sessionAwareFetch(input, init);
  }

  await acquireReadSlot();
  try {
    return await sessionAwareFetch(input, init);
  } finally {
    releaseReadSlot();
  }
};

/**
 * Explicit safe column projection for `public.employees`.
 * Never includes `password_hash` (restricted by PostgreSQL column-level GRANTs to prevent 42501 errors).
 */
export const EMPLOYEE_SAFE_COLUMNS =
  'id, auth_user_id, full_name, email, username, role, phone_number, is_active, shift, position, employment_status, monthly_salary, join_date, emergency_contact, notes, created_at';

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
      global: {
        fetch: limitedFetch,
      },
    })
  : null;
