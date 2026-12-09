import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  CartItem,
  Customer,
  InventoryItem,
  MemberTier,
  MembershipTierRule,
  OrderRecord,
} from '../types';
import { computeTierBySpend } from '../utils/membershipProgram';
import { generateCollisionRetryOrderNumber } from '../utils/orderNumber';

export interface StockDeductionSummary {
  inventoryItemId: string;
  itemName: string;
  unit: string;
  quantityDeducted: number;
  remainingStock: number;
}

/**
 * Pure function: calculates total raw material / packaging deductions from cart items
 * based on each menu item's Bill of Materials (menu_recipes).
 */
export function computeRecipeStockDeductions(
  cartItems: CartItem[],
  inventory: InventoryItem[]
): {
  deductionsMap: Map<string, number>;
  updatedInventory: InventoryItem[];
  summary: StockDeductionSummary[];
} {
  const deductionsMap = new Map<string, number>();

  for (const cartItem of cartItems) {
    for (const recipe of cartItem.menu.recipes) {
      const prev = deductionsMap.get(recipe.inventory_item_id) ?? 0;
      const next = Number((prev + recipe.quantity_needed * cartItem.quantity).toFixed(2));
      deductionsMap.set(recipe.inventory_item_id, next);
    }
  }

  const nowIso = new Date().toISOString();
  const summary: StockDeductionSummary[] = [];

  const updatedInventory = inventory.map((inv) => {
    const used = deductionsMap.get(inv.id);
    if (!used) return inv;
    const remaining = Math.max(0, Number((inv.current_stock - used).toFixed(2)));
    summary.push({
      inventoryItemId: inv.id,
      itemName: inv.name,
      unit: inv.unit,
      quantityDeducted: used,
      remainingStock: remaining,
    });
    return {
      ...inv,
      current_stock: remaining,
      updated_at: nowIso,
    };
  });

  return { deductionsMap, updatedInventory, summary };
}

/**
 * Pure function: calculates a member's next tier, points, and total spent after an order.
 */
export function computeUpdatedMember(
  customer: Customer,
  orderTotalAmount: number,
  pointsEarned: number,
  tierRules?: MembershipTierRule[]
): Customer {
  const nextSpent = customer.total_spent + orderTotalAmount;
  const nextPoints = customer.points + pointsEarned;
  const nextTier: MemberTier = computeTierBySpend(nextSpent, tierRules);

  return {
    ...customer,
    points: nextPoints,
    total_spent: nextSpent,
    tier: nextTier,
  };
}

export interface InsufficientStockItem {
  inventoryItemId: string;
  itemName: string;
  unit: string;
  availableStock: number;
  requiredQuantity: number;
}

/**
 * Pure function: detects ingredients whose available stock is strictly lower than
 * the total recipe requirement of the cart (prevents overselling).
 */
export function findInsufficientStockItems(
  cartItems: CartItem[],
  inventory: InventoryItem[]
): InsufficientStockItem[] {
  const requiredMap = new Map<string, number>();
  for (const cartItem of cartItems) {
    for (const recipe of cartItem.menu.recipes) {
      const prev = requiredMap.get(recipe.inventory_item_id) ?? 0;
      requiredMap.set(
        recipe.inventory_item_id,
        Number((prev + recipe.quantity_needed * cartItem.quantity).toFixed(2))
      );
    }
  }

  const shortages: InsufficientStockItem[] = [];
  for (const inv of inventory) {
    const required = requiredMap.get(inv.id);
    if (!required || required <= 0) continue;
    if (inv.current_stock + 1e-9 < required) {
      shortages.push({
        inventoryItemId: inv.id,
        itemName: inv.name,
        unit: inv.unit,
        availableStock: inv.current_stock,
        requiredQuantity: required,
      });
    }
  }
  return shortages;
}

export interface SupabaseSyncStatus {
  mode: 'supabase' | 'local';
  synced: boolean;
  idempotent?: boolean;
  queuedOffline?: boolean;
  usedCoreFallback?: boolean;
  error?: string;
  id?: string;
  orderNumber?: string;
  serverTotals?: {
    subtotal: number;
    discount_amount: number;
    tax_amount: number;
    total_amount: number;
    points_earned: number;
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Generates a stable RFC 4122 UUID v4 for idempotent POS checkout & offline queue retries.
 */
export function generateClientOrderId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Pure function (P1 #3): computes `fallback_deductions` STRICTLY for non-UUID cart items
 * (such as dynamic bundles or custom local items whose recipes are not in DB `menu_recipes`).
 * Items with a valid UUID `menu.id` are excluded so `checkout_order_atomic` never deducts them twice.
 */
export function computeFallbackStockDeductions(
  cartItems: CartItem[]
): Array<{ inventory_item_id: string; quantity_deducted: number }> {
  const map = new Map<string, number>();

  for (const cartItem of cartItems) {
    if (isUuid(cartItem.menu.id)) {
      continue;
    }
    for (const recipe of cartItem.menu.recipes) {
      if (!isUuid(recipe.inventory_item_id)) continue;
      const needed = Number((recipe.quantity_needed * cartItem.quantity).toFixed(2));
      if (needed <= 0) continue;
      const prev = map.get(recipe.inventory_item_id) ?? 0;
      map.set(recipe.inventory_item_id, Number((prev + needed).toFixed(2)));
    }
  }

  return Array.from(map.entries()).map(([inventory_item_id, quantity_deducted]) => ({
    inventory_item_id,
    quantity_deducted,
  }));
}

function isRpcMissingError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

/**
 * Persists a completed or draft POS order to Supabase:
 * - Primary path: calls atomic Postgres RPC `checkout_order_atomic` (single transaction for
 *   daily order number, `orders`, `order_items` with historical `unit_hpp`, relative stock
 *   deduction, relative member points/spent, and atomic voucher quota increment).
 * - Fallback path (only if RPC is not installed yet): multi-step insert with automatic
 *   order-number collision retry (PostgreSQL 23505).
 */
export async function persistOrderToSupabase(params: {
  order: OrderRecord;
  cartItems: CartItem[];
  updatedCustomer: Customer | null;
  deductions: StockDeductionSummary[];
  enableSupabaseSync?: boolean;
}): Promise<SupabaseSyncStatus> {
  if (!params.enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true, orderNumber: params.order.order_number };
  }

  // Guard: an order without items must never reach the atomic checkout RPC. The RPC would
  // otherwise persist a Rp 0 "completed" order that pollutes sales reports.
  if (!params.order.items || params.order.items.length === 0) {
    return {
      mode: 'supabase',
      synced: false,
      error: 'Keranjang kosong: tambahkan minimal satu item sebelum menyimpan pesanan.',
    };
  }

  const { order, updatedCustomer, deductions } = params;

  try {
    // Primary path: atomic & idempotent Postgres checkout RPC
    // P1 #3: Only include non-UUID/bundle items in `fallback_deductions` to prevent double deduction on mixed carts
    const fallbackDeductions = computeFallbackStockDeductions(params.cartItems);

    const atomicPayload = {
      client_order_id: isUuid(order.id) ? order.id : null,
      order_number: order.order_number,
      cashier_name: order.cashier_name,
      customer_id: isUuid(order.customer_id) ? order.customer_id : null,
      customer_name: order.customer_name,
      order_type: order.order_type,
      table_number: order.table_number,
      subtotal: order.subtotal,
      discount_amount: order.discount_amount,
      voucher_code: order.voucher_code ?? null,
      voucher_discount_amount: order.voucher_discount_amount ?? 0,
      tax_amount: order.tax_amount,
      total_amount: order.total_amount,
      points_earned: order.points_earned ?? 0,
      is_employee_allowance: (order.notes || '').toUpperCase().includes('[JATAH KARYAWAN'),
      payment_method: order.payment_method,
      status: order.status,
      notes: order.notes,
      next_tier: updatedCustomer?.tier ?? null,
      items: order.items.map((item) => ({
        menu_id: isUuid(item.menu_id) ? item.menu_id : null,
        menu_name: item.menu_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        unit_hpp: item.unit_hpp ?? 0,
        subtotal: item.subtotal,
        notes: item.notes ?? null,
      })),
      fallback_deductions: fallbackDeductions,
    };

    const { data: rpcData, error: rpcError } = await supabase.rpc('checkout_order_atomic', {
      p_payload: atomicPayload,
    });

    if (!rpcError && rpcData && typeof rpcData === 'object') {
      const record = rpcData as {
        ok?: boolean;
        idempotent?: boolean;
        id?: string;
        order_id?: string;
        order_number?: string;
        subtotal?: number;
        discount_amount?: number;
        tax_amount?: number;
        total_amount?: number;
        points_earned?: number;
        error?: string;
      };
      const resolvedId = record.order_id || record.id;
      if (record.ok === true && resolvedId) {
        return {
          mode: 'supabase',
          synced: true,
          idempotent: Boolean(record.idempotent),
          id: String(resolvedId),
          orderNumber: record.order_number ? String(record.order_number) : order.order_number,
          serverTotals:
            typeof record.total_amount === 'number'
              ? {
                  subtotal: Number(record.subtotal ?? order.subtotal),
                  discount_amount: Number(record.discount_amount ?? order.discount_amount),
                  tax_amount: Number(record.tax_amount ?? order.tax_amount),
                  total_amount: Number(record.total_amount),
                  points_earned: Number(record.points_earned ?? order.points_earned ?? 0),
                }
              : undefined,
        };
      }
      if (record.ok === false) {
        return {
          mode: 'supabase',
          synced: false,
          error: record.error || 'Checkout atomik ditolak oleh server Supabase.',
        };
      }
    }

    // Only fall back to multi-step client insert if the RPC function is not deployed yet
    if (rpcError && !isRpcMissingError(rpcError)) {
      return {
        mode: 'supabase',
        synced: false,
        error: rpcError.message || 'Gagal menjalankan checkout atomik di Supabase.',
      };
    }

    // Fallback path: direct insert with collision retry (PostgreSQL 23505 unique_violation)
    let currentOrderNumber = order.order_number;
    let insertedOrder: { id: string } | null = null;
    let orderError: { code?: string; message: string } | null = null;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const baseOrderPayload = {
        order_number: currentOrderNumber,
        cashier_id: isUuid(order.cashier_id) ? order.cashier_id : null,
        cashier_name: order.cashier_name,
        customer_id: isUuid(order.customer_id) ? order.customer_id : null,
        customer_name: order.customer_name,
        order_type: order.order_type,
        table_number: order.table_number,
        subtotal: order.subtotal,
        discount_amount: order.discount_amount,
        tax_amount: order.tax_amount,
        total_amount: order.total_amount,
        payment_method: order.payment_method,
        status: order.status,
        notes: order.notes,
      };

      const res = await supabase
        .from('orders')
        .insert({
          ...baseOrderPayload,
          voucher_code: order.voucher_code ?? null,
          voucher_discount_amount: order.voucher_discount_amount ?? 0,
          points_earned: order.points_earned ?? 0,
        })
        .select('id')
        .single();

      insertedOrder = res.data as { id: string } | null;
      orderError = res.error;

      if (
        orderError &&
        (orderError.code === 'PGRST204' ||
          orderError.code === '42703' ||
          orderError.message.toLowerCase().includes('voucher_') ||
          orderError.message.toLowerCase().includes('points_earned'))
      ) {
        const retry = await supabase
          .from('orders')
          .insert(baseOrderPayload)
          .select('id')
          .single();
        insertedOrder = retry.data as { id: string } | null;
        orderError = retry.error;
      }

      if (!orderError && insertedOrder) {
        break;
      }

      if (orderError?.code === '23505' || orderError?.message.toLowerCase().includes('duplicate key')) {
        currentOrderNumber = generateCollisionRetryOrderNumber(currentOrderNumber, attempt);
        continue;
      }

      break;
    }

    if (orderError || !insertedOrder) {
      return {
        mode: 'supabase',
        synced: false,
        error: orderError?.message || 'Gagal menyimpan header transaksi ke tabel orders.',
      };
    }

    // 2. Insert line items into `order_items`
    const itemRows = order.items.map((item) => ({
      order_id: insertedOrder!.id,
      menu_id: isUuid(item.menu_id) ? item.menu_id : null,
      menu_name: item.menu_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      unit_hpp: item.unit_hpp ?? 0,
      subtotal: item.subtotal,
      notes: item.notes ?? null,
    }));

    let { error: itemsError } = await supabase.from('order_items').insert(itemRows);
    if (
      itemsError &&
      (itemsError.code === 'PGRST204' ||
        itemsError.code === '42703' ||
        itemsError.message.toLowerCase().includes('unit_hpp'))
    ) {
      const withoutHpp = itemRows.map(({ unit_hpp: _omit, ...rest }) => rest);
      const retryRes = await supabase.from('order_items').insert(withoutHpp);
      itemsError = retryRes.error;
    }
    if (
      itemsError &&
      (itemsError.code === '428C9' || itemsError.message.toLowerCase().includes('non-default'))
    ) {
      const retryRows = itemRows.map(({ subtotal: _omit, unit_hpp: _omitHpp, ...rest }) => rest);
      const retryRes = await supabase.from('order_items').insert(retryRows);
      itemsError = retryRes.error;
    }
    if (itemsError) {
      return {
        mode: 'supabase',
        synced: false,
        error: itemsError.message,
      };
    }

    // 3. Post-payment updates when completed
    if (order.status === 'completed') {
      if (updatedCustomer && isUuid(updatedCustomer.id)) {
        const { error: custErr } = await supabase
          .from('customers')
          .update({
            points: updatedCustomer.points,
            total_spent: updatedCustomer.total_spent,
            tier: updatedCustomer.tier,
          })
          .eq('id', updatedCustomer.id);

        if (custErr) {
          return {
            mode: 'supabase',
            synced: false,
            id: String(insertedOrder.id),
            orderNumber: currentOrderNumber,
            error: `Transaksi tersimpan, tetapi gagal memperbarui poin member: ${custErr.message}`,
          };
        }
      }

      const stockUpdateResults = await Promise.all(
        deductions
          .filter((entry) => isUuid(entry.inventoryItemId))
          .map((entry) =>
            supabase!
              .from('inventory_items')
              .update({
                current_stock: entry.remainingStock,
                updated_at: new Date().toISOString(),
              })
              .eq('id', entry.inventoryItemId)
          )
      );

      const failedStock = stockUpdateResults.find((res) => res.error);
      if (failedStock?.error) {
        return {
          mode: 'supabase',
          synced: false,
          id: String(insertedOrder.id),
          orderNumber: currentOrderNumber,
          error: `Transaksi tersimpan, tetapi pengurangan stok gagal: ${failedStock.error.message}`,
        };
      }
    }

    return {
      mode: 'supabase',
      synced: true,
      id: String(insertedOrder.id),
      orderNumber: currentOrderNumber,
    };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Terjadi kesalahan saat sinkronisasi Supabase.',
    };
  }
}

/**
 * Persists a newly registered membership customer into Supabase `customers` table.
 */
export async function persistCustomerToSupabase(
  customer: Customer,
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    const { data, error } = await supabase
      .from('customers')
      .insert({
        name: customer.name,
        phone_number: customer.phone_number,
        email: customer.email || null,
        points: customer.points,
        tier: customer.tier,
        total_spent: customer.total_spent,
      })
      .select('id')
      .single();

    if (error) {
      return { mode: 'supabase', synced: false, error: error.message };
    }

    return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan data member ke Supabase.',
    };
  }
}

/**
 * Persists a historical migrated order (from Excel import) directly into `orders` + `order_items`
 * while preserving `created_at` and WITHOUT modifying current inventory stock or member points.
 */
export async function persistImportedOrderToSupabase(
  order: OrderRecord,
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true, orderNumber: order.order_number };
  }

  try {
    const { data: insertedOrder, error: orderError } = await supabase
      .from('orders')
      .insert({
        order_number: order.order_number,
        cashier_id: isUuid(order.cashier_id) ? order.cashier_id : null,
        cashier_name: order.cashier_name,
        customer_id: isUuid(order.customer_id) ? order.customer_id : null,
        customer_name: order.customer_name,
        order_type: order.order_type,
        table_number: order.table_number,
        subtotal: order.subtotal,
        discount_amount: order.discount_amount,
        tax_amount: order.tax_amount,
        total_amount: order.total_amount,
        payment_method: order.payment_method,
        status: order.status,
        notes: order.notes,
        created_at: order.created_at,
      })
      .select('id')
      .single();

    if (orderError || !insertedOrder) {
      return {
        mode: 'supabase',
        synced: false,
        error: orderError?.message || 'Gagal menyimpan pesanan migrasi ke Supabase.',
      };
    }

    if (order.items.length > 0) {
      const itemRows = order.items.map((item) => ({
        order_id: insertedOrder.id,
        menu_id: isUuid(item.menu_id) ? item.menu_id : null,
        menu_name: item.menu_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        unit_hpp: item.unit_hpp ?? 0,
        subtotal: item.subtotal,
        notes: item.notes ?? null,
      }));
      await supabase.from('order_items').insert(itemRows);
    }

    return {
      mode: 'supabase',
      synced: true,
      id: String(insertedOrder.id),
      orderNumber: order.order_number,
    };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyinkronkan pesanan migrasi.',
    };
  }
}

