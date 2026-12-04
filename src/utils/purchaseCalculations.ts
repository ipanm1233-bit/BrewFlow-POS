import type { PurchaseChannel, PurchaseItemRecord } from '../types';

export interface InvoiceLineInput {
  inventory_item_id: string | null;
  item_name: string;
  unit: string;
  /** Number of packages / packs / bottles / sacks on the invoice */
  package_count: number;
  /** Net content per package in base inventory unit (e.g., 1000 for 1kg in gr, 1000 for 1L in ml, 1 for pcs) */
  package_size: number;
  /** Optional display label like "Kg", "Pack", "Botol", "Dus" */
  package_label?: string;
  /** Total gross price for this line as printed on the invoice BEFORE item discount */
  invoice_line_price: number;
  /** Product-level discount on this line (e.g. flash sale / promo toko) */
  item_discount?: number;
  /** True when entered via "Input Bebas" so auto-sync never adds it into Inventory */
  skip_inventory_sync?: boolean;
}

export interface InvoiceFinancialInput {
  channel: PurchaseChannel;
  marketplace_name?: string;
  lines: InvoiceLineInput[];
  /** Invoice-level marketplace voucher / cashback discount */
  marketplace_voucher_discount?: number;
  /** Shipping / delivery fee charged on the invoice */
  shipping_cost?: number;
  /** Platform service / handling / admin fee */
  service_fee?: number;
}

export interface ComputedInvoiceLine {
  inventory_item_id: string | null;
  item_name: string;
  unit: string;
  package_count: number;
  package_size: number;
  package_label?: string;
  total_base_quantity: number;
  invoice_line_price: number;
  item_discount: number;
  net_line_before_invoice_adj: number;
  /** Proportional share of voucher/shipping/service fee allocated to this line */
  allocated_net_total: number;
  /** Effective cost per 1 base unit (gr/ml/pcs) for HPP & inventory valuation */
  effective_unit_price: number;
  skip_inventory_sync?: boolean;
}

export interface ComputedInvoiceSummary {
  channel: PurchaseChannel;
  marketplace_name?: string;
  subtotal_before_discount: number;
  total_item_discount: number;
  subtotal_after_item_discount: number;
  marketplace_voucher_discount: number;
  shipping_cost: number;
  service_fee: number;
  total_discount: number;
  net_invoice_total: number;
  lines: ComputedInvoiceLine[];
}

export const MARKETPLACE_PLATFORMS = [
  'Shopee',
  'Tokopedia',
  'TikTok Shop',
  'Lazada',
  'Blibli',
  'GrabMart / GoMart',
  'Marketplace Lainnya',
] as const;

/**
 * Suggests default package content size based on inventory base unit so owners/staff
 * don't have to calculate per-gram prices manually.
 */
export function getDefaultPackageSizeForUnit(unit: string): number {
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'gr' || normalized === 'g' || normalized === 'gram') return 1000;
  if (normalized === 'ml' || normalized === 'milliliter') return 1000;
  return 1;
}

export function getDefaultPackageLabelForUnit(unit: string): string {
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'gr' || normalized === 'g' || normalized === 'gram') return 'Pack / Kg';
  if (normalized === 'ml' || normalized === 'milliliter') return 'Botol / Liter';
  return 'Pack / Unit';
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Formats a Date into local YYYY-MM-DD for HTML `<input type="date">`.
 */
export function getLocalDateInputValue(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Converts a receipt date input (`YYYY-MM-DD`) into an ISO timestamp.
 * Uses the exact current timestamp if the selected date is today; otherwise anchors at
 * 12:00:00 local time so timezone conversions never shift the calendar day.
 */
export function buildPurchaseDateIso(dateStr: string, now: Date = new Date()): string {
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return now.toISOString();
  }
  if (trimmed === getLocalDateInputValue(now)) {
    return now.toISOString();
  }
  const [y, m, d] = trimmed.split('-').map(Number);
  const localMidday = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (
    Number.isNaN(localMidday.getTime()) ||
    localMidday.getFullYear() !== y ||
    localMidday.getMonth() !== m - 1 ||
    localMidday.getDate() !== d
  ) {
    return now.toISOString();
  }
  return localMidday.toISOString();
}

/**
 * Pure calculator: converts invoice-level packaging & prices (with optional product
 * discounts, marketplace vouchers, shipping, and service fees) into exact base-unit
 * quantities and effective Rp/unit cost for Inventory stock & HPP calculations.
 */
export function calculateInvoiceBreakdown(input: InvoiceFinancialInput): ComputedInvoiceSummary {
  const safeVoucher = Math.max(0, Number(input.marketplace_voucher_discount) || 0);
  const safeShipping = Math.max(0, Number(input.shipping_cost) || 0);
  const safeServiceFee = Math.max(0, Number(input.service_fee) || 0);

  let subtotalBeforeDiscount = 0;
  let totalItemDiscount = 0;

  const baseLines = input.lines.map((line) => {
    const pkgCount = Math.max(0, Number(line.package_count) || 0);
    const pkgSize = Math.max(0, Number(line.package_size) || 0);
    const totalBaseQty = roundTo2(pkgCount * pkgSize);
    const grossPrice = Math.max(0, Number(line.invoice_line_price) || 0);
    const rawDiscount = Math.max(0, Number(line.item_discount) || 0);
    const clampedDiscount = Math.min(grossPrice, rawDiscount);
    const netBeforeAdj = Math.max(0, grossPrice - clampedDiscount);

    subtotalBeforeDiscount += grossPrice;
    totalItemDiscount += clampedDiscount;

    return {
      ...line,
      package_count: pkgCount,
      package_size: pkgSize,
      total_base_quantity: totalBaseQty,
      invoice_line_price: grossPrice,
      item_discount: clampedDiscount,
      net_line_before_invoice_adj: netBeforeAdj,
    };
  });

  const subtotalAfterItemDiscount = Math.max(0, subtotalBeforeDiscount - totalItemDiscount);
  const effectiveVoucher = Math.min(subtotalAfterItemDiscount, safeVoucher);
  const netInvoiceTotal = Math.max(
    0,
    Math.round(subtotalAfterItemDiscount - effectiveVoucher + safeShipping + safeServiceFee)
  );
  const invoiceLevelAdjustment = netInvoiceTotal - subtotalAfterItemDiscount;

  // Allocate invoice-level adjustments (voucher discount, shipping, service fee)
  // proportionally by net line value so effective HPP per gram/ml stays accurate.
  const lines: ComputedInvoiceLine[] = baseLines.map((line) => {
    const weight =
      subtotalAfterItemDiscount > 0
        ? line.net_line_before_invoice_adj / subtotalAfterItemDiscount
        : baseLines.length > 0
          ? 1 / baseLines.length
          : 0;
    const allocatedNetTotal = Math.max(
      0,
      roundTo2(line.net_line_before_invoice_adj + invoiceLevelAdjustment * weight)
    );
    const effectiveUnitPrice =
      line.total_base_quantity > 0 ? roundTo2(allocatedNetTotal / line.total_base_quantity) : 0;

    return {
      inventory_item_id: line.inventory_item_id,
      item_name: line.item_name,
      unit: line.unit,
      package_count: line.package_count,
      package_size: line.package_size,
      package_label: line.package_label,
      total_base_quantity: line.total_base_quantity,
      invoice_line_price: line.invoice_line_price,
      item_discount: line.item_discount,
      net_line_before_invoice_adj: line.net_line_before_invoice_adj,
      allocated_net_total: allocatedNetTotal,
      effective_unit_price: effectiveUnitPrice,
      skip_inventory_sync: line.skip_inventory_sync ? true : undefined,
    };
  });

  return {
    channel: input.channel,
    marketplace_name:
      input.channel === 'marketplace' ? input.marketplace_name?.trim() || 'Marketplace' : undefined,
    subtotal_before_discount: Math.round(subtotalBeforeDiscount),
    total_item_discount: Math.round(totalItemDiscount),
    subtotal_after_item_discount: Math.round(subtotalAfterItemDiscount),
    marketplace_voucher_discount: Math.round(effectiveVoucher),
    shipping_cost: Math.round(safeShipping),
    service_fee: Math.round(safeServiceFee),
    total_discount: Math.round(totalItemDiscount + effectiveVoucher),
    net_invoice_total: netInvoiceTotal,
    lines,
  };
}

/**
 * Converts computed invoice lines into persisted PurchaseItemRecord array for StoreContext.
 */
export function toPurchaseItemRecords(summary: ComputedInvoiceSummary): PurchaseItemRecord[] {
  return summary.lines.map((line) => ({
    inventory_item_id: line.inventory_item_id,
    item_name: line.item_name,
    unit: line.unit,
    quantity: line.total_base_quantity,
    unit_price: line.effective_unit_price,
    package_count: line.package_count,
    package_size: line.package_size,
    package_label: line.package_label,
    invoice_line_price: line.invoice_line_price,
    item_discount: line.item_discount,
    net_line_total: Math.round(line.allocated_net_total),
    ...(line.skip_inventory_sync ? { skip_inventory_sync: true } : {}),
  }));
}
