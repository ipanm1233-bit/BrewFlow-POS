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
  whatsapp_gateway_provider?: string | null;
  whatsapp_gateway_url?: string | null;
  whatsapp_owner_phone: string | null;
  whatsapp_auto_periodic_recap?: boolean | null;
  whatsapp_periodic_recap_hours?: number | null;
}

interface OrderRow {
  id: string;
  total_amount: number | null;
  payment_method: string | null;
  status: string | null;
  created_at: string;
}

interface OrderItemRow {
  order_id: string;
  menu_name: string | null;
  quantity: number | null;
  subtotal: number | null;
}

interface PurchaseRow {
  id: string;
  total_cost: number | null;
  payment_status: string | null;
  purchase_date: string;
}

interface PettyCashRow {
  id: string;
  entry_type: string | null;
  amount: number | null;
  transaction_date: string;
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

async function fetchStoreSettingsRow(
  supabaseUrl: string,
  restHeaders: Record<string, string>
): Promise<StoreSettingsRow | null> {
  const extendedSelect =
    'shop_name,whatsapp_gateway_provider,whatsapp_gateway_url,whatsapp_owner_phone,whatsapp_auto_periodic_recap,whatsapp_periodic_recap_hours';
  const legacySelect = 'shop_name,whatsapp_gateway_provider,whatsapp_gateway_url,whatsapp_owner_phone';

  const tryFetch = async (selectCols: string): Promise<StoreSettingsRow | null> => {
    let res = await fetch(`${supabaseUrl}/rest/v1/store_settings?id=eq.default&select=${selectCols}`, {
      headers: restHeaders,
    });
    if (!res.ok) return null;
    let rows = (await res.json().catch(() => [])) as StoreSettingsRow[];
    if (!Array.isArray(rows) || rows.length === 0) {
      res = await fetch(`${supabaseUrl}/rest/v1/store_settings?select=${selectCols}&limit=1`, {
        headers: restHeaders,
      });
      if (!res.ok) return null;
      rows = (await res.json().catch(() => [])) as StoreSettingsRow[];
    }
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  };

  return (await tryFetch(extendedSelect)) ?? (await tryFetch(legacySelect));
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
  const envIntervalHours = Math.max(1, Number(Deno.env.get('PERIODIC_RECAP_HOURS') || '5') || 5);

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
    const settings = await fetchStoreSettingsRow(supabaseUrl, restHeaders);

    if (settings?.whatsapp_auto_periodic_recap === false) {
      return new Response(
        JSON.stringify({
          ok: true,
          skipped: true,
          reason: 'Rekap otomatis berkala dinonaktifkan pada Pengaturan WhatsApp Toko.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const ownerPhone = normalizeIndonesianPhone(settings?.whatsapp_owner_phone || '');
    const provider = (settings?.whatsapp_gateway_provider || defaultProvider).toLowerCase();
    let gatewayUrl = defaultGatewayUrl;
    if (settings?.whatsapp_gateway_url) {
      try {
        const parsed = new URL(settings.whatsapp_gateway_url.trim());
        const host = parsed.hostname.toLowerCase();
        if (
          parsed.protocol === 'https:' &&
          (host === 'api.fonnte.com' || host === 'wablas.com' || host.endsWith('.wablas.com'))
        ) {
          gatewayUrl = parsed.toString();
        }
      } catch {
        // Fallback to server-configured WHATSAPP_GATEWAY_URL
      }
    }
    const intervalHours = Math.max(
      1,
      Math.round(Number(settings?.whatsapp_periodic_recap_hours) || envIntervalHours)
    );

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
    const recentLogs = recentLogsRes.ok
      ? ((await recentLogsRes.json().catch(() => [])) as Array<{ id: string }>)
      : [];
    if (Array.isArray(recentLogs) && recentLogs.length > 0) {
      return new Response(
        JSON.stringify({ ok: true, skipped: true, reason: `Rekap ${intervalHours} jam sudah terkirim baru-baru ini.` }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const [ordersRes, purchasesRes, pettyCashRes] = await Promise.all([
      fetch(
        `${supabaseUrl}/rest/v1/orders?created_at=gte.${encodeURIComponent(queryFrom.toISOString())}&select=id,total_amount,payment_method,status,created_at`,
        { headers: restHeaders }
      ),
      fetch(
        `${supabaseUrl}/rest/v1/purchases?purchase_date=gte.${encodeURIComponent(queryFrom.toISOString())}&select=id,total_cost,payment_status,purchase_date`,
        { headers: restHeaders }
      ),
      fetch(
        `${supabaseUrl}/rest/v1/petty_cash_transactions?entry_type=eq.expense&transaction_date=gte.${encodeURIComponent(queryFrom.toISOString())}&select=id,entry_type,amount,transaction_date`,
        { headers: restHeaders }
      ).catch(() => null),
    ]);

    const orders = ordersRes.ok ? ((await ordersRes.json().catch(() => [])) as OrderRow[]) : [];
    const purchases = purchasesRes.ok
      ? ((await purchasesRes.json().catch(() => [])) as PurchaseRow[])
      : [];
    const pettyCashRows =
      pettyCashRes && pettyCashRes.ok
        ? ((await pettyCashRes.json().catch(() => [])) as PettyCashRow[])
        : [];

    let windowOrderCount = 0;
    let windowCancelledCount = 0;
    let windowItemsSold = 0;
    let windowTotalSales = 0;
    let windowCashSales = 0;
    let windowQrisSales = 0;
    let windowDebitSales = 0;
    let todayOrderCount = 0;
    let todayTotalSales = 0;
    const windowCompletedOrderIds: string[] = [];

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
        windowCompletedOrderIds.push(o.id);
        if (o.payment_method === 'cash') windowCashSales += total;
        else if (o.payment_method === 'qris') windowQrisSales += total;
        else if (o.payment_method === 'debit') windowDebitSales += total;
      }
    }

    // Fetch order_items for completed window orders to compute items sold & top 3 menus
    const menuMap = new Map<string, { name: string; quantity: number; revenue: number }>();
    if (windowCompletedOrderIds.length > 0) {
      const inList = windowCompletedOrderIds.slice(0, 150).join(',');
      const itemsRes = await fetch(
        `${supabaseUrl}/rest/v1/order_items?order_id=in.(${encodeURIComponent(inList)})&select=order_id,menu_name,quantity,subtotal`,
        { headers: restHeaders }
      ).catch(() => null);
      if (itemsRes && itemsRes.ok) {
        const orderItems = (await itemsRes.json().catch(() => [])) as OrderItemRow[];
        for (const item of orderItems) {
          const qty = Number(item.quantity ?? 0);
          const sub = Number(item.subtotal ?? 0);
          const name = String(item.menu_name || 'Menu');
          windowItemsSold += qty;
          const prev = menuMap.get(name);
          if (prev) {
            prev.quantity += qty;
            prev.revenue += sub;
          } else {
            menuMap.set(name, { name, quantity: qty, revenue: sub });
          }
        }
      }
    }
    const topMenus = Array.from(menuMap.values())
      .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
      .slice(0, 3);

    let windowPurchaseCount = 0;
    let windowPurchaseTotal = 0;
    let windowUnpaidPurchaseTotal = 0;
    let todayPurchaseTotal = 0;

    for (const p of purchases) {
      const ms = Date.parse(p.purchase_date);
      if (Number.isNaN(ms)) continue;
      const inWindow = ms >= windowStart.getTime() && ms <= now.getTime();
      const isToday = ms >= startOfTodayWib.getTime();
      const cost = Number(p.total_cost ?? 0);

      if (isToday) todayPurchaseTotal += cost;
      if (inWindow) {
        windowPurchaseCount += 1;
        windowPurchaseTotal += cost;
        if (p.payment_status === 'unpaid') windowUnpaidPurchaseTotal += cost;
      }
    }

    let windowPettyCashCount = 0;
    let windowPettyCashTotal = 0;
    let todayPettyCashTotal = 0;

    for (const tx of pettyCashRows) {
      if (tx.entry_type !== 'expense') continue;
      const ms = Date.parse(tx.transaction_date);
      if (Number.isNaN(ms)) continue;
      const inWindow = ms >= windowStart.getTime() && ms <= now.getTime();
      const isToday = ms >= startOfTodayWib.getTime();
      const amount = Number(tx.amount ?? 0);

      if (isToday) todayPettyCashTotal += amount;
      if (inWindow) {
        windowPettyCashCount += 1;
        windowPettyCashTotal += amount;
      }
    }

    const shopName = settings?.shop_name || 'BrewFlow POS';
    const windowLabel = `${wibStart.timeHm} – ${wibEnd.timeHm} WIB`;
    const windowTotalExpenses = windowPurchaseTotal + windowPettyCashTotal;
    const windowNet = windowTotalSales - windowTotalExpenses;
    const todayTotalExpenses = todayPurchaseTotal + todayPettyCashTotal;
    const todayNet = todayTotalSales - todayTotalExpenses;

    const topMenuLines =
      topMenus.length > 0
        ? topMenus.map(
            (m, idx) => `${idx + 1}. ${m.name} (${m.quantity}x · ${formatIdr(m.revenue)})`
          )
        : ['- Belum ada pesanan pada rentang waktu ini.'];

    const message = [
      `*[${shopName}] Rekap Pesanan & Pengeluaran (${intervalHours} Jam Terakhir)*`,
      `Rentang: ${windowLabel}`,
      `--------------------------------`,
      `*1. PESANAN (${intervalHours} JAM TERAKHIR)*`,
      `• Order Selesai: *${windowOrderCount} transaksi*${windowItemsSold > 0 ? ` (${windowItemsSold} item)` : ''}`,
      windowCancelledCount > 0 ? `• Order Dibatalkan: ${windowCancelledCount} transaksi` : null,
      `• Omzet Penjualan: *${formatIdr(windowTotalSales)}*`,
      `  - Tunai: ${formatIdr(windowCashSales)}`,
      `  - QRIS: ${formatIdr(windowQrisSales)}`,
      `  - Debit: ${formatIdr(windowDebitSales)}`,
      ``,
      `*Menu Terlaris (${intervalHours} Jam):*`,
      ...topMenuLines,
      `--------------------------------`,
      `*2. PENGELUARAN (${intervalHours} JAM TERAKHIR)*`,
      `• Pembelian & Operasional: *${formatIdr(windowPurchaseTotal)}* (${windowPurchaseCount} nota)`,
      windowUnpaidPurchaseTotal > 0
        ? `  - Belum Dibayar/Tempo: ${formatIdr(windowUnpaidPurchaseTotal)}`
        : null,
      `• Petty Cash Kasir: *${formatIdr(windowPettyCashTotal)}* (${windowPettyCashCount} trx)`,
      `• Total Pengeluaran: *${formatIdr(windowTotalExpenses)}*`,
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
        preview: `Rekap ${intervalHours} Jam (${windowLabel}): ${windowOrderCount} pesanan (${formatIdr(windowTotalSales)}) · Pengeluaran ${formatIdr(windowTotalExpenses)}`,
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
        intervalHours,
        windowLabel,
        windowOrderCount,
        windowItemsSold,
        windowTotalSales,
        windowPurchaseTotal,
        windowPettyCashTotal,
        windowTotalExpenses,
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
