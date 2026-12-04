import type {
  CalibrationTasteResult,
  CashierShiftRecord,
  InventoryItem,
  MenuItem,
  ShiftCalibrationRecord,
} from '../types';

const COFFEE_BEAN_KEYWORDS = [
  'biji kopi',
  'coffee bean',
  'espresso bean',
  'house blend',
  'espresso blend',
  'single origin',
  'arabika',
  'arabica',
  'robusta',
  'roasted bean',
  'kopi biji',
  'kopi espresso',
  'biji espresso',
  'kopi bubuk',
  'beans',
];

function roundQty(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function isCoffeeBeanInventoryItem(item: Pick<InventoryItem, 'name' | 'category_type'>): boolean {
  if (item.category_type === 'asset' || item.category_type === 'packaging') {
    return false;
  }
  const lower = item.name.toLowerCase();
  if (COFFEE_BEAN_KEYWORDS.some((kw) => lower.includes(kw))) {
    return true;
  }
  // Match generic "kopi" raw materials while excluding cups/lids/syrups
  return (
    lower.includes('kopi') &&
    !lower.includes('cup') &&
    !lower.includes('gelas') &&
    !lower.includes('sirup') &&
    !lower.includes('syrup')
  );
}

/**
 * Returns coffee bean stock items first; if none match by keyword, falls back to raw_material items
 * so stores with custom bean names can still pick their bean inventory item.
 */
export function getCoffeeBeanInventoryItems(inventory: InventoryItem[]): {
  beans: InventoryItem[];
  usingFallbackRawMaterials: boolean;
} {
  const matched = inventory.filter(isCoffeeBeanInventoryItem);
  if (matched.length > 0) {
    return { beans: matched, usingFallbackRawMaterials: false };
  }
  const rawMaterials = inventory.filter((item) => item.category_type === 'raw_material');
  return { beans: rawMaterials, usingFallbackRawMaterials: true };
}

export function convertGramsToInventoryUnit(grams: number, inventoryUnit: string): number {
  const cleanGrams = Number.isFinite(grams) ? Math.max(0, grams) : 0;
  const unit = inventoryUnit.trim().toLowerCase();
  if (unit === 'kg' || unit === 'kilogram' || unit === 'kilograms') {
    return roundQty(cleanGrams / 1000, 4);
  }
  if (unit === 'ons') {
    return roundQty(cleanGrams / 100, 3);
  }
  return roundQty(cleanGrams, 2);
}

export function convertInventoryUnitToGrams(qty: number, inventoryUnit: string): number {
  const cleanQty = Number.isFinite(qty) ? Math.max(0, qty) : 0;
  const unit = inventoryUnit.trim().toLowerCase();
  if (unit === 'kg' || unit === 'kilogram' || unit === 'kilograms') {
    return roundQty(cleanQty * 1000, 2);
  }
  if (unit === 'ons') {
    return roundQty(cleanQty * 100, 2);
  }
  return roundQty(cleanQty, 2);
}

export function resolveDefaultCoffeeBeanForMenu(
  menu: MenuItem | undefined,
  inventory: InventoryItem[]
): {
  item: InventoryItem | null;
  defaultDoseGrams: number;
} {
  const { beans } = getCoffeeBeanInventoryItems(inventory);

  if (menu && Array.isArray(menu.recipes) && menu.recipes.length > 0) {
    for (const recipe of menu.recipes) {
      const invItem = inventory.find((item) => item.id === recipe.inventory_item_id);
      if (invItem && isCoffeeBeanInventoryItem(invItem)) {
        const doseGrams = convertInventoryUnitToGrams(recipe.quantity_needed, invItem.unit);
        return {
          item: invItem,
          defaultDoseGrams: doseGrams > 0 && doseGrams <= 100 ? doseGrams : 18,
        };
      }
    }
  }

  return {
    item: beans[0] ?? null,
    defaultDoseGrams: 18,
  };
}

export interface ShiftCalibrationValidationInput {
  shift: CashierShiftRecord | null;
  menuId: string;
  inventoryItemId: string;
  doseGrams: number;
  shotsCount: number;
  yieldMl?: number;
  extractionSeconds?: number;
  tasteResult: CalibrationTasteResult;
}

export interface ShiftCalibrationValidationResult {
  ok: boolean;
  error?: string;
  totalGrams: number;
  deductedStockQty: number;
  stockBefore: number;
  stockAfter: number;
}

export function validateShiftCalibrationInput(
  input: ShiftCalibrationValidationInput,
  inventory: InventoryItem[],
  menus: MenuItem[]
): ShiftCalibrationValidationResult {
  const fail = (error: string, stockBefore = 0): ShiftCalibrationValidationResult => ({
    ok: false,
    error,
    totalGrams: 0,
    deductedStockQty: 0,
    stockBefore,
    stockAfter: stockBefore,
  });

  if (!input.shift || input.shift.status !== 'open') {
    return fail('Shift kasir belum dibuka. Buka shift terlebih dahulu sebelum melakukan kalibrasi.');
  }

  const menu = menus.find((m) => m.id === input.menuId);
  if (!menu) {
    return fail('Pilih menu yang akan dikalibrasi terlebih dahulu.');
  }

  const beanItem = inventory.find((item) => item.id === input.inventoryItemId);
  if (!beanItem) {
    return fail('Pilih stok biji kopi yang digunakan untuk kalibrasi.');
  }

  const dose = Number(input.doseGrams);
  if (!Number.isFinite(dose) || dose <= 0 || dose > 500) {
    return fail('Takaran biji kopi per percobaan harus antara 1 hingga 500 gram.', beanItem.current_stock);
  }

  const shots = Math.floor(Number(input.shotsCount));
  if (!Number.isFinite(shots) || shots < 1 || shots > 50) {
    return fail('Jumlah percobaan (shot) harus antara 1 hingga 50 kali.', beanItem.current_stock);
  }

  if (
    input.yieldMl !== undefined &&
    (!Number.isFinite(input.yieldMl) || input.yieldMl < 0 || input.yieldMl > 1000)
  ) {
    return fail('Yield ekstraksi tidak valid.', beanItem.current_stock);
  }

  if (
    input.extractionSeconds !== undefined &&
    (!Number.isFinite(input.extractionSeconds) ||
      input.extractionSeconds < 0 ||
      input.extractionSeconds > 600)
  ) {
    return fail('Waktu ekstraksi (detik) tidak valid.', beanItem.current_stock);
  }

  const totalGrams = roundQty(dose * shots, 2);
  const deductedStockQty = convertGramsToInventoryUnit(totalGrams, beanItem.unit);
  const stockBefore = roundQty(Number(beanItem.current_stock) || 0, 4);

  if (deductedStockQty > stockBefore + 1e-9) {
    return {
      ok: false,
      error: `Stok "${beanItem.name}" tidak mencukupi (${stockBefore} ${beanItem.unit} tersisa, butuh ${deductedStockQty} ${beanItem.unit}).`,
      totalGrams,
      deductedStockQty,
      stockBefore,
      stockAfter: stockBefore,
    };
  }

  const stockAfter = Math.max(0, roundQty(stockBefore - deductedStockQty, 4));
  return {
    ok: true,
    totalGrams,
    deductedStockQty,
    stockBefore,
    stockAfter,
  };
}

export function applyCalibrationStockDeduction(
  inventory: InventoryItem[],
  inventoryItemId: string,
  deductedStockQty: number
): InventoryItem[] {
  const safeQty = Number.isFinite(deductedStockQty) ? Math.max(0, deductedStockQty) : 0;
  return inventory.map((item) => {
    if (item.id !== inventoryItemId) return item;
    const nextStock = Math.max(0, roundQty(item.current_stock - safeQty, 4));
    return {
      ...item,
      current_stock: nextStock,
      updated_at: new Date().toISOString(),
    };
  });
}

export function restoreCalibrationStock(
  inventory: InventoryItem[],
  inventoryItemId: string,
  deductedStockQty: number
): InventoryItem[] {
  const safeQty = Number.isFinite(deductedStockQty) ? Math.max(0, deductedStockQty) : 0;
  return inventory.map((item) => {
    if (item.id !== inventoryItemId) return item;
    const nextStock = roundQty(item.current_stock + safeQty, 4);
    return {
      ...item,
      current_stock: nextStock,
      updated_at: new Date().toISOString(),
    };
  });
}

export interface ShiftCalibrationSummary {
  count: number;
  totalShots: number;
  totalGrams: number;
  dialedInCount: number;
  hasDialedIn: boolean;
  latestCalibration: ShiftCalibrationRecord | null;
}

export function summarizeShiftCalibrations(
  calibrations: ShiftCalibrationRecord[],
  shiftId: string | null | undefined
): ShiftCalibrationSummary {
  if (!shiftId) {
    return {
      count: 0,
      totalShots: 0,
      totalGrams: 0,
      dialedInCount: 0,
      hasDialedIn: false,
      latestCalibration: null,
    };
  }

  const matching = calibrations
    .filter((entry) => entry.shift_id === shiftId)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const totalShots = matching.reduce((sum, entry) => sum + (Number(entry.shots_count) || 0), 0);
  const totalGrams = roundQty(
    matching.reduce((sum, entry) => sum + (Number(entry.total_grams) || 0), 0),
    2
  );
  const dialedInCount = matching.filter((entry) => entry.taste_result === 'balanced').length;

  return {
    count: matching.length,
    totalShots,
    totalGrams,
    dialedInCount,
    hasDialedIn: dialedInCount > 0,
    latestCalibration: matching[0] ?? null,
  };
}

export function getTasteResultLabel(result: CalibrationTasteResult): string {
  switch (result) {
    case 'under':
      return 'Under-Extracted (Asam/Tipis)';
    case 'balanced':
      return 'Pas / Dialed-In';
    case 'over':
      return 'Over-Extracted (Pahit/Sepat)';
  }
}
