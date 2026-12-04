// Supabase Edge Function: supabase/functions/send-opname-reminder/index.ts
// 24/7 Cron-triggered Stock Opname Reminder dispatcher (runs even when no browser tab is open).
// Deploy: supabase functions deploy send-opname-reminder --no-verify-jwt
// Secrets required:
//   supabase secrets set CRON_SECRET=RANDOM_LONG_SECRET
//   supabase secrets set WHATSAPP_GATEWAY_PROVIDER=fonnte
//   supabase secrets set WHATSAPP_GATEWAY_URL=https://api.fonnte.com/send
//   supabase secrets set WHATSAPP_API_TOKEN=YOUR_GATEWAY_TOKEN
// Trigger via Supabase pg_cron + pg_net or Vercel Cron every 15 minutes with header:
//   Authorization: Bearer <CRON_SECRET>

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

interface OpnameScheduleRow {
  id: string;
  title: string;
  frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly';
  day_of_week: number | null;
  day_of_month: number | null;
  execution_time: string;
  target_category: 'all' | 'raw_material' | 'packaging';
  is_active: boolean;
  last_completed_at: string | null;
}

interface StoreSettingsRow {
  shop_name: string | null;
  whatsapp_gateway_provider?: string | null;
  whatsapp_gateway_url?: string | null;
  whatsapp_auto_opname_reminder: boolean | null;
  whatsapp_owner_phone: string | null;
  whatsapp_manager_phone: string | null;
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function normalizeIndonesianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return `62${digits}`;
}

function getJakartaParts(now: Date): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  hour: number;
  minute: number;
  dateKey: string;
} {
  // WIB = UTC+7 (no DST)
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const dayOfWeek = wib.getUTCDay();
  const hour = wib.getUTCHours();
  const minute = wib.getUTCMinutes();
  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, dayOfWeek, hour, minute, dateKey };
}

function isScheduleDueNow(schedule: OpnameScheduleRow, now: Date): boolean {
  if (!schedule.is_active) return false;

  const jakarta = getJakartaParts(now);

  // Skip if already completed today (WIB)
  if (schedule.last_completed_at) {
    const completedParts = getJakartaParts(new Date(schedule.last_completed_at));
    if (completedParts.dateKey === jakarta.dateKey) {
      return false;
    }
  }

  // Day match
  if (schedule.frequency === 'weekly' || schedule.frequency === 'biweekly') {
    if (schedule.day_of_week !== null && schedule.day_of_week !== jakarta.dayOfWeek) {
      return false;
    }
  } else if (schedule.frequency === 'monthly') {
    if (schedule.day_of_month !== null && schedule.day_of_month !== jakarta.day) {
      return false;
    }
  }

  const [execH, execM] = (schedule.execution_time || '09:00').split(':').map((n) => Number(n) || 0);
  const currentTotalMin = jakarta.hour * 60 + jakarta.minute;
  const targetTotalMin = execH * 60 + execM;

  // Due if within 15 minutes before or up to 60 minutes after scheduled execution time
  return currentTotalMin >= targetTotalMin - 15 && currentTotalMin <= targetTotalMin + 60;
}

function getCategoryLabel(cat: string): string {
  if (cat === 'raw_material') return 'Bahan Baku';
  if (cat === 'packaging') return 'Kemasan';
  return 'Semua Bahan & Kemasan';
}

function getFrequencyLabel(freq: string): string {
  switch (freq) {
    case 'daily':
      return 'Harian';
    case 'weekly':
      return 'Mingguan';
    case 'biweekly':
      return '2 Mingguan';
    case 'monthly':
      return 'Bulanan';
    default:
      return 'Terjadwal';
  }
}

function evaluateGatewayBody(httpOk: boolean, body: unknown): { ok: boolean; reason?: string } {
  if (!httpOk) return { ok: false, reason: 'HTTP error dari WhatsApp Gateway.' };
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (
      obj.status === false ||
      obj.status === 'false' ||
      obj.status === 0 ||
      obj.status === 'error' ||
      obj.success === false
    ) {
      const reason =
        (typeof obj.reason === 'string' && obj.reason) ||
        (typeof obj.message === 'string' && obj.message) ||
        'Gateway menolak pesan (status=false).';
      return { ok: false, reason };
    }
  }
  return { ok: true };
}

async function sendToGateway(params: {
  provider: string;
  gatewayUrl: string;
  apiToken: string;
  targetPhone: string;
  message: string;
}): Promise<{ ok: boolean; reason?: string }> {
  const { provider, gatewayUrl, apiToken, targetPhone, message } = params;
  if (provider === 'wablas') {
    const res = await fetch(gatewayUrl, {
      method: 'POST',
      headers: { Authorization: apiToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: targetPhone, message }),
    });
    const body = await res.json().catch(() => ({}));
    return evaluateGatewayBody(res.ok, body);
  }

  const form = new URLSearchParams();
  form.append('target', targetPhone);
  form.append('message', message);
  form.append('countryCode', '62');
  const res = await fetch(gatewayUrl, {
    method: 'POST',
    headers: { Authorization: apiToken, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const body = await res.json().catch(() => ({}));
  return evaluateGatewayBody(res.ok, body);
}

serve(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const cronSecret = Deno.env.get('CRON_SECRET') || '';
  const authHeader = req.headers.get('authorization') || '';
  const providedToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  if (!cronSecret || !providedToken || !constantTimeEqual(providedToken, cronSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized cron trigger.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const defaultGatewayUrl = Deno.env.get('WHATSAPP_GATEWAY_URL') || 'https://api.fonnte.com/send';
  const apiToken = Deno.env.get('WHATSAPP_API_TOKEN') || '';
  const defaultProvider = (Deno.env.get('WHATSAPP_GATEWAY_PROVIDER') || 'fonnte').toLowerCase();

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum tersedia.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const restHeaders = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
  };

  const resolveSafeGatewayUrl = (candidate: string | null | undefined): string => {
    if (!candidate) return defaultGatewayUrl;
    try {
      const parsed = new URL(candidate.trim());
      const host = parsed.hostname.toLowerCase();
      const isAllowedHost =
        host === 'api.fonnte.com' ||
        host.endsWith('.wablas.com') ||
        host === 'wablas.com';
      if (parsed.protocol === 'https:' && isAllowedHost) {
        return parsed.toString();
      }
    } catch {
      // Fall back to server-configured WHATSAPP_GATEWAY_URL
    }
    return defaultGatewayUrl;
  };

  try {
    const selectCols =
      'shop_name,whatsapp_gateway_provider,whatsapp_gateway_url,whatsapp_auto_opname_reminder,whatsapp_owner_phone,whatsapp_manager_phone';
    let settingsRes = await fetch(
      `${supabaseUrl}/rest/v1/store_settings?id=eq.default&select=${selectCols}`,
      { headers: restHeaders }
    );
    let settingsList = settingsRes.ok
      ? ((await settingsRes.json().catch(() => [])) as StoreSettingsRow[])
      : [];
    if (!Array.isArray(settingsList) || settingsList.length === 0) {
      settingsRes = await fetch(
        `${supabaseUrl}/rest/v1/store_settings?select=${selectCols}&limit=1`,
        { headers: restHeaders }
      );
      settingsList = settingsRes.ok
        ? ((await settingsRes.json().catch(() => [])) as StoreSettingsRow[])
        : [];
    }
    const settings = settingsList[0];

    if (!settings || settings.whatsapp_auto_opname_reminder === false) {
      return new Response(
        JSON.stringify({ ok: true, skipped: true, reason: 'Auto opname reminder nonaktif.' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const provider = (settings.whatsapp_gateway_provider || defaultProvider).toLowerCase();
    const gatewayUrl = resolveSafeGatewayUrl(settings.whatsapp_gateway_url);

    const targets = Array.from(
      new Set(
        [settings.whatsapp_owner_phone, settings.whatsapp_manager_phone]
          .map((p) => normalizeIndonesianPhone(p || ''))
          .filter((p) => p.length >= 10)
      )
    );

    if (targets.length === 0 || !apiToken) {
      return new Response(
        JSON.stringify({
          ok: false,
          skipped: true,
          reason: 'Nomor tujuan atau WHATSAPP_API_TOKEN belum dikonfigurasi.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const schedRes = await fetch(
      `${supabaseUrl}/rest/v1/stock_opname_schedules?is_active=eq.true&select=id,title,frequency,day_of_week,day_of_month,execution_time,target_category,is_active,last_completed_at`,
      { headers: restHeaders }
    );
    const schedules = schedRes.ok
      ? ((await schedRes.json().catch(() => [])) as OpnameScheduleRow[])
      : [];
    const now = new Date();
    const dueSchedules = schedules.filter((s) => isScheduleDueNow(s, now));

    if (dueSchedules.length === 0) {
      return new Response(
        JSON.stringify({ ok: true, sent: 0, message: 'Tidak ada jadwal opname jatuh tempo saat ini.' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const jakarta = getJakartaParts(now);
    const shopName = settings.shop_name || 'BrewFlow POS';
    const dispatched: Array<{ scheduleId: string; title: string; ok: boolean; reason?: string }> = [];

    // Avoid duplicate reminders for the same schedule on the same WIB date
    const startOfWibDayIso = new Date(`${jakarta.dateKey}T00:00:00+07:00`).toISOString();
    const logsRes = await fetch(
      `${supabaseUrl}/rest/v1/whatsapp_logs?event_type=eq.opname_reminder&sent_at=gte.${encodeURIComponent(startOfWibDayIso)}&select=preview`,
      { headers: restHeaders }
    );
    const todayLogs = (await logsRes.json().catch(() => [])) as Array<{ preview?: string }>;

    for (const schedule of dueSchedules) {
      const marker = `[${schedule.id}]`;
      const alreadySent = todayLogs.some(
        (l) => typeof l.preview === 'string' && (l.preview.includes(marker) || l.preview.includes(schedule.title))
      );
      if (alreadySent) continue;

      const message = [
        `*[${shopName}] Pengingat Jadwal Stock Opname*`,
        ``,
        `Jadwal: *${schedule.title}*`,
        `Frekuensi: ${getFrequencyLabel(schedule.frequency)}`,
        `Jam Eksekusi: ${schedule.execution_time} WIB`,
        `Target Kategori: ${getCategoryLabel(schedule.target_category)}`,
        ``,
        `Mohon segera lakukan pengecekan stok fisik melalui menu *Stock Opname* di aplikasi BrewFlow POS.`,
      ].join('\n');

      const results = await Promise.all(
        targets.map((targetPhone) =>
          sendToGateway({ provider, gatewayUrl, apiToken, targetPhone, message })
        )
      );
      const allOk = results.every((r) => r.ok);
      const firstErr = results.find((r) => !r.ok)?.reason;

      await fetch(`${supabaseUrl}/rest/v1/whatsapp_logs`, {
        method: 'POST',
        headers: { ...restHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify({
          event_type: 'opname_reminder',
          targets,
          preview: `Pengingat Opname "${schedule.title}" (${schedule.execution_time} WIB) ${marker}`,
          mode: 'edge_function',
          status: allOk ? 'sent' : 'failed',
          error: allOk ? null : firstErr || 'Gagal mengirim via gateway.',
          sent_at: now.toISOString(),
        }),
      });

      dispatched.push({ scheduleId: schedule.id, title: schedule.title, ok: allOk, reason: firstErr });
    }

    return new Response(
      JSON.stringify({ ok: true, sent: dispatched.filter((d) => d.ok).length, dispatched }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected cron error.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});
