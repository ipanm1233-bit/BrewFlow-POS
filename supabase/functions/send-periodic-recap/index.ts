// Supabase Edge Function: supabase/functions/send-periodic-recap/index.ts
// 24/7 Cron-triggered 5-Hour Order & Expense WhatsApp Recap to Owner (runs even when no browser is open).
// Deploy: supabase functions deploy send-periodic-recap --no-verify-jwt
// Secrets required:
//   supabase secrets set CRON_SECRET=RANDOM_LONG_SECRET
//   supabase secrets set WHATSAPP_GATEWAY_PROVIDER=fonnte
//   supabase secrets set WHATSAPP_GATEWAY_URL=https://api.fonnte.com/send
//   supabase secrets set WHATSAPP_API_TOKEN=YOUR_GATEWAY_TOKEN
// Schedule via Supabase pg_cron + pg_net or Vercel Cron every 5 hours (e.g. "0 */5 * * *") with header:
//   Authorization: Bearer <CRON_SECRET>

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

interface StoreSettingsRow {
  shop_name: string | null;
  whatsapp_owner_phone: string | null;
}

interface OrderRow {
  id: string;
  total_amount: number | null;
  payment_method: string | null;
  status: string | null;
  created_at: string;
}

interface PurchaseRow {
  id: string;
  total_cost: number | null;
  payment_status: string | null;
  purchase_date: string;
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

function formatIdr(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
}

function getJakartaParts(date: Date): {
  dateKey: string;
  timeHm: string;
} {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');
  return { dateKey: `${y}-${m}-${d}`, timeHm: `${hh}:${mm}` };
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
  const gatewayUrl = Deno.env.get('WHATSAPP_GATEWAY_URL') || 'https://api.fonnte.com/send';
  const apiToken = Deno.env.get('WHATSAPP_API_TOKEN') || '';
  const provider = (Deno.env.get('WHATSAPP_GATEWAY_PROVIDER') || 'fonnte').toLowerCase();
  const intervalHours = Math.max(1, Number(Deno.env.get('PERIODIC_RECAP_HOURS') || '5') || 5);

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

  try {
    let settingsRes = await fetch(
      `${supabaseUrl}/rest/v1/store_settings?id=eq.default&select=shop_name,whatsapp_owner_phone`,
      { headers: restHeaders }
    );
    let settingsList = (await settingsRes.json().catch(() => [])) as StoreSettingsRow[];
    if (!Array.isArray(settingsList) || settingsList.length === 0) {
      settingsRes = await fetch(
        `${supabaseUrl}/rest/v1/store_settings?select=shop_name,whatsapp_owner_phone&limit=1`,
        { headers: restHeaders }
      );
      settingsList = (await settingsRes.json().catch(() => [])) as StoreSettingsRow[];
    }
    const settings = settingsList[0];
    const ownerPhone = normalizeIndonesianPhone(settings?.whatsapp_owner_phone || '');

    if (!ownerPhone || ownerPhone.length < 10 || !apiToken) {
      return new Response(
        JSON.stringify({
          ok: false,
          skipped: true,
          reason: 'Nomor WhatsApp Owner atau WHATSAPP_API_TOKEN belum dikonfigurasi.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const now = new Date();
    const windowMs = intervalHours * 60 * 60 * 1000;
    const windowStart = new Date(now.getTime() - windowMs);
    const wibStart = getJakartaParts(windowStart);
    const wibEnd = getJakartaParts(now);
    const startOfTodayWib = new Date(`${wibEnd.dateKey}T00:00:00+07:00`);
    const queryFrom = startOfTodayWib.getTime() < windowStart.getTime() ? startOfTodayWib : windowStart;

    // Deduplicate: skip if a periodic_recap was already sent within (intervalHours - 5 min)
    const dedupSince = new Date(now.getTime() - (windowMs - 5 * 60 * 1000)).toISOString();
    const recentLogsRes = await fetch(
      `${supabaseUrl}/rest/v1/whatsapp_logs?event_type=eq.periodic_recap&status=eq.sent&sent_at=gte.${encodeURIComponent(dedupSince)}&select=id&limit=1`,
      { headers: restHeaders }
    );
    const recentLogs = (await recentLogsRes.json().catch(() => [])) as Array<{ id: string }>;
    if (recentLogs.length > 0) {
      return new Response(
        JSON.stringify({ ok: true, skipped: true, reason: `Rekap ${intervalHours} jam sudah terkirim baru-baru ini.` }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const [ordersRes, purchasesRes] = await Promise.all([
      fetch(
        `${supabaseUrl}/rest/v1/orders?created_at=gte.${encodeURIComponent(queryFrom.toISOString())}&select=id,total_amount,payment_method,status,created_at`,
        { headers: restHeaders }
      ),
      fetch(
        `${supabaseUrl}/rest/v1/purchases?purchase_date=gte.${encodeURIComponent(queryFrom.toISOString())}&select=id,total_cost,payment_status,purchase_date`,
        { headers: restHeaders }
      ),
    ]);

    const orders = (await ordersRes.json().catch(() => [])) as OrderRow[];
    const purchases = (await purchasesRes.json().catch(() => [])) as PurchaseRow[];

    let windowOrderCount = 0;
    let windowCancelledCount = 0;
    let windowTotalSales = 0;
    let windowCashSales = 0;
    let windowQrisSales = 0;
    let windowDebitSales = 0;
    let todayOrderCount = 0;
    let todayTotalSales = 0;

    for (const o of orders) {
      const ms = Date.parse(o.created_at);
      if (Number.isNaN(ms)) continue;
      const inWindow = ms >= windowStart.getTime() && ms <= now.getTime();
      const isToday = ms >= startOfTodayWib.getTime();
      const total = Number(o.total_amount ?? 0);

      if (o.status === 'cancelled') {
        if (inWindow) windowCancelledCount += 1;
        continue;
      }
      if (o.status !== 'completed') continue;

      if (isToday) {
        todayOrderCount += 1;
        todayTotalSales += total;
      }
      if (inWindow) {
        windowOrderCount += 1;
        windowTotalSales += total;
        if (o.payment_method === 'cash') windowCashSales += total;
        else if (o.payment_method === 'qris') windowQrisSales += total;
        else if (o.payment_method === 'debit') windowDebitSales += total;
      }
    }

    let windowPurchaseCount = 0;
    let windowPurchaseTotal = 0;
    let windowUnpaidPurchaseTotal = 0;
    let todayTotalExpenses = 0;

    for (const p of purchases) {
      const ms = Date.parse(p.purchase_date);
      if (Number.isNaN(ms)) continue;
      const inWindow = ms >= windowStart.getTime() && ms <= now.getTime();
      const isToday = ms >= startOfTodayWib.getTime();
      const cost = Number(p.total_cost ?? 0);

      if (isToday) todayTotalExpenses += cost;
      if (inWindow) {
        windowPurchaseCount += 1;
        windowPurchaseTotal += cost;
        if (p.payment_status === 'unpaid') windowUnpaidPurchaseTotal += cost;
      }
    }

    const shopName = settings?.shop_name || 'BrewFlow POS';
    const windowLabel = `${wibStart.timeHm} – ${wibEnd.timeHm} WIB`;
    const windowNet = windowTotalSales - windowPurchaseTotal;
    const todayNet = todayTotalSales - todayTotalExpenses;

    const message = [
      `*[${shopName}] Rekap Pesanan & Pengeluaran (${intervalHours} Jam Terakhir)*`,
      `Rentang: ${windowLabel}`,
      `--------------------------------`,
      `*1. PESANAN (${intervalHours} JAM TERAKHIR)*`,
      `• Order Selesai: *${windowOrderCount} transaksi*`,
      windowCancelledCount > 0 ? `• Order Dibatalkan: ${windowCancelledCount} transaksi` : null,
      `• Omzet Penjualan: *${formatIdr(windowTotalSales)}*`,
      `  - Tunai: ${formatIdr(windowCashSales)}`,
      `  - QRIS: ${formatIdr(windowQrisSales)}`,
      `  - Debit: ${formatIdr(windowDebitSales)}`,
      `--------------------------------`,
      `*2. PENGELUARAN (${intervalHours} JAM TERAKHIR)*`,
      `• Pembelian & Operasional: *${formatIdr(windowPurchaseTotal)}* (${windowPurchaseCount} nota)`,
      windowUnpaidPurchaseTotal > 0
        ? `  - Belum Dibayar/Tempo: ${formatIdr(windowUnpaidPurchaseTotal)}`
        : null,
      `• Arus Kas Bersih (${intervalHours} Jam): *${formatIdr(windowNet)}*`,
      `--------------------------------`,
      `*3. AKUMULASI HARI INI (${wibEnd.dateKey})*`,
      `• Total Pesanan: *${todayOrderCount} order* · *${formatIdr(todayTotalSales)}*`,
      `• Total Pengeluaran: ${formatIdr(todayTotalExpenses)}`,
      `• Arus Kas Bersih Hari Ini: *${formatIdr(todayNet)}*`,
    ]
      .filter((line) => line !== null)
      .join('\n');

    const res = await sendToGateway({
      provider,
      gatewayUrl,
      apiToken,
      targetPhone: ownerPhone,
      message,
    });

    await fetch(`${supabaseUrl}/rest/v1/whatsapp_logs`, {
      method: 'POST',
      headers: { ...restHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        event_type: 'periodic_recap',
        targets: [ownerPhone],
        preview: `Rekap ${intervalHours} Jam (${windowLabel}): ${windowOrderCount} pesanan (${formatIdr(windowTotalSales)}) · Pengeluaran ${formatIdr(windowPurchaseTotal)}`,
        mode: 'edge_function',
        status: res.ok ? 'sent' : 'failed',
        error: res.ok ? null : res.reason || 'Gagal mengirim via gateway.',
        sent_at: now.toISOString(),
      }),
    });

    return new Response(
      JSON.stringify({
        ok: res.ok,
        error: res.ok ? undefined : res.reason,
        windowLabel,
        windowOrderCount,
        windowTotalSales,
        windowPurchaseTotal,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected periodic recap error.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});
