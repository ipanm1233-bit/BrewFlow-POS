import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Printer,
  ReceiptText,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DataTablePagination } from '../components/common/DataTablePagination';
import { ExcelImportModal } from '../components/common/ExcelImportModal';
import { ModalPortal } from '../components/common/ModalPortal';
import { ModuleRefreshButton } from '../components/common/ModuleRefreshButton';
import { PeriodicExcelExport } from '../components/common/PeriodicExcelExport';
import { PrintableReceipt } from '../components/common/PrintableReceipt';
import { PrintTargetPortal } from '../components/common/PrintTargetPortal';
import { ShiftCalibrationPanel } from '../components/orders/ShiftCalibrationPanel';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { printOrderReceipt } from '../services/thermalPrinterService';
import type { OrderRecord, OrderStatus, OrderType, PaymentMethod } from '../types';
import { buildOrdersExcelData } from '../utils/excelExport';
import { isOrderCancelled, normalizeOrderStatus } from '../utils/financeAnalytics';
import { formatDateTime, formatRupiah } from '../utils/format';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import { resolveOrdersListViewState } from '../utils/ordersListState';
import { canCancelOrders } from '../utils/rbac';
import { SearchableSelect } from '../components/common/SearchableSelect';

interface OrdersPageProps {
  searchQuery: string;
}

function OrdersLoadingSkeleton() {
  return (
    <div
      data-testid="orders-loading-skeleton"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Memuat daftar pesanan"
      className="animate-pulse"
    >
      <span className="sr-only">Memuat daftar pesanan...</span>

      {/* Mobile Card Skeleton */}
      <div className="divide-y divide-[#E5E7EB] md:hidden" aria-hidden="true">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="space-y-2.5 px-4 py-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-1.5">
                <div className="h-3.5 w-24 rounded-full bg-[#E5E7EB]" />
                <div className="h-3 w-40 max-w-full rounded-full bg-[#F3F4F6]" />
              </div>
              <div className="h-4 w-20 shrink-0 rounded-full bg-[#E5E7EB]" />
            </div>
            <div className="h-3 w-48 max-w-full rounded-full bg-[#F3F4F6]" />
            <div className="flex items-center gap-2 pt-0.5">
              <div className="h-9 w-24 rounded-lg bg-[#E5E7EB]" />
              <div className="h-9 w-20 rounded-lg bg-[#F3F4F6]" />
            </div>
          </div>
        ))}
      </div>

      {/* Desktop Table Skeleton */}
      <div className="hidden overflow-x-auto md:block" aria-hidden="true">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/60 text-xs font-semibold text-[#6B7280]">
              <th className="px-5 py-3.5">No. Order</th>
              <th className="px-5 py-3.5">Waktu</th>
              <th className="px-5 py-3.5">Pelanggan / Tipe</th>
              <th className="px-5 py-3.5">Kasir</th>
              <th className="px-5 py-3.5">Pembayaran</th>
              <th className="px-5 py-3.5">Status</th>
              <th className="px-5 py-3.5 text-right">Total</th>
              <th className="px-5 py-3.5 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB]">
            {Array.from({ length: 6 }).map((_, index) => (
              <tr key={index}>
                <td className="px-5 py-3.5">
                  <div className="h-3.5 w-24 rounded-full bg-[#E5E7EB]" />
                </td>
                <td className="px-5 py-3.5">
                  <div className="h-3 w-28 rounded-full bg-[#F3F4F6]" />
                </td>
                <td className="px-5 py-3.5">
                  <div className="h-3.5 w-32 rounded-full bg-[#E5E7EB]" />
                  <div className="mt-1.5 h-3 w-20 rounded-full bg-[#F3F4F6]" />
                </td>
                <td className="px-5 py-3.5">
                  <div className="h-3 w-20 rounded-full bg-[#F3F4F6]" />
                </td>
                <td className="px-5 py-3.5">
                  <div className="h-3 w-16 rounded-full bg-[#F3F4F6]" />
                </td>
                <td className="px-5 py-3.5">
                  <div className="h-3 w-14 rounded-full bg-[#E5E7EB]" />
                </td>
                <td className="px-5 py-3.5">
                  <div className="ml-auto h-3.5 w-20 rounded-full bg-[#E5E7EB]" />
                </td>
                <td className="px-5 py-3.5">
                  <div className="ml-auto flex justify-end gap-3">
                    <div className="h-3 w-14 rounded-full bg-[#E5E7EB]" />
                    <div className="h-3 w-12 rounded-full bg-[#F3F4F6]" />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] px-5 py-3.5"
        aria-hidden="true"
      >
        <div className="h-3 w-40 rounded-full bg-[#F3F4F6]" />
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-[#F3F4F6]" />
          <div className="h-8 w-8 rounded-lg bg-[#E5E7EB]" />
          <div className="h-8 w-8 rounded-lg bg-[#F3F4F6]" />
        </div>
      </div>
    </div>
  );
}

export function OrdersPage({ searchQuery }: OrdersPageProps) {
  const { user } = useAuth();
  const {
    orders,
    isHydratingFromSupabase,
    settings,
    activeCashierShift,
    shiftCalibrations,
    cancelOrder,
  } = useStore();
  const [activeTab, setActiveTab] = useState<'history' | 'calibration'>('history');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | OrderType>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [printing, setPrinting] = useState(false);

  // Order cancellation confirmation dialog state
  const [cancellingOrder, setCancellingOrder] = useState<OrderRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  const [feedbackMsg, setFeedbackMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const combinedSearch = (localSearch || searchQuery).trim().toLowerCase();

  useEffect(() => {
    setCurrentPage(1);
  }, [combinedSearch, statusFilter, paymentFilter, typeFilter]);

  const activeShiftCalibrationCount = useMemo(() => {
    if (!activeCashierShift) return 0;
    return shiftCalibrations.filter((c) => c.shift_id === activeCashierShift.id).length;
  }, [activeCashierShift, shiftCalibrations]);

  const filteredOrders = useMemo(() => {
    const q = combinedSearch;
    return orders.filter((order) => {
      const normalizedStatus = normalizeOrderStatus(order.status, order.notes);
      const matchesStatus = statusFilter === 'all' || normalizedStatus === statusFilter;
      const matchesPayment = paymentFilter === 'all' || order.payment_method === paymentFilter;
      const matchesType = typeFilter === 'all' || order.order_type === typeFilter;
      const matchesSearch =
        !q ||
        order.order_number.toLowerCase().includes(q) ||
        (order.customer_name ?? '').toLowerCase().includes(q) ||
        order.cashier_name.toLowerCase().includes(q) ||
        order.items.some((item) => item.menu_name.toLowerCase().includes(q));
      return matchesStatus && matchesPayment && matchesType && matchesSearch;
    });
  }, [orders, statusFilter, paymentFilter, typeFilter, combinedSearch]);

  const paginatedOrders = useMemo(
    () => paginateItems(filteredOrders, currentPage, pageSize),
    [filteredOrders, currentPage, pageSize]
  );

  const ordersListViewState = resolveOrdersListViewState({
    isHydrating: isHydratingFromSupabase,
    totalOrders: orders.length,
    visibleCount: paginatedOrders.items.length,
  });

  const paymentLabel = (method: OrderRecord['payment_method']) =>
    method === 'qris' ? 'QRIS' : method === 'debit' ? 'Debit' : 'Tunai';

  const typeLabel = (type: OrderRecord['order_type']) =>
    type === 'dine_in' ? 'Dine-in' : type === 'takeaway' ? 'Takeaway' : 'Delivery';

  const userCanCancelOrders = user ? canCancelOrders(user.role) : false;

  const showFeedback = (type: 'success' | 'error', text: string, durationMs = 5500) => {
    setFeedbackMsg({ type, text });
    window.setTimeout(() => {
      setFeedbackMsg((prev) => (prev?.text === text ? null : prev));
    }, durationMs);
  };

  const handleConfirmCancelOrder = async () => {
    if (!cancellingOrder || !user || !userCanCancelOrders) return;
    setCancelBusy(true);
    const orderNumber = cancellingOrder.order_number;
    const res = await cancelOrder({
      orderId: cancellingOrder.id,
      reason: cancelReason,
      cancelledByName: user.full_name,
      cancelledByRole: user.role,
    });
    setCancelBusy(false);
    setCancellingOrder(null);
    setCancelReason('');
    if (!res.ok) {
      showFeedback('error', res.error || `Gagal membatalkan pesanan ${orderNumber}.`, 7000);
      return;
    }
    if (selectedOrder?.id === cancellingOrder.id) {
      setSelectedOrder((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
    }
    showFeedback(
      'success',
      `Pesanan ${orderNumber} berhasil dibatalkan dan stok/poin/voucher terkait telah dipulihkan.`
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#1A2E26]">
            {activeTab === 'history' ? 'Pesanan & Riwayat Transaksi' : 'Kalibrasi Pembukaan Shift'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <ModuleRefreshButton />
          {activeTab === 'history' && (
            <>
              <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-1">
              {[
                { id: 'all' as const, label: 'Semua' },
                { id: 'completed' as const, label: 'Selesai' },
                { id: 'draft' as const, label: 'Draft' },
                { id: 'cancelled' as const, label: 'Batal' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-[#E6F5EE] text-[#109A58]'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <ExcelImportModal
              mode="orders"
              testId="import-orders-excel"
              onImported={(msg) => {
                showFeedback('success', msg, 6000);
              }}
            />

            <PeriodicExcelExport
              moduleTitle="Pesanan"
              description="Tarik ringkasan penjualan, daftar transaksi, dan detail item per periode."
              testId="export-orders-excel"
              buildExport={({ startDate, endDate }) =>
                buildOrdersExcelData({
                  orders,
                  startDate,
                  endDate,
                  statusFilter,
                  shopName: settings.shopName,
                })
              }
            />
            </>
          )}
        </div>
      </div>

      {/* Primary Module Tabs: Riwayat Pesanan vs Kalibrasi Shift */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-1.5">
        <div
          role="tablist"
          aria-label="Tab Riwayat Pesanan dan Kalibrasi Shift"
          className="inline-flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            data-testid="orders-tab-history"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'history'
                ? 'bg-[#109A58] text-white shadow-xs'
                : 'text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]'
            }`}
          >
            <ReceiptText className="h-3.5 w-3.5" />
            <span>Riwayat Pesanan</span>
          </button>
          <button
            type="button"
            role="tab"
            data-testid="orders-tab-calibration"
            aria-selected={activeTab === 'calibration'}
            onClick={() => setActiveTab('calibration')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'calibration'
                ? 'bg-[#109A58] text-white shadow-xs'
                : 'text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              Kalibrasi Shift
              {activeCashierShift ? ` (${activeShiftCalibrationCount})` : ''}
            </span>
          </button>
        </div>

        {activeCashierShift && (
          <div className="px-2 text-[11px] font-medium text-[#6B7280] tabular-nums">
            Shift aktif:{' '}
            <strong className="font-mono text-[#1A2E26]">{activeCashierShift.shift_number}</strong>
            {' · '}
            <span
              className={
                activeShiftCalibrationCount > 0
                  ? 'font-semibold text-[#109A58]'
                  : 'font-semibold text-[#D97706]'
              }
            >
              {activeShiftCalibrationCount > 0
                ? `${activeShiftCalibrationCount}x kalibrasi tercatat`
                : 'Belum dikalibrasi'}
            </span>
          </div>
        )}
      </div>

      {activeTab === 'history' && activeCashierShift && activeShiftCalibrationCount === 0 && (
        <div
          data-testid="orders-uncalibrated-shift-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/35 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
        >
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              Shift aktif <strong className="font-mono">{activeCashierShift.shift_number}</strong>{' '}
              belum mencatat kalibrasi takaran kopi pembukaan shift.
            </span>
          </div>
          <button
            type="button"
            data-testid="orders-go-calibration-btn"
            onClick={() => setActiveTab('calibration')}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#D97706] px-3.5 text-[11px] font-semibold text-white hover:bg-[#B45309] whitespace-nowrap"
          >
            <span>Mulai Kalibrasi Shift</span>
          </button>
        </div>
      )}

      {activeTab === 'calibration' ? (
        <ShiftCalibrationPanel />
      ) : (
        <>

      {feedbackMsg && (
        <div
          role={feedbackMsg.type === 'error' ? 'alert' : 'status'}
          data-testid="orders-feedback-banner"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedbackMsg.type === 'error'
              ? 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#DC2626]'
              : 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedbackMsg.type === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedbackMsg.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            aria-label="Tutup pesan status pesanan"
            className={
              feedbackMsg.type === 'error'
                ? 'text-[#DC2626] hover:text-[#B91C1C]'
                : 'text-[#109A58] hover:text-[#0D8A4E]'
            }
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF]">
        {/* Inline Search & Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="search"
              data-testid="orders-search-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Cari no. order, pelanggan, kasir, menu..."
              aria-label="Cari riwayat pesanan"
              className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-xs text-[#1A2E26] placeholder:text-[#6B7280] focus:border-[#109A58] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SearchableSelect
              aria-label="Filter metode pembayaran"
              data-testid="orders-payment-filter"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as 'all' | PaymentMethod)}
              className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              <option value="all">Semua Pembayaran</option>
              <option value="cash">Tunai</option>
              <option value="qris">QRIS</option>
              <option value="debit">Kartu Debit</option>
            </SearchableSelect>

            <SearchableSelect
              aria-label="Filter tipe pesanan"
              data-testid="orders-type-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | OrderType)}
              className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              <option value="all">Semua Tipe</option>
              <option value="dine_in">Dine-in</option>
              <option value="takeaway">Takeaway</option>
              <option value="delivery">Delivery</option>
            </SearchableSelect>

            {(localSearch || paymentFilter !== 'all' || typeFilter !== 'all' || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setLocalSearch('');
                  setPaymentFilter('all');
                  setTypeFilter('all');
                  setStatusFilter('all');
                }}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
              >
                <X className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {ordersListViewState === 'skeleton' && <OrdersLoadingSkeleton />}

        {(ordersListViewState === 'empty' || ordersListViewState === 'filtered-empty') && (
          <div
            data-testid="orders-empty-state"
            className="flex flex-col items-center justify-center px-4 py-14 text-center"
          >
            <ReceiptText className="h-9 w-9 text-[#6B7280]/50" />
            <p className="mt-3 text-sm font-semibold text-[#1A2E26]">
              {ordersListViewState === 'filtered-empty'
                ? 'Tidak ada pesanan yang sesuai filter'
                : 'Belum ada pesanan'}
            </p>
            <p className="mt-1 text-xs text-[#6B7280]">
              {ordersListViewState === 'filtered-empty'
                ? 'Coba ubah kata kunci atau reset filter untuk melihat semua pesanan.'
                : 'Pesanan yang selesai checkout akan muncul di sini.'}
            </p>
          </div>
        )}

        {ordersListViewState === 'list' && (
          <>
          {/* Mobile Card List */}
          <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="orders-mobile-list">
            {paginatedOrders.items.map((order) => {
              const normalizedStatus = normalizeOrderStatus(order.status, order.notes);
              const isCancelled = normalizedStatus === 'cancelled';
              return (
                <div key={order.id} className="space-y-2.5 px-4 py-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#1A2E26]">
                          {order.order_number}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            normalizedStatus === 'completed'
                              ? 'text-[#109A58]'
                              : isCancelled
                                ? 'text-[#EF4444]'
                                : 'text-[#F59E0B]'
                          }`}
                        >
                          {normalizedStatus === 'completed'
                            ? 'Selesai'
                            : isCancelled
                              ? 'Dibatalkan'
                              : 'Draft'}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#1A2E26]">
                        <span className="font-medium">{order.customer_name || 'Walk-in Guest'}</span>
                        <span className="text-[#6B7280]"> · {typeLabel(order.order_type)}</span>
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-sm font-bold tabular-nums ${
                        isCancelled ? 'text-[#9CA3AF] line-through' : 'text-[#1A2E26]'
                      }`}
                    >
                      {formatRupiah(order.total_amount)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#6B7280] tabular-nums">
                    <span>{formatDateTime(order.created_at)}</span>
                    <span>·</span>
                    <span>{paymentLabel(order.payment_method)}</span>
                    <span>·</span>
                    <span>{order.cashier_name}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(order)}
                      className="inline-flex h-9 items-center rounded-lg border border-[#109A58]/30 bg-[#E6F5EE] px-3 text-xs font-semibold text-[#109A58]"
                    >
                      Lihat Struk
                    </button>
                    {userCanCancelOrders && !isCancelled && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancellingOrder(order);
                          setCancelReason('');
                        }}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#FECACA] px-3 text-xs font-semibold text-[#EF4444]"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        <span>Batalkan</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/60 text-xs font-semibold text-[#6B7280]">
                  <th className="px-5 py-3.5">No. Order</th>
                  <th className="px-5 py-3.5">Waktu</th>
                  <th className="px-5 py-3.5">Pelanggan / Tipe</th>
                  <th className="px-5 py-3.5">Kasir</th>
                  <th className="px-5 py-3.5">Pembayaran</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Total</th>
                  <th className="px-5 py-3.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {paginatedOrders.items.map((order) => {
                  const normalizedStatus = normalizeOrderStatus(order.status, order.notes);
                  const isCancelled = normalizedStatus === 'cancelled';
                  return (
                    <tr key={order.id} className="hover:bg-[#F4F6F5]/50">
                      <td className="px-5 py-3.5 font-mono text-xs font-semibold text-[#1A2E26]">
                        {order.order_number}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#6B7280] tabular-nums">
                        {formatDateTime(order.created_at)}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#1A2E26]">
                        <span className="font-medium">{order.customer_name || 'Walk-in Guest'}</span>
                        <span className="ml-1.5 text-[#6B7280]">
                          · {typeLabel(order.order_type)}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#6B7280]">{order.cashier_name}</td>
                      <td className="px-5 py-3.5 text-xs text-[#1A2E26]">
                        {paymentLabel(order.payment_method)}
                      </td>
                      <td className="px-5 py-3.5 text-xs font-semibold">
                        <span
                          className={
                            normalizedStatus === 'completed'
                              ? 'text-[#109A58]'
                              : isCancelled
                                ? 'text-[#EF4444]'
                                : 'text-[#F59E0B]'
                          }
                        >
                          {normalizedStatus === 'completed'
                            ? 'Selesai'
                            : isCancelled
                              ? 'Dibatalkan'
                              : 'Draft'}
                        </span>
                      </td>
                      <td
                        className={`px-5 py-3.5 text-right text-xs font-bold tabular-nums ${
                          isCancelled
                            ? 'text-[#9CA3AF] line-through'
                            : 'text-[#1A2E26]'
                        }`}
                      >
                        {formatRupiah(order.total_amount)}
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(order)}
                            className="text-xs font-semibold text-[#109A58] hover:underline"
                          >
                            Lihat Struk
                          </button>
                          {userCanCancelOrders && !isCancelled && (
                            <button
                              type="button"
                              data-testid={`cancel-order-btn-${order.id}`}
                              onClick={() => {
                                setCancellingOrder(order);
                                setCancelReason('');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#EF4444] hover:underline"
                            >
                              <Ban className="h-3 w-3" />
                              <span>Batalkan</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <DataTablePagination
            currentPage={paginatedOrders.currentPage}
            totalPages={paginatedOrders.totalPages}
            totalItems={paginatedOrders.totalItems}
            startIndex={paginatedOrders.startIndex}
            endIndex={paginatedOrders.endIndex}
            pageSize={paginatedOrders.pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            itemLabel="pesanan"
          />
          </>
        )}
      </div>

      {/* Order Detail Modal with Custom Thermal Receipt & Print */}
      {selectedOrder && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label={`Detail Struk ${selectedOrder.order_number}`}
            data-testid="order-receipt-modal"
          >
            <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3.5">
              <div>
                <h2 className="text-base font-semibold text-[#1A2E26]">
                  Struk {selectedOrder.order_number}
                </h2>
                <p className="text-xs text-[#6B7280]">
                  {formatDateTime(selectedOrder.created_at)} · {selectedOrder.table_number}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Tutup detail struk"
                className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F4F6F5]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 max-h-[56vh] overflow-y-auto rounded-xl bg-[#F4F6F5] p-4">
              <PrintableReceipt settings={settings} order={selectedOrder} />
            </div>

            <PrintTargetPortal>
              <PrintableReceipt settings={settings} order={selectedOrder} isPrintTarget />
            </PrintTargetPortal>

            {printMsg && (
              <div
                role="status"
                className={`mt-3 rounded-xl border px-3 py-2 text-[11px] ${
                  printMsg.ok
                    ? 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
                    : 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#B45309]'
                }`}
              >
                <p>{printMsg.text}</p>
                {!printMsg.ok && (
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="mt-1 font-semibold underline"
                  >
                    Cetak via Driver Browser
                  </button>
                )}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              {isOrderCancelled(selectedOrder) ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#FEF2F2] px-3 py-1 text-xs font-semibold text-[#DC2626]">
                    Status: Dibatalkan (Tidak Masuk Penghasilan)
                  </span>
                </div>
              ) : userCanCancelOrders ? (
                <button
                  type="button"
                  data-testid="modal-cancel-order-btn"
                  onClick={() => {
                    setCancellingOrder(selectedOrder);
                    setCancelReason('');
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#FCA5A5] bg-[#FEF2F2] px-4 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
                >
                  <Ban className="h-3.5 w-3.5" />
                  <span>Batalkan Pesanan</span>
                </button>
              ) : (
                <span
                  data-testid="cashier-cancel-restricted-note"
                  className="text-[11px] font-medium text-[#6B7280]"
                >
                  Pembatalan transaksi hanya dapat dilakukan oleh Manager/Owner.
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOrder(null);
                    setPrintMsg(null);
                  }}
                  className="h-10 rounded-full border border-[#E5E7EB] px-4 text-xs font-semibold text-[#6B7280] hover:text-[#1A2E26]"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={printing}
                  onClick={async () => {
                    setPrinting(true);
                    const res = await printOrderReceipt(settings, selectedOrder);
                    setPrinting(false);
                    setPrintMsg({ ok: res.ok, text: res.message });
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50"
                >
                  <Printer className="h-4 w-4" />
                  <span>{printing ? 'Mencetak...' : 'Cetak Struk'}</span>
                </button>
              </div>
            </div>
          </div>
          </div>
        </ModalPortal>
      )}

      {/* Order Cancellation Confirmation Notice */}
      <ConfirmDialog
        open={Boolean(cancellingOrder)}
        variant="danger"
        title="Konfirmasi Pembatalan Pesanan"
        description={
          cancellingOrder && (
            <div className="space-y-3">
              <p>
                Anda akan membatalkan pesanan{' '}
                <strong className="font-mono text-[#1A2E26]">
                  {cancellingOrder.order_number}
                </strong>{' '}
                senilai{' '}
                <strong className="text-[#1A2E26]">
                  {formatRupiah(cancellingOrder.total_amount)}
                </strong>
                . Status pesanan akan berubah menjadi <strong>Dibatalkan</strong> dan tercatat untuk
                Owner &amp; Manager.
              </p>
              <div>
                <label
                  htmlFor="cancel-order-reason"
                  className="block text-[11px] font-semibold text-[#1A2E26]"
                >
                  Alasan Pembatalan (Opsional)
                </label>
                <input
                  id="cancel-order-reason"
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Contoh: Pelanggan ganti menu / salah input item"
                  className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#EF4444] focus:outline-none"
                />
              </div>
            </div>
          )
        }
        confirmLabel="Ya, Batalkan Pesanan"
        cancelLabel="Kembali"
        isBusy={cancelBusy}
        onCancel={() => {
          setCancellingOrder(null);
          setCancelReason('');
        }}
        onConfirm={handleConfirmCancelOrder}
      />
        </>
      )}
    </div>
  );
}
