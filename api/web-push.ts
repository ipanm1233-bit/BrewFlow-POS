import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import * as webpushNamespace from 'web-push';
// Vercel menjalankan api/ sebagai Node ESM (package.json "type": "module"),
// jadi import relatif wajib memakai ekstensi hasil build (.js). Lihat api/relativeImports.test.ts
import { isSameOriginRequest, parseSessionCookieHeader } from './auth-session.js';

const webpush =
  (webpushNamespace as unknown as { default?: typeof webpushNamespace }).default ??
  webpushNamespace;

const MAX_BODY_BYTES = 16 * 1024;
const APP_SESSION_TOKEN_REGEX = /^[a-f0-9]{64}$/i;
const VALID_ROLES = new Set(['owner', 'manager', 'head_barista', 'cashier']);

export interface PushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface StoredPushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  employee_id: string;
  employee_name: string;
  employee_role: string;
  is_active: boolean;
}

export interface VapidConfig {
  configured: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
}

function getHeaderValue(headers: IncomingMessage['headers'], name: string): string | undefined {
  const val = headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0];
  return typeof val === 'string' ? val : undefined;
}

function sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.end(JSON.stringify(payload));
}

export function isValidPushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function validatePushSubscriptionPayload(raw: unknown): PushSubscriptionPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  if (!isValidPushEndpoint(candidate.endpoint)) return null;
  const p256dh = typeof candidate.keys?.p256dh === 'string' ? candidate.keys.p256dh.trim() : '';
  const auth = typeof candidate.keys?.auth === 'string' ? candidate.keys.auth.trim() : '';
  if (p256dh.length < 32 || p256dh.length > 256 || auth.length < 12 || auth.length > 128) {
    return null;
  }
  return {
    endpoint: candidate.endpoint.trim(),
    keys: { p256dh, auth },
  };
}

export function computeSubscriptionId(endpoint: string): string {
  return `push_${crypto.createHash('sha256').update(endpoint.trim()).digest('hex').slice(0, 32)}`;
}

export function resolveVapidConfig(env: Record<string, string | undefined>): VapidConfig {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '').trim();
  const privateKey = (env.VAPID_PRIVATE_KEY ?? '').trim();
  const rawSubject = (env.VAPID_SUBJECT ?? '').trim();
  const fallbackEmail = (env.GMAIL_USER ?? 'admin@brewflow.pos').trim();
  const subject =
    rawSubject && (rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://'))
      ? rawSubject
      : `mailto:${fallbackEmail}`;

  const configured = Boolean(publicKey.length >= 40 && privateKey.length >= 24);
  return {
    configured,
    publicKey: configured ? publicKey : null,
    privateKey: configured ? privateKey : null,
    subject,
  };
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed && typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) {
    return preParsed as Record<string, unknown>;
  }
  if (typeof preParsed === 'string' && preParsed.trim()) {
    try {
      const parsed = JSON.parse(preParsed);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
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
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null);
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

function resolveServerSupabaseConfig(env: Record<string, string | undefined>): {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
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
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!url || (!anonKey && !serviceRoleKey)) return null;
  return { url, anonKey: anonKey || serviceRoleKey, serviceRoleKey };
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
        if (userRes.ok) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  return Boolean(candidateAppToken);
}

function buildSupabaseHeaders(params: {
  sbConfig: { url: string; anonKey: string; serviceRoleKey: string };
  sessionToken?: string | null;
  bearerToken?: string | null;
}): Record<string, string> {
  const { sbConfig, sessionToken, bearerToken } = params;
  const candidateAppToken =
    sessionToken && APP_SESSION_TOKEN_REGEX.test(sessionToken)
      ? sessionToken
      : bearerToken && APP_SESSION_TOKEN_REGEX.test(bearerToken)
        ? bearerToken
        : null;

  const headers: Record<string, string> = {
    apikey: sbConfig.serviceRoleKey || sbConfig.anonKey,
    Authorization: `Bearer ${
      sbConfig.serviceRoleKey ||
      (bearerToken && !APP_SESSION_TOKEN_REGEX.test(bearerToken) ? bearerToken : sbConfig.anonKey)
    }`,
    'Content-Type': 'application/json',
  };

  if (candidateAppToken && !sbConfig.serviceRoleKey) {
    headers['x-client-info'] = `brewflow-server bf-sess=${candidateAppToken.toLowerCase()}`;
  }
  return headers;
}

async function upsertSubscriptionInSupabase(params: {
  sbConfig: { url: string; anonKey: string; serviceRoleKey: string };
  headers: Record<string, string>;
  subscription: PushSubscriptionPayload;
  employeeId: string;
  employeeName: string;
  employeeRole: string;
  deviceLabel: string;
  userAgent: string;
}): Promise<{ ok: boolean; error?: string }> {
  const id = computeSubscriptionId(params.subscription.endpoint);
  const now = new Date().toISOString();

  try {
    const rpcRes = await fetch(`${params.sbConfig.url}/rest/v1/rpc/upsert_push_subscription`, {
      method: 'POST',
      headers: params.headers,
      body: JSON.stringify({
        p_id: id,
        p_endpoint: params.subscription.endpoint,
        p_p256dh: params.subscription.keys.p256dh,
        p_auth: params.subscription.keys.auth,
        p_employee_id: params.employeeId,
        p_employee_name: params.employeeName,
        p_employee_role: params.employeeRole,
        p_device_label: params.deviceLabel,
        p_user_agent: params.userAgent,
      }),
    });
    if (rpcRes.ok) {
      return { ok: true };
    }
  } catch {
    // Fall back to direct REST upsert
  }

  try {
    const res = await fetch(`${params.sbConfig.url}/rest/v1/push_subscriptions?on_conflict=endpoint`, {
      method: 'POST',
      headers: {
        ...params.headers,
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        id,
        endpoint: params.subscription.endpoint,
        p256dh: params.subscription.keys.p256dh,
        auth: params.subscription.keys.auth,
        employee_id: params.employeeId,
        employee_name: params.employeeName,
        employee_role: params.employeeRole,
        device_label: params.deviceLabel,
        user_agent: params.userAgent,
        is_active: true,
        updated_at: now,
        last_used_at: now,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, error: txt || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

async function deactivateEndpointInSupabase(params: {
  sbConfig: { url: string; anonKey: string; serviceRoleKey: string };
  headers: Record<string, string>;
  endpoint: string;
}): Promise<void> {
  try {
    const rpcRes = await fetch(`${params.sbConfig.url}/rest/v1/rpc/deactivate_push_subscription`, {
      method: 'POST',
      headers: params.headers,
      body: JSON.stringify({ p_endpoint: params.endpoint }),
    });
    if (rpcRes.ok) return;
  } catch {
    // Fall back to REST PATCH
  }

  try {
    await fetch(
      `${params.sbConfig.url}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(params.endpoint)}`,
      {
        method: 'PATCH',
        headers: {
          ...params.headers,
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          is_active: false,
          updated_at: new Date().toISOString(),
        }),
      }
    );
  } catch {
    // Best-effort cleanup
  }
}

async function fetchActiveSubscriptionsByRoles(params: {
  sbConfig: { url: string; anonKey: string; serviceRoleKey: string };
  headers: Record<string, string>;
  targetRoles: string[];
}): Promise<StoredPushSubscriptionRow[]> {
  const validRoles = params.targetRoles.filter((r) => VALID_ROLES.has(r));
  if (validRoles.length === 0) return [];
  const roleFilter = validRoles.join(',');
  try {
    const res = await fetch(
      `${params.sbConfig.url}/rest/v1/push_subscriptions?is_active=eq.true&employee_role=in.(${encodeURIComponent(roleFilter)})&select=id,endpoint,p256dh,auth,employee_id,employee_name,employee_role,is_active`,
      {
        method: 'GET',
        headers: params.headers,
      }
    );
    if (!res.ok) return [];
    const data = (await res.json().catch(() => [])) as unknown;
    return Array.isArray(data) ? (data as StoredPushSubscriptionRow[]) : [];
  } catch {
    return [];
  }
}

export default async function handleWebPushRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  const vapid = resolveVapidConfig(process.env);

  if (method === 'GET') {
    sendJson(res, 200, {
      configured: vapid.configured,
      publicKey: vapid.configured ? vapid.publicKey : null,
    });
    return;
  }

  if (method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    sendJson(res, 405, { ok: false, error: 'Method tidak diizinkan.' });
    return;
  }

  if (!isSameOriginRequest(req.headers)) {
    sendJson(res, 403, { ok: false, error: 'Permintaan tidak valid.' });
    return;
  }

  const sessionCookie = parseSessionCookieHeader(getHeaderValue(req.headers, 'cookie'));
  const authHeader = (getHeaderValue(req.headers, 'authorization') ?? '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : null;

  if (!sessionCookie && !bearerToken) {
    sendJson(res, 401, { ok: false, error: 'Sesi aktif diperlukan.' });
    return;
  }

  const verified = await verifyCallerSessionWithSupabase({
    sessionToken: sessionCookie?.token ?? null,
    bearerToken,
    env: process.env,
  });
  if (!verified) {
    sendJson(res, 401, { ok: false, error: 'Token sesi tidak valid.' });
    return;
  }

  const body = await readJsonBody(req);
  if (!body) {
    sendJson(res, 400, { ok: false, error: 'Body JSON tidak valid.' });
    return;
  }

  const action = String(body.action ?? '').trim().toLowerCase();
  const sbConfig = resolveServerSupabaseConfig(process.env);

  if (action === 'subscribe') {
    const subscription = validatePushSubscriptionPayload(body.subscription);
    if (!subscription) {
      sendJson(res, 400, { ok: false, error: 'Format PushSubscription tidak valid.' });
      return;
    }

    const employeeRole = String(body.employeeRole ?? 'cashier').trim().toLowerCase();
    if (!VALID_ROLES.has(employeeRole)) {
      sendJson(res, 400, { ok: false, error: 'Role karyawan tidak valid.' });
      return;
    }

    const employeeId = String(body.employeeId ?? '').trim().slice(0, 100);
    const employeeName = String(body.employeeName ?? 'Karyawan').trim().slice(0, 120);
    const deviceLabel = String(body.deviceLabel ?? 'PWA Device').trim().slice(0, 120);
    const userAgent = String(getHeaderValue(req.headers, 'user-agent') ?? '').slice(0, 240);

    if (!sbConfig) {
      sendJson(res, 200, { ok: true, persisted: false, configured: vapid.configured });
      return;
    }

    const headers = buildSupabaseHeaders({
      sbConfig,
      sessionToken: sessionCookie?.token ?? null,
      bearerToken,
    });
    const upsertRes = await upsertSubscriptionInSupabase({
      sbConfig,
      headers,
      subscription,
      employeeId: employeeId || 'unknown',
      employeeName,
      employeeRole,
      deviceLabel,
      userAgent,
    });

    sendJson(res, 200, {
      ok: upsertRes.ok,
      persisted: upsertRes.ok,
      configured: vapid.configured,
      error: upsertRes.error,
    });
    return;
  }

  if (action === 'unsubscribe') {
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!isValidPushEndpoint(endpoint)) {
      sendJson(res, 400, { ok: false, error: 'Endpoint push tidak valid.' });
      return;
    }

    if (sbConfig) {
      const headers = buildSupabaseHeaders({
        sbConfig,
        sessionToken: sessionCookie?.token ?? null,
        bearerToken,
      });
      await deactivateEndpointInSupabase({ sbConfig, headers, endpoint });
    }

    sendJson(res, 200, { ok: true });
    return;
  }

  if (action === 'test') {
    if (!vapid.configured || !vapid.publicKey || !vapid.privateKey) {
      sendJson(res, 200, {
        ok: false,
        configured: false,
        error: 'VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY belum diatur di server.',
      });
      return;
    }

    const subscription = validatePushSubscriptionPayload(body.subscription);
    if (!subscription) {
      sendJson(res, 400, { ok: false, error: 'PushSubscription perangkat belum tersedia.' });
      return;
    }

    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
    const payload = JSON.stringify({
      title: String(body.title ?? 'BrewFlow POS — Tes Push').slice(0, 120),
      body: String(body.body ?? 'Notifikasi push aktif.').slice(0, 300),
      tag: `brewflow-test-${Date.now()}`,
      targetPage: 'dashboard',
      url: '/',
      requireInteraction: false,
    });

    try {
      await webpush.sendNotification(subscription, payload, { TTL: 60 });
      sendJson(res, 200, { ok: true, configured: true, sentCount: 1 });
    } catch (err) {
      const statusCode =
        err && typeof err === 'object' && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : 0;
      if ((statusCode === 404 || statusCode === 410) && sbConfig) {
        const headers = buildSupabaseHeaders({
          sbConfig,
          sessionToken: sessionCookie?.token ?? null,
          bearerToken,
        });
        await deactivateEndpointInSupabase({ sbConfig, headers, endpoint: subscription.endpoint });
      }
      sendJson(res, 200, {
        ok: false,
        configured: true,
        error: err instanceof Error ? err.message : 'Gagal mengirim Web Push tes.',
      });
    }
    return;
  }

  if (action === 'send') {
    if (!vapid.configured || !vapid.publicKey || !vapid.privateKey) {
      sendJson(res, 200, { ok: false, configured: false, sentCount: 0 });
      return;
    }

    if (!sbConfig) {
      sendJson(res, 200, { ok: false, configured: true, sentCount: 0 });
      return;
    }

    const targetRolesRaw = Array.isArray(body.targetRoles) ? body.targetRoles : [];
    const targetRoles = targetRolesRaw
      .map((r) => String(r ?? '').trim().toLowerCase())
      .filter((r) => VALID_ROLES.has(r));

    if (targetRoles.length === 0) {
      sendJson(res, 400, { ok: false, error: 'targetRoles wajib diisi.' });
      return;
    }

    const senderEndpoint =
      typeof body.senderEndpoint === 'string' ? body.senderEndpoint.trim() : '';
    const title = String(body.title ?? 'BrewFlow POS').trim().slice(0, 120);
    const message = String(body.body ?? '').trim().slice(0, 320);
    const tag = String(body.tag ?? `brewflow-${Date.now()}`).trim().slice(0, 120);
    const targetPage = String(body.targetPage ?? 'dashboard').trim().slice(0, 60);
    const notificationId = String(body.notificationId ?? tag).trim().slice(0, 120);
    const requireInteraction = Boolean(body.requireInteraction);

    if (!message) {
      sendJson(res, 400, { ok: false, error: 'Isi notifikasi wajib diisi.' });
      return;
    }

    const headers = buildSupabaseHeaders({
      sbConfig,
      sessionToken: sessionCookie?.token ?? null,
      bearerToken,
    });

    const rows = await fetchActiveSubscriptionsByRoles({
      sbConfig,
      headers,
      targetRoles,
    });

    const recipients = rows.filter(
      (row) => row.endpoint && row.p256dh && row.auth && row.endpoint !== senderEndpoint
    );

    if (recipients.length === 0) {
      sendJson(res, 200, { ok: true, configured: true, sentCount: 0, totalTargets: 0 });
      return;
    }

    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
    const pushPayload = JSON.stringify({
      title,
      body: message,
      tag,
      targetPage,
      url: `/?page=${encodeURIComponent(targetPage)}`,
      requireInteraction,
      notificationId,
    });

    let sentCount = 0;
    let failedCount = 0;
    const expiredEndpoints: string[] = [];

    await Promise.all(
      recipients.map(async (row) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: row.endpoint,
              keys: { p256dh: row.p256dh, auth: row.auth },
            },
            pushPayload,
            { TTL: 60 * 60 * 6 }
          );
          sentCount += 1;
        } catch (err) {
          failedCount += 1;
          const statusCode =
            err && typeof err === 'object' && 'statusCode' in err
              ? Number((err as { statusCode?: unknown }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            expiredEndpoints.push(row.endpoint);
          }
        }
      })
    );

    if (expiredEndpoints.length > 0) {
      await Promise.all(
        expiredEndpoints.map((endpoint) =>
          deactivateEndpointInSupabase({ sbConfig, headers, endpoint })
        )
      );
    }

    sendJson(res, 200, {
      ok: true,
      configured: true,
      sentCount,
      failedCount,
      totalTargets: recipients.length,
    });
    return;
  }

  sendJson(res, 400, { ok: false, error: 'Aksi web-push tidak dikenal.' });
}
