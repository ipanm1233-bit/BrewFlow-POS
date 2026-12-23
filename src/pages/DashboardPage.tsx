import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ClipboardCheck,
  FileSpreadsheet,
  TrendingUp,
} from 'lucide-react';
import { ModuleRefreshButton } from '../components/common/ModuleRefreshButton';
import { OwnerMonthlyReportModal } from '../components/dashboard/OwnerMonthlyReportModal';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import type { PageId } from '../types';
import {
  isOrderRevenueEligible,
  normalizeOrderStatus,
  summarizePosLinkedAllowanceHpp,
} from '../utils/financeAnalytics';
import { formatDateTime, formatPercent, formatRupiah } from '../utils/format';
import { resolveOrderItemUnitHpp } from '../utils/posCalculations';
import { canAccessPage, canViewFinancialProfit } from '../utils/rbac';

interface DashboardPageProps {
  onNavigate: (page: PageId) => void;
}

type DashboardPeriod = 'today' | '7d' | '30d' | 'all';

const PERIOD_OPTIONS: Array<{ id: DashboardPeriod; label: string; kpiTitle: string }> = [
  { id: 'today', label: 'Hari Ini', kpiTitle: 'Penjualan Hari Ini' },
  { id: '7d', label: '7 Hari', kpiTitle: 'Penjualan 7 Hari' },
  { id: '30d', label: '30 Hari', kpiTitle: 'Penjualan 30 Hari' },
  { id: 'all', label: 'Semua', kpiTitle: 'Total Penjualan' },
];

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user } = useAuth();
  const {
    orders,
    menus,
    inventory,
    customers,
    employeeAllowances,
    lowStockItems,
    hasDueOpname,
    dueOpnameSchedules,
  } = useStore();
  const [period, setPeriod] = useState<DashboardPeriod>('today');
  const [monthlyReportOpen, setMonthlyReportOpen] = useState(false);

  const completedOrders = useMemo(() => {
    const now = new Date();
    const todayKey = toLocalDateKey(now);
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const msPerDay = 24 * 60 * 60 * 1000;

    return orders.filter((o) => {
      if (!isOrderRevenueEligible(o)) return false;
      if (period === 'all') return true;
      const created = new Date(o.created_at);
      if (Number.isNaN(created.getTime())) return false;
      if (period === 'today') {
        return toLocalDateKey(created) === todayKey;
      }
      const lookbackDays = period === '7d' ? 6 : 29;
      return created.getTime() >= startOfToday - lookbackDays * msPerDay;
    });
  }, [orders, period]);

  if (!user) return null;

  const activePeriodMeta =
    PERIOD_OPTIONS.find((opt) => opt.id === period) ?? PERIOD_OPTIONS[0];
  const totalRevenue = completedOrders.reduce((sum, o) => sum + o.total_amount, 0);
  const avgOrderValue = completedOrders.length > 0 ? totalRevenue / completedOrders.length : 0;

  // Owner-only gross profit, disamakan dengan Dashboard Keuangan & Laporan Bulanan:
  // omzet ex-pajak - HPP (snapshot checkout, fallback resep x harga beli terakhir).
  // Tidak di-clamp ke 0 supaya kerugian (HPP > omzet) terlihat jujur.
  const canSeeProfit = canViewFinancialProfit(user.role);
  const menuById = new Map(menus.map((m) => [m.id, m]));
  let totalEstimatedHpp = 0;
  let totalTax = 0;
  if (canSeeProfit) {
    for (const order of completedOrders) {
      totalTax += Math.max(0, Number(order.tax_amount) || 0);
      for (const item of order.items) {
        const unitHpp = resolveOrderItemUnitHpp(item, menuById.get(item.menu_id), inventory);
        totalEstimatedHpp += unitHpp * (Number(item.quantity) || 0);
      }
    }
  }
  const totalRevenueExTax = Math.max(0, totalRevenue - totalTax);
  // Sama seperti Dashboard Keuangan: HPP item yang ditanggung jatah karyawan
  // lewat POS dibebankan sebagai beban jatah, bukan HPP penjualan, agar laba
  // kotor di semua halaman konsisten.
  const posLinkedAllowance = canSeeProfit
    ? summarizePosLinkedAllowanceHpp(
        employeeAllowances,
        completedOrders.map((o) => o.order_number)
      )
    : { totalHpp: 0 };
  const totalSalesHpp = Math.max(0, totalEstimatedHpp - posLinkedAllowance.totalHpp);
  const estimatedGrossProfit = Math.round(totalRevenueExTax - totalSalesHpp);
  const grossMarginPercent = totalRevenueExTax > 0 ? (estimatedGrossProfit / totalRevenueExTax) * 100 : 0;

  const primaryDueSchedule = dueOpnameSchedules[0];

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 lg:p-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#1A2E26]">Ringkasan Operasional</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ModuleRefreshButton />
          <div
            role="tablist"
            aria-label="Filter Periode Ringkasan"
            className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-[#FFFFFF] p-1"
          >
            {PERIOD_OPTIONS.map((opt) => {
              const active = period === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPeriod(opt.id)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#109A58] text-white'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          {canSeeProfit && (
            <button
              type="button"
              data-testid="open-monthly-report-btn"
              onClick={() => setMonthlyReportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#109A58] bg-[#FFFFFF] px-4 py-2.5 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#E6F5EE] whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Laporan Bulanan</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="inline-flex items-center gap-2 rounded-full bg-[#109A58] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0D8A4E] whitespace-nowrap"
          >
            <span>Buka Layar Kasir</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {monthlyReportOpen && canSeeProfit && (
        <OwnerMonthlyReportModal onClose={() => setMonthlyReportOpen(false)} />
      )}

      {/* Prominent Scheduled Stock Opname Alert Banner (Owner & Manager) */}
      {hasDueOpname && primaryDueSchedule && canAccessPage(user.role, 'stock-opname') && (
        <div
          role="alert"
          data-testid="dashboard-opname-banner"
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border-2 border-[#EF4444]/40 bg-[#FEF2F2] px-5 py-4 shadow-xs"
        >
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EF4444] text-white">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-[#EF4444]/15 px-2 py-0.5 text-[11px] font-bold text-[#EF4444]">
                  {dueOpnameSchedules.length} JADWAL JATUH TEMPO
                </span>
                <h2 className="text-sm font-bold text-[#1A2E26]">
                  Waktunya Stock Opname: {primaryDueSchedule.title}
                </h2>
              </div>
              <p className="mt-1 text-xs text-[#4B5563]">
                Jadwal pukul <strong className="text-[#1A2E26]">{primaryDueSchedule.execution_time} WIB</strong> belum diselesaikan hari ini
                {dueOpnameSchedules.length > 1
                  ? ` (+${dueOpnameSchedules.length - 1} jadwal lain menunggu pengecekan)`
                  : ''}
                . Segera input stok fisik agar selisih tercatat dan terkirim ke Owner.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('stock-opname')}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#EF4444] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#DC2626] whitespace-nowrap"
          >
            <span>Kerjakan Stock Opname</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5">
          <p className="text-xs font-medium text-[#6B7280]">{activePeriodMeta.kpiTitle}</p>
          <p
            data-testid="dashboard-period-revenue"
            className="mt-2 text-2xl font-bold text-[#1A2E26] tabular-nums"
          >
            {formatRupiah(totalRevenue)}
          </p>
          <p className="mt-1.5 text-xs text-[#109A58]">
            {completedOrders.length} transaksi selesai
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5">
          <p className="text-xs font-medium text-[#6B7280]">Rata-rata Transaksi</p>
          <p className="mt-2 text-2xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(avgOrderValue)}
          </p>
          <p className="mt-1.5 text-xs text-[#6B7280]">Per struk pembayaran</p>
        </div>

        {canSeeProfit ? (
          <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#6B7280]">Estimasi Laba Kotor (Owner)</p>
              <TrendingUp className="h-4 w-4 text-[#109A58]" />
            </div>
            <p
              data-testid="dashboard-estimated-gross-profit"
              className={`mt-2 text-2xl font-bold tabular-nums ${
                estimatedGrossProfit >= 0 ? 'text-[#109A58]' : 'text-[#EF4444]'
              }`}
            >
              {formatRupiah(estimatedGrossProfit)}
            </p>
            <p className="mt-1.5 text-xs text-[#6B7280] tabular-nums">
              Margin {formatPercent(grossMarginPercent)} · omzet ex-pajak {formatRupiah(totalRevenueExTax)} − HPP {formatRupiah(totalSalesHpp)}
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5">
            <p className="text-xs font-medium text-[#6B7280]">Member Terdaftar</p>
            <p className="mt-2 text-2xl font-bold text-[#1A2E26] tabular-nums">
              {customers.length}
            </p>
            <p className="mt-1.5 text-xs text-[#109A58]">Program loyalitas aktif</p>
          </div>
        )}

        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5">
          <p className="text-xs font-medium text-[#6B7280]">
            {canAccessPage(user.role, 'inventory') ? 'Peringatan Stok Menipis' : 'Menu Aktif'}
          </p>
          <p className="mt-2 text-2xl font-bold text-[#1A2E26] tabular-nums">
            {canAccessPage(user.role, 'inventory') ? lowStockItems.length : menus.length}
          </p>
          <p className="mt-1.5 text-xs text-[#6B7280]">
            {canAccessPage(user.role, 'inventory')
              ? 'Item di bawah batas minimum'
              : 'Siap dipesan di POS'}
          </p>
        </div>
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Recent Orders */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] lg:col-span-8">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
            <h2 className="text-base font-semibold text-[#1A2E26]">Transaksi Terbaru</h2>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="text-xs font-semibold text-[#109A58] hover:underline"
            >
              Lihat Semua
            </button>
          </div>

          <div className="divide-y divide-[#E5E7EB] md:hidden">
            {orders.slice(0, 5).map((order) => {
              const status = normalizeOrderStatus(order.status, order.notes);
              const isCancelled = status === 'cancelled';
              return (
                <div key={order.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#1A2E26]">
                      <span className="font-mono">{order.order_number}</span> ·{' '}
                      {order.customer_name || 'Walk-in Guest'}
                      {isCancelled && (
                        <span className="ml-1.5 text-[10px] font-semibold text-[#EF4444]">
                          (Batal)
                        </span>
                      )}
                      {status === 'draft' && (
                        <span className="ml-1.5 text-[10px] font-semibold text-[#F59E0B]">
                          (Draft)
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                      {order.table_number ? `${order.table_number} · ` : ''}
                      {formatDateTime(order.created_at)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 font-bold tabular-nums ${
                      isCancelled ? 'text-[#9CA3AF] line-through' : 'text-[#1A2E26]'
                    }`}
                  >
                    {formatRupiah(order.total_amount)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E7EB] text-xs font-medium text-[#6B7280]">
                  <th className="px-5 py-3">No. Pesanan</th>
                  <th className="px-5 py-3">Pelanggan</th>
                  <th className="px-5 py-3">Waktu</th>
                  <th className="px-5 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {orders.slice(0, 5).map((order) => {
                  const status = normalizeOrderStatus(order.status, order.notes);
                  const isCancelled = status === 'cancelled';
                  return (
                    <tr key={order.id} className="hover:bg-[#F4F6F5]/60">
                      <td className="px-5 py-3.5 font-mono text-xs font-medium text-[#1A2E26]">
                        {order.order_number}
                        {isCancelled && (
                          <span className="ml-2 font-sans text-[11px] font-semibold text-[#EF4444]">
                            Dibatalkan
                          </span>
                        )}
                        {status === 'draft' && (
                          <span className="ml-2 font-sans text-[11px] font-semibold text-[#F59E0B]">
                            Draft
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#1A2E26]">
                        {order.customer_name || 'Walk-in Guest'}
                        {order.table_number && (
                          <span className="ml-2 text-[#6B7280]">· {order.table_number}</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#6B7280] tabular-nums">
                        {formatDateTime(order.created_at)}
                      </td>
                      <td
                        className={`px-5 py-3.5 text-right text-xs font-semibold tabular-nums ${
                          isCancelled ? 'text-[#9CA3AF] line-through' : 'text-[#1A2E26]'
                        }`}
                      >
                        {formatRupiah(order.total_amount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Side Operational Panel */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] lg:col-span-4">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
            <h2 className="text-base font-semibold text-[#1A2E26]">
              {canAccessPage(user.role, 'inventory') ? 'Stok Perlu Restock' : 'Member Teratas'}
            </h2>
            {canAccessPage(user.role, 'inventory') ? (
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="text-xs font-semibold text-[#109A58] hover:underline"
              >
                Inventori
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('membership')}
                className="text-xs font-semibold text-[#109A58] hover:underline"
              >
                Membership
              </button>
            )}
          </div>

          <div className="divide-y divide-[#E5E7EB] px-5">
            {canAccessPage(user.role, 'inventory') ? (
              lowStockItems.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#6B7280]">
                  Semua stok bahan baku di atas batas minimum.
                </p>
              ) : (
                lowStockItems.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 py-3.5">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                      <div>
                        <p className="text-xs font-semibold text-[#1A2E26]">{item.name}</p>
                        <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                          Min. {item.min_stock_threshold} {item.unit}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-[#EF4444] tabular-nums whitespace-nowrap">
                      {item.current_stock} {item.unit}
                    </span>
                  </div>
                ))
              )
            ) : (
              customers.slice(0, 4).map((cust) => (
                <div key={cust.id} className="flex items-center justify-between py-3.5">
                  <div>
                    <p className="text-xs font-semibold text-[#1A2E26]">{cust.name}</p>
                    <p className="text-[11px] text-[#6B7280]">{cust.tier}</p>
                  </div>
                  <span className="text-xs font-semibold text-[#109A58] tabular-nums">
                    {cust.points} poin
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
