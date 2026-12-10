import React, { useMemo, useState } from 'react';
import { Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import type {
  ExpenseCategoryId,
  ExpenseFundingSource,
  ExpensePayeeType,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  ExpensePaymentTerm,
  FinanceIncomeCategoryId,
  FinanceIncomeRecord,
  PurchaseChannel,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../../types';
import { EXPENSE_CATEGORIES } from '../../utils/expenseCategories';
import {
  EXPENSE_FUNDING_SOURCES,
  buildDueDateOffset,
  resolvePurchasePayeeType,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
  resolvePurchasePaymentTerm,
} from '../../utils/expenseTempo';
import { FINANCE_INCOME_CATEGORIES } from '../../utils/financeAnalytics';
import { formatRupiah } from '../../utils/format';
import { MARKETPLACE_PLATFORMS } from '../../utils/purchaseCalculations';
import { ModalPortal } from '../common/ModalPortal';
import { SearchableSelect } from '../common/SearchableSelect';

const PAYMENT_METHODS: Array<{ id: ExpensePaymentMethod; label: string }> = [
  { id: 'transfer', label: 'Transfer Bank' },
  { id: 'cash', label: 'Tunai / Kas Kedai' },
  { id: 'qris', label: 'QRIS' },
  { id: 'debit', label: 'Kartu Debit / EDC' },
];

function isoToDateInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function mergeDateInputWithOriginalTime(dateStr: string, originalIso: string): string {
  if (!dateStr) return originalIso;
  const orig = new Date(originalIso);
  const hh = Number.isNaN(orig.getTime()) ? '12' : String(orig.getHours()).padStart(2, '0');
  const mm = Number.isNaN(orig.getTime()) ? '00' : String(orig.getMinutes()).padStart(2, '0');
  const ss = Number.isNaN(orig.getTime()) ? '00' : String(orig.getSeconds()).padStart(2, '0');
  const parsed = new Date(`${dateStr}T${hh}:${mm}:${ss}`);
  return Number.isNaN(parsed.getTime()) ? originalIso : parsed.toISOString();
}

interface EditablePurchaseLine {
  rowKey: string;
  inventory_item_id: string | null;
  item_name: string;
  quantity: string;
  unit: string;
  unit_price: string;
  item_discount: string;
  package_count?: number;
  package_size?: number;
  package_label?: string;
  stock_unit?: string;
  stock_conversion_factor?: number;
  skip_inventory_sync?: boolean;
}

export interface EditPurchaseModalProps {
  purchase: PurchaseRecord;
  actorName: string;
  payerSuggestions?: string[];
  onClose: () => void;
  onSave: (patch: {
    expense_category: ExpenseCategoryId;
    supplier_name: string;
    invoice_number: string;
    purchase_date: string;
    payment_method: ExpensePaymentMethod;
    payment_source?: ExpenseFundingSource;
    paid_by_name?: string;
    purchase_channel?: PurchaseChannel;
    marketplace_name?: string;
    marketplace_voucher_discount?: number;
    shipping_cost?: number;
    service_fee?: number;
    payee_type?: ExpensePayeeType;
    payment_term?: ExpensePaymentTerm;
    payment_status?: ExpensePaymentStatus;
    due_date?: string;
    notes?: string;
    items: PurchaseItemRecord[];
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function EditPurchaseModal({
  purchase,
  actorName,
  payerSuggestions = [],
  onClose,
  onSave,
}: EditPurchaseModalProps) {
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategoryId>(
    purchase.expense_category
  );
  const [purchaseDate, setPurchaseDate] = useState<string>(() =>
    isoToDateInput(purchase.purchase_date)
  );
  const [invoiceNumber, setInvoiceNumber] = useState<string>(purchase.invoice_number);
  const [payeeType, setPayeeType] = useState<ExpensePayeeType>(() =>
    resolvePurchasePayeeType(purchase)
  );
  const [supplierName, setSupplierName] = useState<string>(purchase.supplier_name);
  const [paymentTerm, setPaymentTerm] = useState<ExpensePaymentTerm>(() =>
    resolvePurchasePaymentTerm(purchase)
  );
  const [paymentStatus, setPaymentStatus] = useState<ExpensePaymentStatus>(() =>
    resolvePurchasePaymentStatus(purchase)
  );
  const [paymentSource, setPaymentSource] = useState<ExpenseFundingSource>(() =>
    resolvePurchasePaymentSource(purchase)
  );
  const [paidByName, setPaidByName] = useState<string>(purchase.paid_by_name ?? '');
  const [dueDate, setDueDate] = useState<string>(
    purchase.due_date ? purchase.due_date.slice(0, 10) : buildDueDateOffset(14)
  );
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>(
    purchase.payment_method ?? 'transfer'
  );
  const [purchaseChannel, setPurchaseChannel] = useState<PurchaseChannel>(
    purchase.purchase_channel ?? 'offline'
  );
  const [marketplaceName, setMarketplaceName] = useState<string>(
    purchase.marketplace_name ?? MARKETPLACE_PLATFORMS[0]
  );
  const [voucherDiscount, setVoucherDiscount] = useState<string>(
    purchase.marketplace_voucher_discount ? String(purchase.marketplace_voucher_discount) : ''
  );
  const [shippingCost, setShippingCost] = useState<string>(
    purchase.shipping_cost ? String(purchase.shipping_cost) : ''
  );
  const [serviceFee, setServiceFee] = useState<string>(
    purchase.service_fee ? String(purchase.service_fee) : ''
  );
  const [notes, setNotes] = useState<string>(purchase.notes ?? '');
  const [lines, setLines] = useState<EditablePurchaseLine[]>(() =>
    purchase.items.map((item, idx) => ({
      rowKey: `edit-line-${idx}-${item.inventory_item_id ?? 'custom'}`,
      inventory_item_id: item.inventory_item_id,
      item_name: item.item_name,
      quantity: String(item.quantity),
      unit: item.unit,
      unit_price: String(item.unit_price),
      item_discount: item.item_discount ? String(item.item_discount) : '',
      package_count: item.package_count,
      package_size: item.package_size,
      package_label: item.package_label,
      stock_unit: item.stock_unit,
      stock_conversion_factor: item.stock_conversion_factor,
      skip_inventory_sync: item.skip_inventory_sync,
    }))
  );

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totals = useMemo(() => {
    let grossSubtotal = 0;
    let totalItemDiscount = 0;
    for (const line of lines) {
      const qty = Math.max(0, Number(line.quantity) || 0);
      const price = Math.max(0, Number(line.unit_price) || 0);
      const disc = Math.max(0, Number(line.item_discount) || 0);
      const lineGross = Math.round(qty * price);
      grossSubtotal += lineGross;
      totalItemDiscount += Math.min(disc, lineGross);
    }
    const voucher = Math.max(0, Math.round(Number(voucherDiscount) || 0));
    const shipping = Math.max(0, Math.round(Number(shippingCost) || 0));
    const fee = Math.max(0, Math.round(Number(serviceFee) || 0));
    const netTotal = Math.max(0, grossSubtotal - totalItemDiscount - voucher + shipping + fee);
    return { grossSubtotal, totalItemDiscount, voucher, shipping, fee, netTotal };
  }, [lines, voucherDiscount, shippingCost, serviceFee]);

  const handleUpdateLine = (
    rowKey: string,
    field: 'item_name' | 'quantity' | 'unit' | 'unit_price' | 'item_discount',
    value: string
  ) => {
    setLines((prev) =>
      prev.map((l) => (l.rowKey === rowKey ? { ...l, [field]: value } : l))
    );
  };

  const handleAddLine = () => {
    setLines((prev) => [
      ...prev,
      {
        rowKey: `edit-line-${Date.now()}-${prev.length + 1}`,
        inventory_item_id: null,
        item_name: '',
        quantity: '1',
        unit: 'pcs',
        unit_price: '',
        item_discount: '',
        skip_inventory_sync: true,
      },
    ]);
  };

  const handleRemoveLine = (rowKey: string) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((l) => l.rowKey !== rowKey));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierName.trim()) {
      setErrorMsg('Nama supplier / pihak penerima wajib diisi.');
      return;
    }
    if (!invoiceNumber.trim()) {
      setErrorMsg('Nomor nota / invoice wajib diisi.');
      return;
    }

    const parsedItems: PurchaseItemRecord[] = [];
    for (const line of lines) {
      const qty = Number(line.quantity);
      const unitPrice = Number(line.unit_price);
      const itemDisc = Math.max(0, Math.round(Number(line.item_discount) || 0));
      if (!line.item_name.trim() || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
        setErrorMsg('Pastikan setiap baris item memiliki nama, jumlah (> 0), dan harga satuan valid.');
        return;
      }
      const grossLine = Math.round(qty * unitPrice);
      const clampedDisc = Math.min(itemDisc, grossLine);
      const netLine = Math.max(0, grossLine - clampedDisc);
      const effectiveUnitPrice = qty > 0 ? Math.round((netLine / qty) * 100) / 100 : unitPrice;
      const convFactor =
        typeof line.stock_conversion_factor === 'number' && line.stock_conversion_factor > 0
          ? line.stock_conversion_factor
          : undefined;
      const convertedStockQty =
        convFactor && line.stock_unit
          ? Math.round(qty * convFactor * 100) / 100
          : undefined;
      const convertedStockUnitPrice =
        convertedStockQty && convertedStockQty > 0
          ? Math.round((netLine / convertedStockQty) * 100) / 100
          : undefined;
      parsedItems.push({
        inventory_item_id: line.inventory_item_id,
        item_name: line.item_name.trim(),
        quantity: qty,
        unit: line.unit.trim() || 'pcs',
        unit_price: effectiveUnitPrice,
        invoice_line_price: grossLine,
        item_discount: clampedDisc,
        net_line_total: netLine,
        package_count: line.package_count,
        package_size: line.package_size,
        package_label: line.package_label,
        stock_unit: line.stock_unit,
        stock_conversion_factor: convFactor,
        stock_quantity: convertedStockQty,
        stock_unit_price: convertedStockUnitPrice,
        ...(line.skip_inventory_sync && !line.inventory_item_id
          ? { skip_inventory_sync: true }
          : {}),
      });
    }

    setSaving(true);
    setErrorMsg(null);
    const res = await onSave({
      expense_category: expenseCategory,
      supplier_name: supplierName.trim(),
      invoice_number: invoiceNumber.trim(),
      purchase_date: mergeDateInputWithOriginalTime(purchaseDate, purchase.purchase_date),
      payment_method: paymentMethod,
      payment_source: paymentSource,
      paid_by_name: paidByName.trim(),
      purchase_channel: purchaseChannel,
      marketplace_name: purchaseChannel === 'marketplace' ? marketplaceName : undefined,
      marketplace_voucher_discount: Math.max(0, Math.round(Number(voucherDiscount) || 0)),
      shipping_cost: Math.max(0, Math.round(Number(shippingCost) || 0)),
      service_fee: Math.max(0, Math.round(Number(serviceFee) || 0)),
      payee_type: payeeType,
      payment_term: paymentTerm,
      payment_status: paymentStatus,
      due_date: paymentTerm === 'tempo' ? dueDate || undefined : undefined,
      notes: notes.trim(),
      items: parsedItems,
    });
    setSaving(false);

    if (!res.ok) {
      setErrorMsg(res.error ?? 'Gagal menyimpan perubahan data pengeluaran.');
      return;
    }
    onClose();
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-label={`Edit Pengeluaran ${purchase.invoice_number}`}
        data-testid="edit-purchase-modal"
      >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E5E7EB] px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
              <Pencil className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#1A2E26]">
                Edit Data Pengeluaran / Pembelian
              </h2>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Khusus Owner · Perubahan otomatis dicatat ke Log Aktivitas atas nama{' '}
                <strong className="text-[#1A2E26]">{actorName}</strong>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Tutup dialog edit pengeluaran"
            className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
            >
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-po-category" className="block text-xs font-semibold text-[#1A2E26]">
                Kategori Pengeluaran
              </label>
              <SearchableSelect
                id="edit-po-category"
                data-testid="edit-purchase-category"
                value={expenseCategory}
                onChange={(e) => setExpenseCategory(e.target.value as ExpenseCategoryId)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="edit-po-date" className="block text-xs font-semibold text-[#1A2E26]">
                Tanggal Transaksi
              </label>
              <input
                id="edit-po-date"
                data-testid="edit-purchase-date"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="edit-po-invoice" className="block text-xs font-semibold text-[#1A2E26]">
                No. Nota / Invoice *
              </label>
              <input
                id="edit-po-invoice"
                data-testid="edit-purchase-invoice"
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 font-mono text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="edit-po-payee-type" className="block text-xs font-semibold text-[#1A2E26]">
                Tipe Pihak Penerima
              </label>
              <SearchableSelect
                id="edit-po-payee-type"
                data-testid="edit-purchase-payee-type"
                value={payeeType}
                onChange={(e) => setPayeeType(e.target.value as ExpensePayeeType)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="supplier">Supplier / Vendor</option>
                <option value="individual">Perorangan</option>
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="edit-po-supplier" className="block text-xs font-semibold text-[#1A2E26]">
                {payeeType === 'individual' ? 'Nama Perorangan *' : 'Nama Supplier / Vendor *'}
              </label>
              <input
                id="edit-po-supplier"
                data-testid="edit-purchase-supplier"
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="edit-po-term" className="block text-xs font-semibold text-[#1A2E26]">
                Sistem Pembayaran
              </label>
              <SearchableSelect
                id="edit-po-term"
                data-testid="edit-purchase-payment-term"
                value={paymentTerm}
                onChange={(e) => {
                  const next = e.target.value as ExpensePaymentTerm;
                  setPaymentTerm(next);
                  if (next === 'cash_immediate') setPaymentStatus('paid');
                }}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="cash_immediate">Langsung Lunas</option>
                <option value="tempo">Pembayaran Tempo (Hutang)</option>
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="edit-po-status" className="block text-xs font-semibold text-[#1A2E26]">
                Status Pembayaran
              </label>
              <SearchableSelect
                id="edit-po-status"
                data-testid="edit-purchase-payment-status"
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as ExpensePaymentStatus)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="paid">Sudah Dibayar</option>
                <option value="unpaid">Belum Dibayar</option>
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="edit-po-source" className="block text-xs font-semibold text-[#1A2E26]">
                Sumber Pembayaran / Dana
              </label>
              <SearchableSelect
                id="edit-po-source"
                data-testid="edit-purchase-payment-source"
                value={paymentSource}
                onChange={(e) => setPaymentSource(e.target.value as ExpenseFundingSource)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                {EXPENSE_FUNDING_SOURCES.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="edit-po-paid-by" className="block text-xs font-semibold text-[#1A2E26]">
                Dibayarkan Oleh
              </label>
              <input
                id="edit-po-paid-by"
                data-testid="edit-purchase-paid-by"
                type="text"
                list="edit-po-payer-suggestions"
                value={paidByName}
                onChange={(e) => setPaidByName(e.target.value)}
                placeholder="Nama pembayar, misal: Owner / Kasir"
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
              {payerSuggestions.length > 0 && (
                <datalist id="edit-po-payer-suggestions">
                  {Array.from(new Set(payerSuggestions.filter(Boolean))).map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              )}
            </div>

            {paymentTerm === 'tempo' ? (
              <div>
                <label htmlFor="edit-po-due" className="block text-xs font-semibold text-[#1A2E26]">
                  Tanggal Jatuh Tempo
                </label>
                <input
                  id="edit-po-due"
                  data-testid="edit-purchase-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                />
              </div>
            ) : null}

            <div>
              <label htmlFor="edit-po-payment" className="block text-xs font-semibold text-[#1A2E26]">
                Metode Pembayaran
              </label>
              <SearchableSelect
                id="edit-po-payment"
                data-testid="edit-purchase-payment"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as ExpensePaymentMethod)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="edit-po-channel" className="block text-xs font-semibold text-[#1A2E26]">
                Saluran Pembelian
              </label>
              <div className="mt-1 flex gap-2">
                <SearchableSelect
                  id="edit-po-channel"
                  value={purchaseChannel}
                  onChange={(e) => setPurchaseChannel(e.target.value as PurchaseChannel)}
                  className="h-10 flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                >
                  <option value="offline">Supplier / Offline</option>
                  <option value="marketplace">Marketplace</option>
                </SearchableSelect>
                {purchaseChannel === 'marketplace' && (
                  <SearchableSelect
                    aria-label="Nama Marketplace"
                    value={marketplaceName}
                    onChange={(e) => setMarketplaceName(e.target.value)}
                    className="h-10 flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  >
                    {MARKETPLACE_PLATFORMS.map((mp) => (
                      <option key={mp} value={mp}>
                        {mp}
                      </option>
                    ))}
                  </SearchableSelect>
                )}
              </div>
            </div>
          </div>

          {/* Line items */}
          <div className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[#1A2E26]">
                Rincian Item / Biaya ({lines.length})
              </p>
              <button
                type="button"
                onClick={handleAddLine}
                className="inline-flex items-center gap-1 rounded-lg border border-[#109A58]/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#109A58] hover:bg-[#E6F5EE]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Baris</span>
              </button>
            </div>

            <div className="space-y-2">
              {lines.map((line, idx) => (
                <div
                  key={line.rowKey}
                  className="grid grid-cols-12 gap-2 rounded-xl border border-[#E5E7EB] bg-white p-2.5"
                >
                  <div className="col-span-12 sm:col-span-4">
                    <label className="block text-[10px] font-semibold text-[#6B7280]">
                      Nama Item / Biaya
                    </label>
                    <input
                      type="text"
                      data-testid={`edit-purchase-line-name-${idx}`}
                      value={line.item_name}
                      onChange={(e) => handleUpdateLine(line.rowKey, 'item_name', e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <label className="block text-[10px] font-semibold text-[#6B7280]">Jumlah</label>
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      data-testid={`edit-purchase-line-qty-${idx}`}
                      value={line.quantity}
                      onChange={(e) => handleUpdateLine(line.rowKey, 'quantity', e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-2 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <label className="block text-[10px] font-semibold text-[#6B7280]">Satuan</label>
                    <input
                      type="text"
                      value={line.unit}
                      onChange={(e) => handleUpdateLine(line.rowKey, 'unit', e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-2 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    <label className="block text-[10px] font-semibold text-[#6B7280]">
                      Harga / Satuan (Rp)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      data-testid={`edit-purchase-line-price-${idx}`}
                      value={line.unit_price}
                      onChange={(e) => handleUpdateLine(line.rowKey, 'unit_price', e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-2 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-12 flex items-end justify-end sm:col-span-1">
                    <button
                      type="button"
                      disabled={lines.length <= 1}
                      onClick={() => handleRemoveLine(line.rowKey)}
                      aria-label={`Hapus baris item ${line.item_name || idx + 1}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-[#FEF2F2] hover:text-[#EF4444] disabled:opacity-35"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Discounts & extra fees */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="edit-po-voucher" className="block text-[11px] font-semibold text-[#1A2E26]">
                Diskon Nota / Voucher (Rp)
              </label>
              <input
                id="edit-po-voucher"
                type="number"
                min={0}
                value={voucherDiscount}
                onChange={(e) => setVoucherDiscount(e.target.value)}
                placeholder="0"
                className="mt-1 h-9 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="edit-po-shipping" className="block text-[11px] font-semibold text-[#1A2E26]">
                Ongkos Kirim (Rp)
              </label>
              <input
                id="edit-po-shipping"
                type="number"
                min={0}
                value={shippingCost}
                onChange={(e) => setShippingCost(e.target.value)}
                placeholder="0"
                className="mt-1 h-9 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="edit-po-fee" className="block text-[11px] font-semibold text-[#1A2E26]">
                Biaya Layanan / Admin (Rp)
              </label>
              <input
                id="edit-po-fee"
                type="number"
                min={0}
                value={serviceFee}
                onChange={(e) => setServiceFee(e.target.value)}
                placeholder="0"
                className="mt-1 h-9 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="edit-po-notes" className="block text-xs font-semibold text-[#1A2E26]">
              Catatan Tambahan
            </label>
            <input
              id="edit-po-notes"
              data-testid="edit-purchase-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan revisi atau keterangan transaksi..."
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#109A58]/25 bg-[#E6F5EE]/50 px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-[#065F46]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#109A58]" />
              <span>Selisih qty &amp; harga item inventori akan disinkronkan otomatis.</span>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium text-[#065F46]">Total Netto Baru</p>
              <p
                data-testid="edit-purchase-net-total"
                className="text-base font-bold text-[#109A58] tabular-nums"
              >
                {formatRupiah(totals.netTotal)}
              </p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="h-10 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#6B7280] hover:text-[#1A2E26]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            data-testid="save-edit-purchase-btn"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
          </button>
        </div>
      </form>
      </div>
    </ModalPortal>
  );
}

export interface EditIncomeModalProps {
  income: FinanceIncomeRecord;
  actorName: string;
  onClose: () => void;
  onSave: (patch: {
    category: FinanceIncomeCategoryId;
    source_name: string;
    reference_number: string;
    amount: number;
    payment_method: ExpensePaymentMethod;
    notes?: string;
    income_date: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function EditIncomeModal({
  income,
  actorName,
  onClose,
  onSave,
}: EditIncomeModalProps) {
  const [category, setCategory] = useState<FinanceIncomeCategoryId>(income.category);
  const [sourceName, setSourceName] = useState<string>(income.source_name);
  const [referenceNumber, setReferenceNumber] = useState<string>(income.reference_number);
  const [amount, setAmount] = useState<string>(String(income.amount));
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>(income.payment_method);
  const [incomeDate, setIncomeDate] = useState<string>(() => isoToDateInput(income.income_date));
  const [notes, setNotes] = useState<string>(income.notes ?? '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amount);
    if (!sourceName.trim()) {
      setErrorMsg('Sumber pemasukan / pemberi dana wajib diisi.');
      return;
    }
    if (!referenceNumber.trim()) {
      setErrorMsg('Nomor referensi wajib diisi.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setErrorMsg('Nominal pemasukan harus lebih besar dari Rp 0.');
      return;
    }

    setSaving(true);
    const res = await onSave({
      category,
      source_name: sourceName.trim(),
      reference_number: referenceNumber.trim(),
      amount: Math.round(numericAmount),
      payment_method: paymentMethod,
      notes: notes.trim(),
      income_date: mergeDateInputWithOriginalTime(incomeDate, income.income_date),
    });
    setSaving(false);

    if (!res.ok) {
      setErrorMsg(res.error ?? 'Gagal menyimpan perubahan pemasukan.');
      return;
    }
    onClose();
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-label={`Edit Pemasukan ${income.reference_number}`}
        data-testid="edit-income-modal"
      >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E5E7EB] px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
              <Pencil className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#1A2E26]">Edit Catatan Pemasukan</h2>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Khusus Owner · Perubahan dicatat di Log Aktivitas atas nama{' '}
                <strong className="text-[#1A2E26]">{actorName}</strong>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog edit pemasukan"
            className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-6">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
            >
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-inc-category" className="block text-xs font-semibold text-[#1A2E26]">
                Kategori Pemasukan
              </label>
              <SearchableSelect
                id="edit-inc-category"
                data-testid="edit-income-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as FinanceIncomeCategoryId)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                {FINANCE_INCOME_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="edit-inc-date" className="block text-xs font-semibold text-[#1A2E26]">
                Tanggal Diterima
              </label>
              <input
                id="edit-inc-date"
                data-testid="edit-income-date"
                type="date"
                value={incomeDate}
                onChange={(e) => setIncomeDate(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="edit-inc-source" className="block text-xs font-semibold text-[#1A2E26]">
              Sumber / Pemberi Dana *
            </label>
            <input
              id="edit-inc-source"
              data-testid="edit-income-source"
              type="text"
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-inc-amount" className="block text-xs font-semibold text-[#1A2E26]">
                Nominal Pemasukan (Rp) *
              </label>
              <input
                id="edit-inc-amount"
                data-testid="edit-income-amount"
                type="number"
                min={1}
                step={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm font-bold text-[#109A58] tabular-nums focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="edit-inc-method" className="block text-xs font-semibold text-[#1A2E26]">
                Metode Terima Dana
              </label>
              <SearchableSelect
                id="edit-inc-method"
                data-testid="edit-income-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as ExpensePaymentMethod)}
                className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>

          <div>
            <label htmlFor="edit-inc-ref" className="block text-xs font-semibold text-[#1A2E26]">
              No. Referensi / Bukti *
            </label>
            <input
              id="edit-inc-ref"
              data-testid="edit-income-ref"
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 font-mono text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="edit-inc-notes" className="block text-xs font-semibold text-[#1A2E26]">
              Catatan Tambahan
            </label>
            <input
              id="edit-inc-notes"
              data-testid="edit-income-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan revisi atau detail tambahan..."
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#6B7280] hover:text-[#1A2E26]"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            data-testid="save-edit-income-btn"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? 'Menyimpan…' : 'Simpan Perubahan'}
          </button>
        </div>
      </form>
      </div>
    </ModalPortal>
  );
}
