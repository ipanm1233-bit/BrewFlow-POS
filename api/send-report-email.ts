import type { IncomingMessage, ServerResponse } from 'http';
import nodemailer from 'nodemailer';
// Vercel menjalankan api/ sebagai Node ESM, jadi import relatif wajib ber-ekstensi .js.
import { isSameOriginRequest, parseSessionCookieHeader } from './auth-session.js';
import {
  escapeHtml,
  normalizeGmailAppPassword,
  parseValidEmailList,
  resolveTargetOwnerEmails,
} from './send-login-alert.js';

const APP_SESSION_TOKEN_REGEX = /^[a-f0-9]{64}$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_BODY_BYTES = 32768;
const MAX_BREAKDOWN_ITEMS = 12;

export interface ReportExpenseBreakdownItem {
  label: string;
  total: number;
  count: number;
}

export interface ReportPettyCashCategoryItem {
  label: string;
  total: number;
  sharePercent: number;
}

export interface NormalizedReportEmailData {
  yearMonth: string;
  monthLabel: string;
  shopName: string;
  senderName: string;
  completedOrderCount: number;
  cancelledOrderCount: number;
  grossSales: number;
  memberDiscounts: number;
  voucherDiscounts: number;
  taxCollected: number;
  netSalesRevenue: number;
  posSalesExTax: number;
  nonSalesOperatingIncome: number;
  capitalInjectionIncome: number;
  totalOperatingRevenue: number;
  soldHppCost: number;
  foodCostPercent: number;
  grossProfit: number;
  grossMarginPercent: number;
  operationalExpenseNet: number;
  pettyCashExpenseTotal: number;
  pettyCashExpenseCount: number;
  pettyCashOpeningBalance: number;
  pettyCashTopUp: number;
  pettyCashShiftOpening: number;
  pettyCashRemainingBalance: number;
  pettyCashUsagePercent: number;
  employeeAllowanceHppCost: number;
  employeeAllowanceCount: number;
  totalOperatingExpensesAll: number;
  operatingNetProfit: number;
  netProfitMarginPercent: number;
  totalCashInflow: number;
  totalCashOutflow: number;
  estimatedNetCashFlow: number;
  cashRevenue: number;
  qrisRevenue: number;
  debitRevenue: number;
  totalPurchaseNet: number;
  unpaidExpenseTotal: number;
  unpaidExpenseCount: number;
  totalStockValuation: number;
  lowStockCount: number;
  totalInventoryItems: number;
  opnameSessionCount: number;
  opnameDiscrepancyCount: number;
  operationalExpenseBreakdown: ReportExpenseBreakdownItem[];
  pettyCashCategoryBreakdown: ReportPettyCashCategoryItem[];
}

function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function roundRupiah(value: unknown): number {
  return Math.round(toFiniteNumber(value));
}

function roundPercent(value: unknown): number {
  return Number(toFiniteNumber(value).toFixed(1));
}

function cleanText(value: unknown, maxLength: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim().slice(0, maxLength);
  return cleaned || fallback;
}

function formatFallbackMonthLabel(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  const date = new Date(Date.UTC(year, Math.max(0, month - 1), 1));
  try {
    return new Intl.DateTimeFormat('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  } catch {
    return yearMonth;
  }
}

/**
 * Validasi + normalisasi payload dari frontend. Menolak bulan yang formatnya
 * salah, membatasi panjang string, dan mengubah semua angka menjadi finite.
 */
export function parseOwnerReportEmailPayload(
  raw: unknown
): NormalizedReportEmailData | null {
  if (!raw || typeof raw !== 'object') return null;
  const root = raw as Record<string, unknown>;
  const yearMonth = cleanText(root.yearMonth, 7);
  if (!YEAR_MONTH_REGEX.test(yearMonth)) return null;

  const metrics =
    root.metrics && typeof root.metrics === 'object'
      ? (root.metrics as Record<string, unknown>)
      : root;

  const expenseItemsRaw = Array.isArray(metrics.operationalExpenseBreakdown)
    ? metrics.operationalExpenseBreakdown
    : [];
  const operationalExpenseBreakdown: ReportExpenseBreakdownItem[] = expenseItemsRaw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .slice(0, MAX_BREAKDOWN_ITEMS)
    .map((item) => ({
      label: cleanText(item.label, 80, 'Lainnya'),
      total: roundRupiah(item.total),
      count: Math.max(0, Math.round(toFiniteNumber(item.count))),
    }));

  const pettyItemsRaw = Array.isArray(metrics.pettyCashCategoryBreakdown)
    ? metrics.pettyCashCategoryBreakdown
    : [];
  const pettyCashCategoryBreakdown: ReportPettyCashCategoryItem[] = pettyItemsRaw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .slice(0, MAX_BREAKDOWN_ITEMS)
    .map((item) => ({
      label: cleanText(item.shortLabel ?? item.label, 60, 'Lainnya'),
      total: roundRupiah(item.total),
      sharePercent: roundPercent(item.sharePercent),
    }));

  return {
    yearMonth,
    monthLabel: cleanText(root.monthLabel, 60, formatFallbackMonthLabel(yearMonth)),
    shopName: cleanText(root.shopName, 120, 'BrewFlow POS'),
    senderName: cleanText(root.senderName, 120, 'Owner'),
    completedOrderCount: Math.max(0, Math.round(toFiniteNumber(metrics.completedOrderCount))),
    cancelledOrderCount: Math.max(0, Math.round(toFiniteNumber(metrics.cancelledOrderCount))),
    grossSales: roundRupiah(metrics.grossSales),
    memberDiscounts: roundRupiah(metrics.memberDiscounts),
    voucherDiscounts: roundRupiah(metrics.voucherDiscounts),
    taxCollected: roundRupiah(metrics.taxCollected),
    netSalesRevenue: roundRupiah(metrics.netSalesRevenue),
    posSalesExTax: roundRupiah(metrics.posSalesExTax),
    nonSalesOperatingIncome: roundRupiah(metrics.nonSalesOperatingIncome),
    capitalInjectionIncome: roundRupiah(metrics.capitalInjectionIncome),
    totalOperatingRevenue: roundRupiah(metrics.totalOperatingRevenue),
    soldHppCost: roundRupiah(metrics.soldHppCost),
    foodCostPercent: roundPercent(metrics.foodCostPercent),
    grossProfit: roundRupiah(metrics.grossProfit),
    grossMarginPercent: roundPercent(metrics.grossMarginPercent),
    operationalExpenseNet: roundRupiah(metrics.operationalExpenseNet),
    pettyCashExpenseTotal: roundRupiah(metrics.pettyCashExpenseTotal),
    pettyCashExpenseCount: Math.max(0, Math.round(toFiniteNumber(metrics.pettyCashExpenseCount))),
    pettyCashOpeningBalance: roundRupiah(metrics.pettyCashOpeningBalance),
    pettyCashTopUp: roundRupiah(metrics.pettyCashTopUp),
    pettyCashShiftOpening: roundRupiah(metrics.pettyCashShiftOpening),
    pettyCashRemainingBalance: roundRupiah(metrics.pettyCashRemainingBalance),
    pettyCashUsagePercent: roundPercent(metrics.pettyCashUsagePercent),
    employeeAllowanceHppCost: roundRupiah(metrics.employeeAllowanceHppCost),
    employeeAllowanceCount: Math.max(0, Math.round(toFiniteNumber(metrics.employeeAllowanceCount))),
    totalOperatingExpensesAll: roundRupiah(metrics.totalOperatingExpensesAll),
    operatingNetProfit: roundRupiah(metrics.operatingNetProfit),
    netProfitMarginPercent: roundPercent(metrics.netProfitMarginPercent),
    totalCashInflow: roundRupiah(metrics.totalCashInflow),
    totalCashOutflow: roundRupiah(metrics.totalCashOutflow),
    estimatedNetCashFlow: roundRupiah(metrics.estimatedNetCashFlow),
    cashRevenue: roundRupiah(metrics.cashRevenue),
    qrisRevenue: roundRupiah(metrics.qrisRevenue),
    debitRevenue: roundRupiah(metrics.debitRevenue),
    totalPurchaseNet: roundRupiah(metrics.totalPurchaseNet),
    unpaidExpenseTotal: roundRupiah(metrics.unpaidExpenseTotal),
    unpaidExpenseCount: Math.max(0, Math.round(toFiniteNumber(metrics.unpaidExpenseCount))),
    totalStockValuation: roundRupiah(metrics.totalStockValuation),
    lowStockCount: Math.max(0, Math.round(toFiniteNumber(metrics.lowStockCount))),
    totalInventoryItems: Math.max(0, Math.round(toFiniteNumber(metrics.totalInventoryItems))),
    opnameSessionCount: Math.max(0, Math.round(toFiniteNumber(metrics.opnameSessionCount))),
    opnameDiscrepancyCount: Math.max(
      0,
      Math.round(toFiniteNumber(metrics.opnameDiscrepancyCount))
    ),
    operationalExpenseBreakdown,
    pettyCashCategoryBreakdown,
  };
}

export function formatReportRupiah(value: number): string {
  const rounded = Math.round(toFiniteNumber(value));
  const sign = rounded < 0 ? '-' : '';
  return `${sign}Rp ${new Intl.NumberFormat('id-ID').format(Math.abs(rounded))}`;
}

export function formatReportPercent(value: number): string {
  return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(
    toFiniteNumber(value)
  )}%`;
}

export function buildReportEmailContent(
  data: NormalizedReportEmailData,
  options?: { generatedAt?: Date }
): {
  subject: string;
  text: string;
  html: string;
} {
  const generatedAt = options?.generatedAt ?? new Date();
  const generatedAtLabel = new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(generatedAt);
  const subject = `[${data.shopName}] Analisa Laporan Bulanan ${data.monthLabel} (${data.yearMonth})`;

  const pnlRows: Array<[string, string]> = [
    ['Penjualan Kotor (Subtotal POS)', formatReportRupiah(data.grossSales)],
    [
      'Diskon Member & Voucher',
      `-${formatReportRupiah(data.memberDiscounts + data.voucherDiscounts)}`,
    ],
    ['Pajak Terkumpul', formatReportRupiah(data.taxCollected)],
    ['Penjualan Bersih (Ex-Pajak)', formatReportRupiah(data.posSalesExTax)],
    ['Pemasukan Non-Penjualan', `+${formatReportRupiah(data.nonSalesOperatingIncome)}`],
    ['Total Pendapatan Operasional', formatReportRupiah(data.totalOperatingRevenue)],
    [
      `HPP Penjualan (${formatReportPercent(data.foodCostPercent)})`,
      `-${formatReportRupiah(data.soldHppCost)}`,
    ],
    [
      `Laba Kotor (${formatReportPercent(data.grossMarginPercent)})`,
      formatReportRupiah(data.grossProfit),
    ],
    ['Beban Operasional Lainnya', `-${formatReportRupiah(data.operationalExpenseNet)}`],
    [
      `Petty Cash (${data.pettyCashExpenseCount} trx)`,
      `-${formatReportRupiah(data.pettyCashExpenseTotal)}`,
    ],
    [
      `Jatah Karyawan (${data.employeeAllowanceCount} klaim)`,
      `-${formatReportRupiah(data.employeeAllowanceHppCost)}`,
    ],
    ['Total Beban Operasional', `-${formatReportRupiah(data.totalOperatingExpensesAll)}`],
    [
      `LABA BERSIH STORE (Margin ${formatReportPercent(data.netProfitMarginPercent)})`,
      formatReportRupiah(data.operatingNetProfit),
    ],
  ];

  const textLines: string[] = [
    `Halo Owner ${data.shopName},`,
    '',
    `Berikut analisa Laporan Bulanan Store periode ${data.monthLabel} (${data.yearMonth}):`,
    '',
    `- Order selesai: ${data.completedOrderCount} (dibatalkan: ${data.cancelledOrderCount})`,
    `- Total Pendapatan Operasional: ${formatReportRupiah(data.totalOperatingRevenue)}`,
    `- HPP Penjualan: ${formatReportRupiah(data.soldHppCost)} (${formatReportPercent(data.foodCostPercent)})`,
    `- Laba Kotor: ${formatReportRupiah(data.grossProfit)} (margin ${formatReportPercent(data.grossMarginPercent)})`,
    `- Total Beban Operasional & Petty Cash: ${formatReportRupiah(data.totalOperatingExpensesAll)}`,
    `- Laba Bersih Store: ${formatReportRupiah(data.operatingNetProfit)} (margin ${formatReportPercent(data.netProfitMarginPercent)})`,
    `- Arus Kas Bersih Bulanan: ${formatReportRupiah(data.estimatedNetCashFlow)}`,
    '',
    'RINCIAN LABA RUGI:',
    ...pnlRows.map(([label, value]) => `- ${label}: ${value}`),
    '',
    'PETTY CASH (SALDO BERJALAN):',
    `- Saldo Awal: ${formatReportRupiah(data.pettyCashOpeningBalance)}`,
    `- Penambahan (Top-Up ${formatReportRupiah(data.pettyCashTopUp)} + Modal Shift ${formatReportRupiah(data.pettyCashShiftOpening)})`,
    `- Terpakai: ${formatReportRupiah(data.pettyCashExpenseTotal)} (${formatReportPercent(data.pettyCashUsagePercent)})`,
    `- Sisa Saldo: ${formatReportRupiah(data.pettyCashRemainingBalance)}`,
    ...(data.pettyCashCategoryBreakdown.length
      ? [
          '- Kategori terbanyak: ' +
            data.pettyCashCategoryBreakdown
              .map(
                (item) =>
                  `${item.label} ${formatReportRupiah(item.total)} (${formatReportPercent(item.sharePercent)})`
              )
              .join('; '),
        ]
      : []),
    '',
    'METODE BAYAR, STOK & OPNAME:',
    `- Tunai: ${formatReportRupiah(data.cashRevenue)} · QRIS: ${formatReportRupiah(data.qrisRevenue)} · Kartu Debit: ${formatReportRupiah(data.debitRevenue)}`,
    `- Total Belanja (Netto): ${formatReportRupiah(data.totalPurchaseNet)} · Belum Dibayar: ${formatReportRupiah(data.unpaidExpenseTotal)} (${data.unpaidExpenseCount}x)`,
    `- Valuasi Stok & Aset: ${formatReportRupiah(data.totalStockValuation)} · Stok Menipis: ${data.lowStockCount} dari ${data.totalInventoryItems} item`,
    `- Stock Opname: ${data.opnameSessionCount} sesi (${data.opnameDiscrepancyCount} selisih)`,
    ...(data.operationalExpenseBreakdown.length
      ? [
          '- Pengeluaran operasional: ' +
            data.operationalExpenseBreakdown
              .map((item) => `${item.label} ${formatReportRupiah(item.total)} (${item.count}x)`)
              .join('; '),
        ]
      : []),
    '',
    `Dikirim oleh: ${data.senderName} melalui BrewFlow POS pada ${generatedAtLabel} WIB.`,
    'Detail lengkap (Excel/CSV) dapat diunduh dari menu Laporan Bulanan Store di aplikasi.',
  ];

  const pnlHtmlRows = pnlRows
    .map(([label, value], index) => {
      const isNetProfit = index === pnlRows.length - 1;
      const isGrossProfit = index === 7;
      const style = isNetProfit
        ? 'background:#109A58;color:#FFFFFF;font-weight:700;'
        : isGrossProfit
          ? 'background:#E6F5EE;color:#0E7A45;font-weight:700;'
          : 'color:#1A2E26;';
      const border = isNetProfit ? 'none' : 'border-bottom:1px solid #E5E7EB;';
      return `<tr>
        <td style="padding:8px 12px;${border}${style}">${escapeHtml(label)}</td>
        <td style="padding:8px 12px;text-align:right;${border}${style}">${escapeHtml(value)}</td>
      </tr>`;
    })
    .join('');

  const pettyCategoryHtml = data.pettyCashCategoryBreakdown.length
    ? `<p style="margin:10px 0 0;font-size:12px;color:#4B5563;">
        Kategori petty cash terbanyak:
        ${data.pettyCashCategoryBreakdown
          .map(
            (item) =>
              `<strong>${escapeHtml(item.label)}</strong> ${escapeHtml(
                formatReportRupiah(item.total)
              )} (${escapeHtml(formatReportPercent(item.sharePercent))})`
          )
          .join(' · ')}
      </p>`
    : '';

  const expenseBreakdownHtml = data.operationalExpenseBreakdown.length
    ? `<div style="margin-top:14px;">
        <p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#1A2E26;">Rincian Pengeluaran Operasional Lainnya</p>
        <table style="width:100%;border-collapse:collapse;font-size:12px;background:#F9FAFB;border-radius:8px;overflow:hidden;">
          ${data.operationalExpenseBreakdown
            .map(
              (item) => `<tr>
                <td style="padding:6px 12px;border-bottom:1px solid #E5E7EB;color:#4B5563;">${escapeHtml(item.label)} (${item.count}x)</td>
                <td style="padding:6px 12px;border-bottom:1px solid #E5E7EB;text-align:right;font-weight:600;color:#1A2E26;">${escapeHtml(formatReportRupiah(item.total))}</td>
              </tr>`
            )
            .join('')}
        </table>
      </div>`
    : '';

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#F4F6F5;padding:24px;color:#1A2E26;">
      <div style="max-width:640px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:16px;padding:26px;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;">
          <span style="display:inline-block;background:#109A58;color:#FFFFFF;font-weight:700;font-size:13px;padding:6px 12px;border-radius:8px;">${escapeHtml(data.shopName)}</span>
          <span style="font-size:12px;color:#6B7280;">Analisa Laporan Bulanan Store</span>
        </div>
        <h2 style="margin:0 0 6px;font-size:19px;color:#1A2E26;">Analisa Laporan Bulanan — ${escapeHtml(data.monthLabel)}</h2>
        <p style="margin:0 0 16px;font-size:13px;color:#4B5563;line-height:1.5;">
          Periode <strong>${escapeHtml(data.yearMonth)}</strong> · ${data.completedOrderCount} order selesai · ${data.cancelledOrderCount} order dibatalkan.
        </p>

        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
          <div style="flex:1 1 180px;background:#F4F6F5;border-radius:10px;padding:10px 12px;">
            <div style="font-size:11px;color:#6B7280;">Pendapatan Operasional</div>
            <div style="font-size:15px;font-weight:700;margin-top:2px;">${escapeHtml(formatReportRupiah(data.totalOperatingRevenue))}</div>
          </div>
          <div style="flex:1 1 180px;background:#E6F5EE;border-radius:10px;padding:10px 12px;">
            <div style="font-size:11px;color:#065F46;">Laba Kotor (${escapeHtml(formatReportPercent(data.grossMarginPercent))})</div>
            <div style="font-size:15px;font-weight:700;margin-top:2px;color:#0E7A45;">${escapeHtml(formatReportRupiah(data.grossProfit))}</div>
          </div>
          <div style="flex:1 1 180px;background:${data.operatingNetProfit >= 0 ? '#E6F5EE' : '#FEF2F2'};border-radius:10px;padding:10px 12px;">
            <div style="font-size:11px;color:${data.operatingNetProfit >= 0 ? '#065F46' : '#991B1B'};">Laba Bersih (${escapeHtml(formatReportPercent(data.netProfitMarginPercent))})</div>
            <div style="font-size:15px;font-weight:700;margin-top:2px;color:${data.operatingNetProfit >= 0 ? '#109A58' : '#DC2626'};">${escapeHtml(formatReportRupiah(data.operatingNetProfit))}</div>
          </div>
        </div>

        <table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #E5E7EB;border-radius:10px;overflow:hidden;">
          <thead>
            <tr style="background:#F9FAFB;">
              <th style="padding:9px 12px;text-align:left;font-size:11px;color:#6B7280;border-bottom:1px solid #E5E7EB;">Komponen Laba Rugi</th>
              <th style="padding:9px 12px;text-align:right;font-size:11px;color:#6B7280;border-bottom:1px solid #E5E7EB;">Nilai</th>
            </tr>
          </thead>
          <tbody>${pnlHtmlRows}</tbody>
        </table>

        <div style="margin-top:16px;padding:12px 14px;border:1px solid #FDE68A;background:#FFFBEB;border-radius:10px;">
          <p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#1A2E26;">Ringkasan Petty Cash (Saldo Berjalan)</p>
          <p style="margin:0;font-size:12px;color:#4B5563;line-height:1.7;">
            Saldo Awal <strong>${escapeHtml(formatReportRupiah(data.pettyCashOpeningBalance))}</strong> ·
            Penambahan <strong>${escapeHtml(formatReportRupiah(data.pettyCashTopUp))}</strong> (Modal Shift ${escapeHtml(formatReportRupiah(data.pettyCashShiftOpening))}) ·
            Terpakai <strong>${escapeHtml(formatReportRupiah(data.pettyCashExpenseTotal))}</strong> (${escapeHtml(formatReportPercent(data.pettyCashUsagePercent))}) ·
            Sisa <strong>${escapeHtml(formatReportRupiah(data.pettyCashRemainingBalance))}</strong>
          </p>
          ${pettyCategoryHtml}
        </div>

        <div style="margin-top:14px;padding:12px 14px;border:1px solid #E5E7EB;background:#F9FAFB;border-radius:10px;">
          <p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#1A2E26;">Arus Kas, Metode Bayar &amp; Operasional</p>
          <p style="margin:0;font-size:12px;color:#4B5563;line-height:1.7;">
            Kas Masuk <strong>${escapeHtml(formatReportRupiah(data.totalCashInflow))}</strong> ·
            Kas Keluar <strong>${escapeHtml(formatReportRupiah(data.totalCashOutflow))}</strong> ·
            Arus Kas Bersih <strong>${escapeHtml(formatReportRupiah(data.estimatedNetCashFlow))}</strong><br/>
            Tunai <strong>${escapeHtml(formatReportRupiah(data.cashRevenue))}</strong> ·
            QRIS <strong>${escapeHtml(formatReportRupiah(data.qrisRevenue))}</strong> ·
            Kartu Debit <strong>${escapeHtml(formatReportRupiah(data.debitRevenue))}</strong><br/>
            Total Belanja <strong>${escapeHtml(formatReportRupiah(data.totalPurchaseNet))}</strong> ·
            Belum Dibayar <strong>${escapeHtml(formatReportRupiah(data.unpaidExpenseTotal))}</strong> (${data.unpaidExpenseCount}x)
          </p>
        </div>

        <div style="margin-top:14px;padding:12px 14px;border:1px solid #E5E7EB;background:#F9FAFB;border-radius:10px;">
          <p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#1A2E26;">Stok &amp; Stock Opname</p>
          <p style="margin:0;font-size:12px;color:#4B5563;line-height:1.7;">
            Valuasi Stok &amp; Aset <strong>${escapeHtml(formatReportRupiah(data.totalStockValuation))}</strong> ·
            Stok Menipis <strong>${data.lowStockCount}</strong> dari ${data.totalInventoryItems} item<br/>
            Stock Opname <strong>${data.opnameSessionCount} sesi</strong> (${data.opnameDiscrepancyCount} selisih)
          </p>
        </div>

        ${expenseBreakdownHtml}

        <p style="margin:18px 0 0;font-size:11px;color:#6B7280;line-height:1.6;">
          Dikirim oleh <strong>${escapeHtml(data.senderName)}</strong> melalui BrewFlow POS pada ${escapeHtml(generatedAtLabel)} WIB.
          File Excel/CSV lengkap dapat diunduh dari menu Laporan Bulanan Store di aplikasi.
        </p>
      </div>
    </div>
  `;

  return { subject, text: textLines.join('\n'), html };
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

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed && typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) {
    return preParsed;
  }
  if (typeof preParsed === 'string') {
    if (Buffer.byteLength(preParsed, 'utf8') > MAX_BODY_BYTES) return null;
    try {
      return JSON.parse(preParsed);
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
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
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

interface OwnerVerificationResult {
  ok: boolean;
  isOwner: boolean;
  employeeName?: string;
  error?: string;
}

async function verifyOwnerSessionWithSupabase(params: {
  sessionToken?: string | null;
  bearerToken?: string | null;
  env: Record<string, string | undefined>;
}): Promise<OwnerVerificationResult> {
  const sbConfig = resolveServerSupabaseConfig(params.env);
  if (!sbConfig) {
    return {
      ok: false,
      isOwner: false,
      error: 'Konfigurasi Supabase server belum lengkap.',
    };
  }

  const candidateAppToken =
    params.sessionToken && APP_SESSION_TOKEN_REGEX.test(params.sessionToken)
      ? params.sessionToken
      : params.bearerToken && APP_SESSION_TOKEN_REGEX.test(params.bearerToken)
        ? params.bearerToken
        : null;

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
      if (!res.ok) return { ok: false, isOwner: false };
      const data = (await res.json().catch(() => null)) as {
        status?: string;
        employee?: { role?: string; full_name?: string };
      } | null;
      if (data?.status !== 'ok' || !data.employee) {
        return { ok: false, isOwner: false };
      }
      const role = String(data.employee.role ?? '').trim().toLowerCase();
      return {
        ok: true,
        isOwner: role === 'owner',
        employeeName: data.employee.full_name,
      };
    }

    if (params.bearerToken && !APP_SESSION_TOKEN_REGEX.test(params.bearerToken)) {
      const res = await fetch(`${sbConfig.url}/rest/v1/rpc/get_my_employee_profile`, {
        method: 'POST',
        headers: {
          apikey: sbConfig.anonKey,
          Authorization: `Bearer ${params.bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
      if (!res.ok) return { ok: false, isOwner: false };
      const data = (await res.json().catch(() => null)) as {
        role?: string;
        full_name?: string;
      } | null;
      if (!data) return { ok: false, isOwner: false };
      const role = String(data.role ?? '').trim().toLowerCase();
      return { ok: true, isOwner: role === 'owner', employeeName: data.full_name };
    }
  } catch {
    return { ok: false, isOwner: false };
  }

  return { ok: false, isOwner: false };
}

/**
 * Resolve email Owner aktif langsung dari Supabase memakai RPC
 * `get_owner_alert_emails` (tanpa service_role). Fallback ke env/default
 * dilakukan oleh `resolveTargetOwnerEmails`.
 */
async function fetchRegisteredOwnerEmails(params: {
  sessionToken?: string | null;
  bearerToken?: string | null;
  env: Record<string, string | undefined>;
}): Promise<string[]> {
  const sbConfig = resolveServerSupabaseConfig(params.env);
  if (!sbConfig) return [];

  const candidateAppToken =
    params.sessionToken && APP_SESSION_TOKEN_REGEX.test(params.sessionToken)
      ? params.sessionToken
      : params.bearerToken && APP_SESSION_TOKEN_REGEX.test(params.bearerToken)
        ? params.bearerToken
        : null;

  const headers: Record<string, string> = {
    apikey: sbConfig.anonKey,
    Authorization:
      params.bearerToken && !APP_SESSION_TOKEN_REGEX.test(params.bearerToken)
        ? `Bearer ${params.bearerToken}`
        : `Bearer ${sbConfig.anonKey}`,
    'Content-Type': 'application/json',
  };
  if (candidateAppToken) {
    headers['x-client-info'] = `brewflow-server bf-sess=${candidateAppToken.toLowerCase()}`;
  }

  try {
    const rpcRes = await fetch(`${sbConfig.url}/rest/v1/rpc/get_owner_alert_emails`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    if (!rpcRes.ok) return [];
    const rpcData = (await rpcRes.json().catch(() => null)) as unknown;
    if (!Array.isArray(rpcData)) return [];
    const extracted = rpcData.map((row) =>
      typeof row === 'string'
        ? row
        : row && typeof row === 'object' && 'email' in row
          ? String((row as { email?: unknown }).email ?? '')
          : ''
    );
    return parseValidEmailList(extracted);
  } catch {
    return [];
  }
}

export default async function handleSendReportEmailRequest(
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

  const sessionCookie = parseSessionCookieHeader(getHeaderValue(req.headers, 'cookie'));
  const authHeader = (getHeaderValue(req.headers, 'authorization') ?? '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : null;

  if (!sessionCookie && !bearerToken) {
    sendJson(res, 401, {
      sent: false,
      error: 'Sesi aktif diperlukan untuk mengirim analisa ke Owner.',
    });
    return;
  }

  const verification = await verifyOwnerSessionWithSupabase({
    sessionToken: sessionCookie?.token ?? null,
    bearerToken,
    env: process.env,
  });
  if (!verification.ok) {
    sendJson(res, 401, {
      sent: false,
      error: verification.error || 'Token sesi tidak valid atau sudah kedaluwarsa.',
    });
    return;
  }
  if (!verification.isOwner) {
    sendJson(res, 403, {
      sent: false,
      error: 'Hanya Owner (superadmin) yang dapat mengirim analisa laporan ke Owner.',
    });
    return;
  }

  const rawBody = await readJsonBody(req);
  const data = parseOwnerReportEmailPayload(rawBody);
  if (!data) {
    sendJson(res, 400, {
      sent: false,
      error: 'Payload analisa tidak valid. Periode (yearMonth) wajib berformat YYYY-MM.',
    });
    return;
  }
  if (verification.employeeName && data.senderName === 'Owner') {
    data.senderName = verification.employeeName.trim().slice(0, 120) || data.senderName;
  }

  const registeredOwnerEmails = await fetchRegisteredOwnerEmails({
    sessionToken: sessionCookie?.token ?? null,
    bearerToken,
    env: process.env,
  });
  const targetOwnerEmails = resolveTargetOwnerEmails(process.env, registeredOwnerEmails);
  const targetOwnerEmailLabel = targetOwnerEmails.join(', ');
  const { subject, text, html } = buildReportEmailContent(data);

  // Option 1 (Primary): Google Gmail SMTP (Sandi Aplikasi)
  const gmailUser = (process.env.GMAIL_USER ?? '').trim();
  const gmailAppPassword = normalizeGmailAppPassword(process.env.GMAIL_APP_PASSWORD);

  if (gmailUser && gmailAppPassword) {
    if (!EMAIL_PATTERN.test(gmailUser)) {
      sendJson(res, 200, {
        sent: false,
        configured: true,
        provider: 'gmail_smtp',
        to: targetOwnerEmailLabel,
        error: 'Format GMAIL_USER pada Environment Variables tidak valid.',
      });
      return;
    }
    try {
      const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: gmailUser, pass: gmailAppPassword },
      });
      const info = await transporter.sendMail({
        from: `"${data.shopName.replaceAll('"', '')}" <${gmailUser}>`,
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
        (process.env.ALERT_FROM_EMAIL ?? '').trim() || `${data.shopName} <onboarding@resend.dev>`;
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
        to: targetOwnerEmailLabel,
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
