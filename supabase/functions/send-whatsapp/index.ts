// Supabase Edge Function: supabase/functions/send-whatsapp/index.ts
// Deploy: supabase functions deploy send-whatsapp
// Secrets required:
//   supabase secrets set WHATSAPP_GATEWAY_URL=https://api.fonnte.com/send
//   supabase secrets set WHATSAPP_API_TOKEN=YOUR_GATEWAY_TOKEN
//   supabase secrets set WHATSAPP_GATEWAY_PROVIDER=fonnte   # 'fonnte' | 'wablas'

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

function buildCorsHeaders(req: Request): Record<string, string> {
  const requestOrigin = req.headers.get('origin') || '';
  const configuredOrigins = (
    Deno.env.get('ALLOWED_ORIGINS') ||
    Deno.env.get('SITE_URL') ||
    'https://brewflow-pos.vercel.app'
  )
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const isLocalDev =
    requestOrigin === 'http://localhost:3000' || requestOrigin === 'http://127.0.0.1:3000';
  const isVercelPreview = /^https:\/\/brewflow-pos(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(
    requestOrigin.replace(/\/+$/, '')
  );
  const isAllowed =
    Boolean(requestOrigin) &&
    (isLocalDev || isVercelPreview || configuredOrigins.includes(requestOrigin.replace(/\/+$/, '')));

  return {
    'Access-Control-Allow-Origin': isAllowed ? requestOrigin : configuredOrigins[0] || 'https://brewflow-pos.vercel.app',
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
  };
}

async function verifyCallerRole(req: Request): Promise<{ ok: boolean; role: string | null }> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, role: null };
  }

  const authHeader = req.headers.get('authorization') || '';
  const clientInfo = req.headers.get('x-client-info') || '';
  const hasAppSession = /bf-sess=[a-f0-9]{64}/i.test(clientInfo);
  const hasBearer = authHeader.toLowerCase().startsWith('bearer ') && authHeader.length > 20;

  if (!hasAppSession && !hasBearer) {
    return { ok: false, role: null };
  }

  try {
    const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/get_current_employee_role`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: hasBearer ? authHeader : `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json',
        ...(clientInfo ? { 'x-client-info': clientInfo } : {}),
      },
      body: '{}',
    });

    if (rpcRes.ok) {
      const roleVal = await rpcRes.json().catch(() => null);
      if (typeof roleVal === 'string' && ['owner', 'manager', 'cashier'].includes(roleVal)) {
        return { ok: true, role: roleVal };
      }
    }

    // Fallback to is_active_employee() if schema is mid-upgrade
    const empRes = await fetch(`${supabaseUrl}/rest/v1/rpc/is_active_employee`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: hasBearer ? authHeader : `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json',
        ...(clientInfo ? { 'x-client-info': clientInfo } : {}),
      },
      body: '{}',
    });
    if (empRes.ok && (await empRes.json().catch(() => false)) === true) {
      return { ok: true, role: 'cashier' };
    }
    return { ok: false, role: null };
  } catch {
    return { ok: false, role: null };
  }
}

type NotificationEventType =
  | 'opname_reminder'
  | 'low_stock_alert'
  | 'pos_receipt'
  | 'opname_report'
  | 'shift_started'
  | 'shift_ended'
  | 'restock_request'
  | 'periodic_recap'
  | 'test_message';

interface WhatsAppRequestPayload {
  eventType: NotificationEventType;
  targets: string[]; // One or more recipient phone numbers (e.g. ["0812xxxx"])
  shopName?: string;
  customMessage?: string;
  data?: {
    // opname_reminder
    scheduleTitle?: string;
    executionTime?: string;
    frequencyLabel?: string;
    targetCategoryLabel?: string;
    // low_stock_alert
    lowStockItems?: Array<{
      name: string;
      current_stock: number;
      min_stock_threshold: number;
      unit: string;
    }>;
    // pos_receipt
    orderNumber?: string;
    customerName?: string;
    items?: Array<{ name: string; quantity: number; subtotal: number }>;
    subtotal?: number;
    discountAmount?: number;
    taxAmount?: number;
    totalAmount?: number;
    paymentMethod?: string;
    pointsEarned?: number;
    totalPoints?: number;
    memberTier?: string;
    // opname_report
    performedBy?: string;
    totalItemsChecked?: number;
    discrepancyCount?: number;
    notes?: string;
    discrepancies?: Array<{
      name: string;
      systemStock: number;
      actualStock: number;
      variance: number;
      unit: string;
      reason?: string;
    }>;
    // shift_started & shift_ended
    shiftNumber?: string;
    cashierName?: string;
    shiftLabel?: string;
    startedAt?: string;
    endedAt?: string;
    openingCash?: number;
    shiftOrderCount?: number;
    shiftItemsSold?: number;
    shiftTotalSales?: number;
    shiftCashSales?: number;
    shiftQrisSales?: number;
    shiftDebitSales?: number;
    expectedCashTotal?: number;
    countedCashTotal?: number | null;
    cashDiscrepancy?: number;
    reconciliationLabel?: string;
    dailyOrderCount?: number;
    dailyTotalSales?: number;
    dailyTotalExpenses?: number;
    dailyNetCashFlow?: number;
    // restock_request
    itemName?: string;
    unit?: string;
    currentStock?: number;
    requestedQuantity?: number;
    urgency?: 'normal' | 'urgent';
    requestedByName?: string;
    requestedAt?: string;
    // periodic_recap
    intervalHours?: number;
    windowLabel?: string;
    windowOrderCount?: number;
    windowCancelledCount?: number;
    windowItemsSold?: number;
    windowTotalSales?: number;
    windowCashSales?: number;
    windowQrisSales?: number;
    windowDebitSales?: number;
    windowPurchaseCount?: number;
    windowPurchaseTotal?: number;
    windowUnpaidPurchaseTotal?: number;
    windowPettyCashCount?: number;
    windowPettyCashTotal?: number;
    windowTotalExpenses?: number;
    windowNonSalesIncome?: number;
    windowNetCashFlow?: number;
    topMenus?: Array<{ name: string; quantity: number; revenue: number }>;
    todayDateKey?: string;
    todayOrderCount?: number;
    todayTotalSales?: number;
    todayTotalExpenses?: number;
    todayNetCashFlow?: number;
  };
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

function buildMessage(payload: WhatsAppRequestPayload): string {
  if (payload.customMessage?.trim()) {
    return payload.customMessage.trim();
  }

  const shop = payload.shopName || 'BrewFlow POS';
  const d = payload.data ?? {};

  switch (payload.eventType) {
    case 'opname_reminder': {
      return [
        `*[${shop}] Pengingat Jadwal Stock Opname*`,
        ``,
        `Jadwal: *${d.scheduleTitle || 'Stock Opname Rutin'}*`,
        `Frekuensi: ${d.frequencyLabel || 'Terjadwal'}`,
        `Jam Eksekusi: ${d.executionTime || '-'} WIB`,
        `Target Kategori: ${d.targetCategoryLabel || 'Semua'}`,
        ``,
        `Mohon segera lakukan pengecekan stok fisik melalui menu *Stock Opname* di aplikasi BrewFlow POS.`,
      ].join('\n');
    }

    case 'low_stock_alert': {
      const rows = (d.lowStockItems ?? [])
        .map(
          (item, i) =>
            `${i + 1}. ${item.name}: sisa *${item.current_stock} ${item.unit}* (min. ${item.min_stock_threshold} ${item.unit})`
        )
        .join('\n');
      return [
        `*[${shop}] Peringatan Stok Menipis*`,
        ``,
        `Bahan baku / kemasan berikut berada di bawah batas minimum:`,
        rows || '- Tidak ada rincian item.',
        ``,
        `Segera jadwalkan pembelian ke supplier melalui menu *Pembelian (Purchasing)*.`,
      ].join('\n');
    }

    case 'pos_receipt': {
      const itemLines = (d.items ?? [])
        .map((item) => `• ${item.name} (${item.quantity}x) — ${formatIdr(item.subtotal)}`)
        .join('\n');
      const lines = [
        `*${shop} — Struk Digital*`,
        `No. Order: ${d.orderNumber || '-'}`,
        d.customerName ? `Pelanggan: ${d.customerName}` : null,
        `--------------------------------`,
        itemLines,
        `--------------------------------`,
        `Subtotal: ${formatIdr(d.subtotal ?? 0)}`,
        d.discountAmount && d.discountAmount > 0
          ? `Diskon Member: -${formatIdr(d.discountAmount)}`
          : null,
        `Pajak: ${formatIdr(d.taxAmount ?? 0)}`,
        `*Total Bayar: ${formatIdr(d.totalAmount ?? 0)}*`,
        `Metode: ${d.paymentMethod || 'Tunai'}`,
      ].filter(Boolean);

      if (d.pointsEarned && d.pointsEarned > 0) {
        lines.push(
          ``,
          `Selamat! Anda mendapatkan *+${d.pointsEarned} poin* member.`,
          d.totalPoints !== undefined
            ? `Total Poin Anda: *${d.totalPoints} pts* (${d.memberTier || 'Member'})`
            : ''
        );
      }
      lines.push(``, `Terima kasih telah berkunjung ke ${shop}!`);
      return lines.filter((l) => l !== '').join('\n');
    }

    case 'opname_report': {
      const diffLines =
        (d.discrepancies ?? []).length > 0
          ? (d.discrepancies ?? [])
              .map(
                (item, i) =>
                  `${i + 1}. ${item.name}: Sistem ${item.systemStock} -> Fisik ${item.actualStock} ${item.unit} (*Selisih ${item.variance > 0 ? `+${item.variance}` : item.variance} ${item.unit}*${item.reason ? ` · ${item.reason}` : ''})`
              )
              .join('\n')
          : 'Tidak ditemukan selisih stok (100% sesuai sistem).';

      return [
        `*[${shop}] Laporan Hasil Stock Opname*`,
        ``,
        `Jadwal: *${d.scheduleTitle || 'Stock Opname'}*`,
        `Petugas: ${d.performedBy || '-'}`,
        `Diperiksa: ${d.totalItemsChecked ?? 0} item (${d.discrepancyCount ?? 0} item berselisih)`,
        ``,
        `*Ringkasan Selisih:*`,
        diffLines,
        d.notes ? `\nCatatan: ${d.notes}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }

    case 'shift_started': {
      return [
        `*[${shop}] Kasir Mulai Shift*`,
        ``,
        `No. Shift: *${d.shiftNumber || '-'}*`,
        `Kasir: *${d.cashierName || 'Kasir'}* (${d.shiftLabel || 'Shift'})`,
        `Waktu Mulai: ${d.startedAt || '-'}`,
        `Modal Awal Laci: *${formatIdr(d.openingCash ?? 0)}*`,
        d.notes ? `Catatan: ${d.notes}` : null,
        ``,
        `Penjualan kasir sudah resmi dibuka.`,
      ]
        .filter((line) => line !== null)
        .join('\n');
    }

    case 'shift_ended': {
      const cashCountLines =
        d.countedCashTotal !== null && d.countedCashTotal !== undefined
          ? [
              `Kas Tunai Seharusnya: ${formatIdr(d.expectedCashTotal ?? 0)}`,
              `Kas Tunai Dihitung Fisik: *${formatIdr(d.countedCashTotal)}*`,
              `Status Rekonsiliasi: *${d.reconciliationLabel || '-'}*`,
            ]
          : [`Status Rekonsiliasi: ${d.reconciliationLabel || 'Tidak ada transaksi tunai'}`];

      return [
        `*[${shop}] Laporan Tutup Shift Kasir*`,
        ``,
        `No. Shift: *${d.shiftNumber || '-'}*`,
        `Kasir: *${d.cashierName || 'Kasir'}* (${d.shiftLabel || 'Shift'})`,
        `Mulai: ${d.startedAt || '-'}`,
        `Selesai: ${d.endedAt || '-'}`,
        `--------------------------------`,
        `*Ringkasan Penjualan Shift:*`,
        `• Transaksi: *${d.shiftOrderCount ?? 0} order* (${d.shiftItemsSold ?? 0} item)`,
        `• Total Penjualan: *${formatIdr(d.shiftTotalSales ?? 0)}*`,
        `  - Tunai: ${formatIdr(d.shiftCashSales ?? 0)}`,
        `  - QRIS: ${formatIdr(d.shiftQrisSales ?? 0)}`,
        `  - Debit: ${formatIdr(d.shiftDebitSales ?? 0)}`,
        `--------------------------------`,
        `*Pengecekan Kas Tunai:*`,
        `Modal Awal: ${formatIdr(d.openingCash ?? 0)}`,
        ...cashCountLines,
        `--------------------------------`,
        `*Ringkasan Harian Store:*`,
        `• Total Omzet Hari Ini: *${formatIdr(d.dailyTotalSales ?? 0)}* (${d.dailyOrderCount ?? 0} trx)`,
        `• Total Pengeluaran Hari Ini: ${formatIdr(d.dailyTotalExpenses ?? 0)}`,
        `• Arus Kas Bersih Harian: *${formatIdr(d.dailyNetCashFlow ?? 0)}*`,
        d.notes ? `\nCatatan Shift: ${d.notes}` : null,
      ]
        .filter((line) => line !== null)
        .join('\n');
    }

    case 'restock_request': {
      const urgencyBadge = d.urgency === 'urgent' ? '🚨 MENDESAK' : 'Normal';
      return [
        `*[${shop}] Pengajuan Restock Bahan Baku*`,
        ``,
        `Prioritas: *${urgencyBadge}*`,
        `Diajukan Oleh: *${d.requestedByName || 'Kasir'}*`,
        `Waktu: ${d.requestedAt || '-'}`,
        `--------------------------------`,
        `Item: *${d.itemName || '-'}*`,
        `Sisa Stok Saat Ini: ${d.currentStock ?? 0} ${d.unit || ''}`,
        `Jumlah Diajukan: *${d.requestedQuantity ?? 0} ${d.unit || ''}*`,
        d.notes ? `Catatan: ${d.notes}` : null,
        `--------------------------------`,
        `Mohon ditinjau melalui menu *Keuangan / Pembelian* di BrewFlow POS.`,
      ]
        .filter((line) => line !== null)
        .join('\n');
    }

    case 'periodic_recap': {
      const hours = d.intervalHours ?? 5;
      const topMenuLines =
        (d.topMenus ?? []).length > 0
          ? (d.topMenus ?? []).map(
              (m, idx) => `${idx + 1}. ${m.name} (${m.quantity}x · ${formatIdr(m.revenue)})`
            )
          : ['- Belum ada pesanan pada rentang waktu ini.'];

      return [
        `*[${shop}] Rekap Pesanan & Pengeluaran (${hours} Jam Terakhir)*`,
        `Rentang: ${d.windowLabel || `${hours} jam terakhir`}`,
        `--------------------------------`,
        `*1. PESANAN (${hours} JAM TERAKHIR)*`,
        `• Order Selesai: *${d.windowOrderCount ?? 0} transaksi* (${d.windowItemsSold ?? 0} item)`,
        d.windowCancelledCount && d.windowCancelledCount > 0
          ? `• Order Dibatalkan: ${d.windowCancelledCount} transaksi`
          : null,
        `• Omzet Penjualan: *${formatIdr(d.windowTotalSales ?? 0)}*`,
        `  - Tunai: ${formatIdr(d.windowCashSales ?? 0)}`,
        `  - QRIS: ${formatIdr(d.windowQrisSales ?? 0)}`,
        `  - Debit: ${formatIdr(d.windowDebitSales ?? 0)}`,
        d.windowNonSalesIncome && d.windowNonSalesIncome > 0
          ? `• Pemasukan Non-Penjualan: ${formatIdr(d.windowNonSalesIncome)}`
          : null,
        ``,
        `*Menu Terlaris (${hours} Jam):*`,
        ...topMenuLines,
        `--------------------------------`,
        `*2. PENGELUARAN (${hours} JAM TERAKHIR)*`,
        `• Pembelian & Operasional: *${formatIdr(d.windowPurchaseTotal ?? 0)}* (${d.windowPurchaseCount ?? 0} nota)`,
        d.windowUnpaidPurchaseTotal && d.windowUnpaidPurchaseTotal > 0
          ? `  - Belum Dibayar/Tempo: ${formatIdr(d.windowUnpaidPurchaseTotal)}`
          : null,
        `• Petty Cash Kasir: *${formatIdr(d.windowPettyCashTotal ?? 0)}* (${d.windowPettyCashCount ?? 0} trx)`,
        `• Total Pengeluaran: *${formatIdr(d.windowTotalExpenses ?? 0)}*`,
        `• Arus Kas Bersih (${hours} Jam): *${formatIdr(d.windowNetCashFlow ?? 0)}*`,
        `--------------------------------`,
        `*3. AKUMULASI HARI INI (${d.todayDateKey || 'Hari Ini'})*`,
        `• Total Pesanan: *${d.todayOrderCount ?? 0} order* · *${formatIdr(d.todayTotalSales ?? 0)}*`,
        `• Total Pengeluaran: ${formatIdr(d.todayTotalExpenses ?? 0)}`,
        `• Arus Kas Bersih Hari Ini: *${formatIdr(d.todayNetCashFlow ?? 0)}*`,
      ]
        .filter((line) => line !== null)
        .join('\n');
    }

    case 'test_message':
    default:
      return `[${shop}] Tes koneksi WhatsApp Gateway berhasil. Notifikasi otomatis BrewFlow POS aktif.`;
  }
}

function evaluateGatewayBody(
  httpOk: boolean,
  body: unknown
): { ok: boolean; reason?: string } {
  if (!httpOk) {
    const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const reason =
      (typeof obj?.reason === 'string' && obj.reason) ||
      (typeof obj?.message === 'string' && obj.message) ||
      (typeof obj?.error === 'string' && obj.error) ||
      'HTTP error dari WhatsApp Gateway.';
    return { ok: false, reason };
  }

  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    const statusVal = obj.status;
    const successVal = obj.success;

    // Fonnte & Wablas return HTTP 200 with { status: false, reason: "..." } or { status: "false" } on invalid token/device
    if (
      statusVal === false ||
      statusVal === 'false' ||
      statusVal === 0 ||
      statusVal === 'error' ||
      successVal === false
    ) {
      const reason =
        (typeof obj.reason === 'string' && obj.reason) ||
        (typeof obj.message === 'string' && obj.message) ||
        (typeof obj.detail === 'string' && obj.detail) ||
        (typeof obj.error === 'string' && obj.error) ||
        'Gateway menolak pengiriman pesan (status=false).';
      return { ok: false, reason };
    }

    if (typeof obj.error === 'string' && obj.error.trim().length > 0) {
      return { ok: false, reason: obj.error.trim() };
    }
  }

  return { ok: true };
}

async function dispatchToGateway(params: {
  provider: string;
  gatewayUrl: string;
  apiToken: string;
  targetPhone: string;
  message: string;
}): Promise<{ ok: boolean; status: number; reason?: string; body: unknown }> {
  const { provider, gatewayUrl, apiToken, targetPhone, message } = params;

  if (provider === 'wablas') {
    const response = await fetch(gatewayUrl, {
      method: 'POST',
      headers: {
        Authorization: apiToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        phone: targetPhone,
        message,
      }),
    });
    const body = await response.json().catch(() => ({}));
    const evalResult = evaluateGatewayBody(response.ok, body);
    return { ok: evalResult.ok, status: response.status, reason: evalResult.reason, body };
  }

  // Default: Fonnte REST API standard (URL-encoded form)
  const form = new URLSearchParams();
  form.append('target', targetPhone);
  form.append('message', message);
  form.append('countryCode', '62');

  const response = await fetch(gatewayUrl, {
    method: 'POST',
    headers: {
      Authorization: apiToken,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  const body = await response.json().catch(() => ({}));
  const evalResult = evaluateGatewayBody(response.ok, body);
  return { ok: evalResult.ok, status: response.status, reason: evalResult.reason, body };
}

async function resolveStoreRecipientsFromDb(
  eventType: NotificationEventType
): Promise<string[]> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey) return [];

  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
  };

  try {
    let res = await fetch(
      `${supabaseUrl}/rest/v1/store_settings?id=eq.default&select=whatsapp_owner_phone,whatsapp_manager_phone`,
      { headers }
    );
    let rows = (await res.json().catch(() => [])) as Array<{
      whatsapp_owner_phone?: string | null;
      whatsapp_manager_phone?: string | null;
    }>;
    if (!Array.isArray(rows) || rows.length === 0) {
      res = await fetch(
        `${supabaseUrl}/rest/v1/store_settings?select=whatsapp_owner_phone,whatsapp_manager_phone&limit=1`,
        { headers }
      );
      rows = (await res.json().catch(() => [])) as Array<{
        whatsapp_owner_phone?: string | null;
        whatsapp_manager_phone?: string | null;
      }>;
    }
    const row = rows[0];
    if (!row) return [];

    const includeManager = eventType === 'restock_request' || eventType === 'low_stock_alert';
    const rawTargets = [
      row.whatsapp_owner_phone || '',
      ...(includeManager ? [row.whatsapp_manager_phone || ''] : []),
    ];
    return Array.from(
      new Set(rawTargets.map(normalizeIndonesianPhone).filter((num) => num.length >= 10))
    );
  } catch {
    return [];
  }
}

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed. Use POST.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const caller = await verifyCallerRole(req);
  if (!caller.ok) {
    return new Response(
      JSON.stringify({ error: 'Akses ditolak: sesi karyawan aktif diperlukan.' }),
      {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }

  try {
    const payload = (await req.json()) as WhatsAppRequestPayload;
    const serverResolvableEvents: NotificationEventType[] = [
      'shift_started',
      'shift_ended',
      'restock_request',
      'low_stock_alert',
      'periodic_recap',
    ];
    const hasExplicitTargets = Array.isArray(payload?.targets) && payload.targets.length > 0;
    const canResolveServerTargets =
      Boolean(payload?.eventType) && serverResolvableEvents.includes(payload.eventType);

    if (!payload?.eventType || (!hasExplicitTargets && !canResolveServerTargets)) {
      return new Response(
        JSON.stringify({ error: 'eventType dan minimal 1 nomor tujuan (targets) wajib diisi.' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // Restrict management-only WhatsApp alerts to Owner/Manager.
    // Operational events (pos_receipt, low_stock_alert, shift_started, shift_ended, restock_request)
    // can be triggered by any authenticated employee (including Cashier).
    const managementOnlyEvents: NotificationEventType[] = [
      'test_message',
      'opname_reminder',
      'opname_report',
      'periodic_recap',
    ];
    if (
      managementOnlyEvents.includes(payload.eventType) &&
      caller.role !== 'owner' &&
      caller.role !== 'manager'
    ) {
      return new Response(
        JSON.stringify({ error: 'Akses ditolak: jenis notifikasi ini khusus Owner/Manager.' }),
        {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const gatewayUrl = Deno.env.get('WHATSAPP_GATEWAY_URL') || 'https://api.fonnte.com/send';
    const apiToken = Deno.env.get('WHATSAPP_API_TOKEN') || '';
    const provider = (Deno.env.get('WHATSAPP_GATEWAY_PROVIDER') || 'fonnte').toLowerCase();

    if (!apiToken) {
      return new Response(
        JSON.stringify({
          success: false,
          error:
            'Secret WHATSAPP_API_TOKEN belum dikonfigurasi di Supabase Edge Function Secrets.',
        }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const message = buildMessage(payload);
    let normalizedTargets = (Array.isArray(payload.targets) ? payload.targets : [])
      .map(normalizeIndonesianPhone)
      .filter((num) => num.length >= 10);

    if (normalizedTargets.length === 0 && canResolveServerTargets) {
      normalizedTargets = await resolveStoreRecipientsFromDb(payload.eventType);
    }

    if (normalizedTargets.length === 0) {
      return new Response(
        JSON.stringify({ success: false, error: 'Tidak ada nomor WhatsApp tujuan yang valid.' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const results = await Promise.all(
      normalizedTargets.map(async (targetPhone) => {
        const res = await dispatchToGateway({
          provider,
          gatewayUrl,
          apiToken,
          targetPhone,
          message,
        });
        return { targetPhone, ...res };
      })
    );

    const allSucceeded = results.every((r) => r.ok);
    const firstFailure = results.find((r) => !r.ok);
    return new Response(
      JSON.stringify({
        success: allSucceeded,
        error: allSucceeded
          ? undefined
          : firstFailure?.reason || 'Pengiriman pesan ditolak oleh WhatsApp Gateway.',
        eventType: payload.eventType,
        provider,
        sentCount: results.filter((r) => r.ok).length,
        results,
      }),
      {
        status: allSucceeded ? 200 : 207,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Unexpected error in send-whatsapp function.',
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
