import type {
  ExpenseCategoryId,
  InventoryItem,
  MenuItem,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../types';
import { isInventoryLinkedExpenseCategory } from './expenseCategories';
import { resolveCanonicalExpenseCategory } from './financeInventorySync';

export const HPP_STOCK_UNITS = ['ml', 'gr', 'pcs', 'lembar', 'buah', 'slice', 'porsi', 'set'] as const;

export type HppStockUnit = (typeof HPP_STOCK_UNITS)[number];

export interface PurchaseUnitConversionProposal {
  key: string;
  purchaseId: string;
  invoiceNumber: string;
  supplierName: string;
  purchaseDate: string;
  expenseCategory: ExpenseCategoryId;
  lineIndex: number;
  itemName: string;
  /** Original finance values — NEVER mutated */
  originalQuantity: number;
  originalUnit: string;
  originalUnitPrice: number;
  originalLineTotal: number;
  /** Current linked inventory (if any) */
  currentInventoryItemId: string | null;
  /** Suggested or existing target inventory item in catalog */
  suggestedInventoryItemId: string | null;
  suggestedInventoryItemName: string | null;
  /** Suggested conversion to real HPP/stock unit */
  suggestedStockUnit: string;
  suggestedConversionFactor: number;
  convertedStockQuantity: number;
  convertedStockUnitPrice: number;
  reason: string;
  needsConversion: boolean;
  alreadyConverted: boolean;
}

export interface PurchaseUnitConversionDecision {
  purchaseId: string;
  lineIndex: number;
  targetInventoryItemId: string | null;
  stockUnit: string;
  conversionFactor: number;
}

export interface ScanPurchasesConversionResult {
  proposals: PurchaseUnitConversionProposal[];
  pendingProposals: PurchaseUnitConversionProposal[];
  alreadyConvertedCount: number;
  affectedPurchasesCount: number;
}

export interface ApplyUnitConversionsResult {
  nextPurchases: PurchaseRecord[];
  nextInventory: InventoryItem[];
  touchedPurchaseIds: string[];
  touchedInventoryIds: string[];
  appliedLinesCount: number;
}

function roundTo2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function normalizeUnitToken(raw?: string | null): string {
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!clean) return 'pcs';
  if (['ml', 'mililiter', 'milliliter', 'cc'].includes(clean)) return 'ml';
  if (['gr', 'g', 'gram', 'grm'].includes(clean)) return 'gr';
  if (['kg', 'kilogram', 'kilo'].includes(clean)) return 'kg';
  if (['l', 'lt', 'ltr', 'liter', 'litre'].includes(clean)) return 'liter';
  if (['galon', 'gallon', 'gln'].includes(clean)) return 'galon';
  if (['pcs', 'pc', 'buah', 'biji', 'unit'].includes(clean)) {
    return clean === 'buah' ? 'buah' : 'pcs';
  }
  return clean;
}

export function isBaseHppUnit(unit: string): boolean {
  const u = normalizeUnitToken(unit);
  return ['ml', 'gr', 'lembar', 'buah', 'slice', 'porsi', 'set'].includes(u);
}

export function isContainerOrBulkUnit(unit: string): boolean {
  const u = normalizeUnitToken(unit);
  return [
    'pcs',
    'pc',
    'unit',
    'galon',
    'botol',
    'btl',
    'pack',
    'pak',
    'pck',
    'bungkus',
    'bks',
    'kotak',
    'box',
    'karton',
    'dus',
    'ctn',
    'kaleng',
    'klg',
    'can',
    'pouch',
    'bag',
    'karung',
    'krg',
    'sak',
    'bal',
    'slop',
    'sleeve',
    'roll',
    'jerigen',
    'jrg',
    'liter',
    'kg',
    'lusin',
    'kodi',
    'renceng',
    'tray',
    'paket',
  ].includes(u);
}

/**
 * Returns the original net rupiah value of a purchase line (unchanged by unit conversion).
 */
export function getPurchaseLineNetTotal(item: PurchaseItemRecord): number {
  if (typeof item.net_line_total === 'number' && Number.isFinite(item.net_line_total) && item.net_line_total >= 0) {
    return item.net_line_total;
  }
  const gross =
    typeof item.invoice_line_price === 'number' && Number.isFinite(item.invoice_line_price)
      ? item.invoice_line_price
      : (Number(item.quantity) || 0) * (Number(item.unit_price) || 0);
  const disc = Math.max(0, Number(item.item_discount) || 0);
  return Math.max(0, roundTo2(gross - Math.min(gross, disc)));
}

/**
 * Returns true when this purchase item carries non-destructive stock/HPP conversion metadata.
 */
export function hasPurchaseItemConversion(item: PurchaseItemRecord): boolean {
  const hasFactor =
    typeof item.stock_conversion_factor === 'number' &&
    Number.isFinite(item.stock_conversion_factor) &&
    item.stock_conversion_factor > 0;
  const hasStockQty =
    typeof item.stock_quantity === 'number' &&
    Number.isFinite(item.stock_quantity) &&
    item.stock_quantity > 0;
  if (!hasFactor && !hasStockQty) return false;

  // Explicit conversion metadata is authoritative even for an identity conversion
  // (factor 1, same unit). Users often adjust a new item back to its invoice unit
  // (e.g. "pcs") and the scanner must stop proposing the same line again.
  return true;
}

/**
 * Effective quantity applied to Inventory stock (in base HPP/stock unit).
 * Falls back cleanly to `item.quantity` when no conversion metadata is attached.
 */
export function getEffectiveStockQuantity(item: PurchaseItemRecord): number {
  if (
    typeof item.stock_quantity === 'number' &&
    Number.isFinite(item.stock_quantity) &&
    item.stock_quantity > 0
  ) {
    return roundTo2(item.stock_quantity);
  }
  const baseQty = Math.max(0, Number(item.quantity) || 0);
  if (
    typeof item.stock_conversion_factor === 'number' &&
    Number.isFinite(item.stock_conversion_factor) &&
    item.stock_conversion_factor > 0
  ) {
    return roundTo2(baseQty * item.stock_conversion_factor);
  }
  return roundTo2(baseQty);
}

/**
 * Effective unit applied to Inventory stock & HPP.
 */
export function getEffectiveStockUnit(item: PurchaseItemRecord, fallbackUnit?: string): string {
  if (item.stock_unit && item.stock_unit.trim()) {
    return item.stock_unit.trim();
  }
  if (item.unit && item.unit.trim()) {
    return item.unit.trim();
  }
  return fallbackUnit?.trim() || 'pcs';
}

/**
 * Effective cost per 1 base stock/HPP unit (Rp/ml, Rp/gr, Rp/pcs).
 * Always derived from the original line total so HPP reflects real purchase cost.
 */
export function getEffectiveStockUnitPrice(item: PurchaseItemRecord): number {
  if (
    typeof item.stock_unit_price === 'number' &&
    Number.isFinite(item.stock_unit_price) &&
    item.stock_unit_price > 0
  ) {
    return roundTo2(item.stock_unit_price);
  }
  if (hasPurchaseItemConversion(item)) {
    const stockQty = getEffectiveStockQuantity(item);
    const lineTotal = getPurchaseLineNetTotal(item);
    if (stockQty > 0 && lineTotal > 0) {
      return roundTo2(lineTotal / stockQty);
    }
  }
  return Math.max(0, roundTo2(Number(item.unit_price) || 0));
}

/**
 * Returns true when an inventory item uses a fine-grained base HPP unit (ml/gr)
 * while an incoming purchase line still carries an unconverted container/bulk unit
 * (e.g. pcs, galon, liter, kg, botol, pack). In this state, overwriting the inventory's
 * per-ml/gr `last_purchase_price` with the per-container price would inflate stock
 * valuation and HPP by 1,000x-19,000x.
 */
export function isMismatchedUnconvertedUnitForInventory(
  inventoryUnit: string,
  line: PurchaseItemRecord
): boolean {
  if (hasPurchaseItemConversion(line)) return false;
  const invUnitNorm = normalizeUnitToken(inventoryUnit);
  if (invUnitNorm !== 'ml' && invUnitNorm !== 'gr') return false;
  const lineUnitNorm = normalizeUnitToken(line.unit);
  if (lineUnitNorm === invUnitNorm) return false;
  return isContainerOrBulkUnit(lineUnitNorm);
}

/**
 * Extracts explicit package net size embedded in an item name, e.g.:
 * - "Susu Fresh Milk 1L" -> { size: 1000, unit: 'ml' }
 * - "Air Galon 19L" -> { size: 19000, unit: 'ml' }
 * - "Gula Aren 500gr" -> { size: 500, unit: 'gr' }
 * - "Syrup Monin 750ml" -> { size: 750, unit: 'ml' }
 * - "Cup 16oz (50 pcs)" -> { size: 50, unit: 'pcs' }
 */
export function parseExplicitSizeFromName(
  itemName: string
): { size: number; unit: string; matchedText: string } | null {
  const clean = itemName.trim();
  if (!clean) return null;

  // Match patterns like "19L", "1,5 liter", "1.5L", "500 ml", "250gr", "1 kg", "50 pcs", "100 lembar"
  const regex =
    /\b(\d+(?:[.,]\d+)?)\s*(ml|mililiter|milliliter|l|lt|ltr|liter|litre|gr|g|gram|kg|kilogram|pcs|lembar|slice|buah)\b/i;
  const match = clean.match(regex);
  if (!match) return null;

  const rawNum = Number(match[1].replace(',', '.'));
  if (!Number.isFinite(rawNum) || rawNum <= 0) return null;

  const rawUnit = match[2].toLowerCase();
  if (['l', 'lt', 'ltr', 'liter', 'litre'].includes(rawUnit)) {
    return { size: roundTo2(rawNum * 1000), unit: 'ml', matchedText: match[0] };
  }
  if (['ml', 'mililiter', 'milliliter'].includes(rawUnit)) {
    return { size: roundTo2(rawNum), unit: 'ml', matchedText: match[0] };
  }
  if (['kg', 'kilogram'].includes(rawUnit)) {
    return { size: roundTo2(rawNum * 1000), unit: 'gr', matchedText: match[0] };
  }
  if (['gr', 'g', 'gram'].includes(rawUnit)) {
    return { size: roundTo2(rawNum), unit: 'gr', matchedText: match[0] };
  }
  if (rawUnit === 'lembar') {
    return { size: roundTo2(rawNum), unit: 'lembar', matchedText: match[0] };
  }
  if (rawUnit === 'slice') {
    return { size: roundTo2(rawNum), unit: 'slice', matchedText: match[0] };
  }
  if (rawUnit === 'buah') {
    return { size: roundTo2(rawNum), unit: 'buah', matchedText: match[0] };
  }
  if (rawUnit === 'pcs') {
    return { size: roundTo2(rawNum), unit: 'pcs', matchedText: match[0] };
  }
  return null;
}

interface RealisticConversionRule {
  keywords: string[];
  excludeKeywords?: string[];
  stockUnit: HppStockUnit;
  factor: number;
  reason: string;
  /** When true, only applies if purchase unit is a bulk container (slop, pack, box, dus, kaleng, etc.) rather than already individual pcs */
  bulkUnitOnly?: boolean;
}

const REALISTIC_CONVERSION_RULES: RealisticConversionRule[] = [
  // Water & Gallon
  {
    keywords: ['galon', 'gallon'],
    stockUnit: 'ml',
    factor: 19000,
    reason: '1 Galon air standar = 19 liter (19.000 ml)',
  },
  {
    keywords: ['air mineral', 'aqua', 'le minerale', 'cleo', 'amidis', 'air minum'],
    excludeKeywords: ['galon', 'gallon'],
    stockUnit: 'ml',
    factor: 1500,
    reason: '1 botol air mineral besar = 1,5 liter (1.500 ml)',
  },

  // Dairy & Milk
  {
    keywords: [
      'susu',
      'fresh milk',
      'uht',
      'greenfields',
      'diamond',
      'brookfarm',
      'oatside',
      'oat milk',
      'almond milk',
      'soy milk',
      'milk',
    ],
    excludeKeywords: ['kental manis', 'skm', 'bubuk', 'powder'],
    stockUnit: 'ml',
    factor: 1000,
    reason: '1 kemasan susu = 1 liter (1.000 ml) sesuai satuan HPP',
  },
  {
    keywords: ['heavy cream', 'whipping cream', 'whip cream', 'everwhip', 'cooking cream', 'cream cair'],
    stockUnit: 'ml',
    factor: 1000,
    reason: '1 kotak cream cair = 1 liter (1.000 ml)',
  },
  {
    keywords: ['kental manis', 'skm', 'frisian flag', 'carnations', 'carnation', 'omela', 'dairy champ'],
    stockUnit: 'gr',
    factor: 490,
    reason: '1 kaleng/pouch susu kental manis = 490 gr',
  },

  // Syrups & Beverage Liquids
  {
    keywords: ['syrup drip', 'sirup drip', 'drip'],
    stockUnit: 'ml',
    factor: 460,
    reason: '1 botol Syrup Drip = 460 ml sesuai katalog HPP',
  },
  {
    keywords: ['sunquick'],
    stockUnit: 'ml',
    factor: 840,
    reason: '1 botol Sunquick standar = 840 ml',
  },
  {
    keywords: ['citrilemon', 'citri lemon', 'lemon juice', 'jus lemon', 'sari lemon'],
    stockUnit: 'ml',
    factor: 1000,
    reason: '1 botol Citrilemon = 1.000 ml',
  },
  {
    keywords: ['syrup', 'sirup', 'monin', 'toffin', 'denali', 'davinci', 'torani', 'marjan', 'trieste'],
    excludeKeywords: ['simple syrup'],
    stockUnit: 'ml',
    factor: 750,
    reason: '1 botol sirup kopi standar = 750 ml',
  },
  {
    keywords: ['simple syrup', 'gula cair', 'fructose', 'fruktosa'],
    stockUnit: 'ml',
    factor: 1000,
    reason: '1 botol/liter gula cair = 1.000 ml',
  },
  {
    keywords: ['soda', 'zoda', 'sprite', 'schweppes', 'tonic', 'sparkling'],
    stockUnit: 'ml',
    factor: 1500,
    reason: '1 botol soda 1,5L = 1.500 ml (sesuaikan 250/330 ml jika kaleng)',
  },
  {
    keywords: ['minyak goreng', 'minyak', 'cooking oil'],
    stockUnit: 'ml',
    factor: 1000,
    reason: '1 pouch/botol minyak goreng = 1 liter (1.000 ml)',
  },
  {
    keywords: ['saus', 'sauce', 'caramel sauce', 'chocolate sauce', 'saos', 'kecap'],
    stockUnit: 'ml',
    factor: 1000,
    reason: '1 botol saus minuman/dapur = 1.000 ml',
  },

  // Coffee Beans, Powders, Sugar, Dry Ingredients (gr)
  {
    keywords: [
      'coffee',
      'kopi',
      'espresso',
      'arabika',
      'arabica',
      'robusta',
      'house blend',
      'beans',
      'biji kopi',
    ],
    stockUnit: 'gr',
    factor: 1000,
    reason: '1 bag/pack biji kopi = 1 kg (1.000 gr) sesuai resep HPP',
  },
  {
    keywords: ['gula aren', 'palm sugar', 'brown sugar'],
    excludeKeywords: ['cair', 'syrup', 'sirup'],
    stockUnit: 'gr',
    factor: 1000,
    reason: '1 pack gula aren = 1 kg (1.000 gr)',
  },
  {
    keywords: ['gula pasir', 'gula', 'sugar'],
    excludeKeywords: ['cair', 'syrup', 'sirup', 'aren'],
    stockUnit: 'gr',
    factor: 1000,
    reason: '1 pack gula pasir = 1 kg (1.000 gr)',
  },
  {
    keywords: [
      'creamer',
      'krimer',
      'matcha',
      'coklat',
      'cokelat',
      'chocolate',
      'cocoa',
      'taro',
      'red velvet',
      'charcoal',
      'powder',
      'bubuk',
      'crumble',
      'biskuit',
      'oreo',
      'regal',
      'tepung',
    ],
    excludeKeywords: ['cair'],
    stockUnit: 'gr',
    factor: 1000,
    reason: '1 pack bubuk/bahan kering = 1 kg (1.000 gr)',
  },
  {
    keywords: ['teh daun', 'tea', 'teh', 'earl grey', 'chamomile', 'jasmine'],
    excludeKeywords: ['seduh', 'botol', 'cair'],
    stockUnit: 'gr',
    factor: 250,
    reason: '1 pack daun teh = 250 gr (sesuaikan dengan berat bersih kemasan)',
  },
  {
    keywords: ['es batu', 'ice cube', 'kristal', 'es kristal'],
    stockUnit: 'gr',
    factor: 5000,
    reason: '1 pack/karung es batu kristal = 5 kg (5.000 gr)',
  },
  {
    keywords: ['mentega', 'butter', 'margarin', 'keju', 'cheese', 'selai', 'jam'],
    stockUnit: 'gr',
    factor: 250,
    reason: '1 pack bahan topping/olesan = 250 gr',
  },

  // Canned fruits & garnish
  {
    keywords: ['lychee kaleng', 'leci kaleng', 'lychee'],
    excludeKeywords: ['syrup', 'sirup', 'drip'],
    stockUnit: 'buah',
    factor: 20,
    reason: '1 kaleng lychee = ±20 buah sesuai satuan HPP',
  },
  {
    keywords: ['peach kaleng', 'peach'],
    excludeKeywords: ['syrup', 'sirup', 'drip'],
    stockUnit: 'slice',
    factor: 20,
    reason: '1 kaleng peach = ±20 slice sesuai satuan HPP',
  },
  {
    keywords: ['lemon dried', 'dried lemon', 'jeruk kering'],
    stockUnit: 'slice',
    factor: 35,
    reason: '1 pack lemon dried = ±35 slice',
  },

  // Packaging bulk units (only when bought in slop/pack/dus/box/roll/bal)
  {
    keywords: ['paper filter', 'filter v60', 'v60'],
    stockUnit: 'lembar',
    factor: 100,
    reason: '1 pack Paper Filter V60 = 100 lembar',
    bulkUnitOnly: true,
  },
  {
    keywords: ['cup', 'gelas', 'lid', 'tutup cup', 'paper cup', 'paper tray', 'lunch box'],
    stockUnit: 'pcs',
    factor: 50,
    reason: '1 slop/pack cup atau kemasan = 50 pcs',
    bulkUnitOnly: true,
  },
  {
    keywords: ['sedotan', 'straw', 'stirrer', 'pengaduk', 'tisu', 'tissue', 'napkin'],
    stockUnit: 'pcs',
    factor: 100,
    reason: '1 pack sedotan/perlengkapan = 100 pcs',
    bulkUnitOnly: true,
  },
];

const BULK_PACKAGING_UNITS = new Set([
  'slop',
  'sleeve',
  'pack',
  'pak',
  'pck',
  'box',
  'kotak',
  'dus',
  'karton',
  'ctn',
  'bal',
  'karung',
  'roll',
  'lusin',
  'kodi',
]);

function matchesRule(lowerName: string, rule: RealisticConversionRule): boolean {
  if (rule.excludeKeywords?.some((ex) => lowerName.includes(ex))) {
    return false;
  }
  return rule.keywords.some((kw) => lowerName.includes(kw));
}

function scoreNameMatch(queryLower: string, candidateLower: string): number {
  if (!queryLower || !candidateLower) return 0;
  if (queryLower === candidateLower) return 100;
  if (candidateLower.includes(queryLower) || queryLower.includes(candidateLower)) {
    return 75;
  }
  const qTokens = queryLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  const cTokens = new Set(
    candidateLower
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
  if (qTokens.length === 0 || cTokens.size === 0) return 0;
  let overlap = 0;
  for (const t of qTokens) {
    if (cTokens.has(t)) overlap += 1;
  }
  if (overlap === 0) return 0;
  return Math.round((overlap / Math.max(qTokens.length, 1)) * 60);
}

/**
 * Finds the best matching InventoryItem (preferring items referenced in Menu HPP recipes).
 */
export function findBestMatchingHppInventory(
  item: PurchaseItemRecord,
  inventory: InventoryItem[],
  menus: MenuItem[]
): InventoryItem | null {
  const byId = new Map(inventory.map((inv) => [inv.id, inv]));
  if (item.inventory_item_id && byId.has(item.inventory_item_id)) {
    return byId.get(item.inventory_item_id)!;
  }

  const usedInRecipeIds = new Set<string>();
  for (const menu of menus) {
    for (const rec of menu.recipes ?? []) {
      usedInRecipeIds.add(rec.inventory_item_id);
    }
  }

  const lowerName = item.item_name.trim().toLowerCase();
  let best: InventoryItem | null = null;
  let bestScore = 0;

  for (const inv of inventory) {
    let score = scoreNameMatch(lowerName, inv.name.trim().toLowerCase());
    if (score >= 45 && usedInRecipeIds.has(inv.id)) {
      score += 12;
    }
    if (score > bestScore) {
      bestScore = score;
      best = inv;
    }
  }

  return bestScore >= 55 ? best : null;
}

/**
 * Suggests a realistic package content size for new purchases in PurchasingPage
 * based on both the item name and its target base unit.
 */
export function getSmartDefaultPackageSizeForItem(itemName: string, baseUnit: string): number {
  const lower = itemName.trim().toLowerCase();
  const normBase = normalizeUnitToken(baseUnit);

  const explicit = parseExplicitSizeFromName(itemName);
  if (explicit && normalizeUnitToken(explicit.unit) === normBase) {
    return explicit.size;
  }

  for (const rule of REALISTIC_CONVERSION_RULES) {
    if (matchesRule(lower, rule) && normalizeUnitToken(rule.stockUnit) === normBase) {
      return rule.factor;
    }
  }

  if (normBase === 'ml') return 1000;
  if (normBase === 'gr') return 1000;
  return 1;
}

/**
 * Infers the realistic HPP/stock unit conversion for a single purchase line item
 * WITHOUT altering its original finance `quantity`, `unit`, or `total_cost`.
 */
export function inferRealisticUnitConversion(
  item: PurchaseItemRecord,
  inventory: InventoryItem[],
  menus: MenuItem[],
  expenseCategory: ExpenseCategoryId = 'pembelian_bahan_baku'
): {
  suggestedInventoryItem: InventoryItem | null;
  suggestedStockUnit: string;
  suggestedConversionFactor: number;
  convertedStockQuantity: number;
  convertedStockUnitPrice: number;
  reason: string;
  needsConversion: boolean;
  alreadyConverted: boolean;
} {
  const origQty = Math.max(0, Number(item.quantity) || 0);
  const origUnitRaw = (item.unit || 'pcs').trim();
  const origUnit = normalizeUnitToken(origUnitRaw);
  const lineTotal = getPurchaseLineNetTotal(item);
  const matchedInv = findBestMatchingHppInventory(item, inventory, menus);

  // Case 1: Already carries explicit non-destructive conversion metadata
  if (hasPurchaseItemConversion(item)) {
    const stockUnit = getEffectiveStockUnit(item, matchedInv?.unit);
    const factor = Math.max(
      0.0001,
      Number(item.stock_conversion_factor) ||
        (origQty > 0 ? getEffectiveStockQuantity(item) / origQty : 1)
    );
    const stockQty = getEffectiveStockQuantity(item);
    const stockPrice = stockQty > 0 ? roundTo2(lineTotal / stockQty) : getEffectiveStockUnitPrice(item);
    const invUnitMismatch =
      Boolean(matchedInv) && normalizeUnitToken(matchedInv!.unit) !== normalizeUnitToken(stockUnit);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: stockUnit,
      suggestedConversionFactor: roundTo2(factor),
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockPrice,
      reason: `Sudah dikonversi (1 ${origUnitRaw} = ${factor.toLocaleString('id-ID')} ${stockUnit})`,
      needsConversion: invUnitMismatch,
      alreadyConverted: true,
    };
  }

  // Case 2: Already converted via PurchasingPage invoice packaging calculator (quantity is already in base ml/gr)
  if (
    item.package_count &&
    item.package_size &&
    item.package_size > 1 &&
    isBaseHppUnit(origUnit)
  ) {
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: origUnit,
      suggestedConversionFactor: 1,
      convertedStockQuantity: origQty,
      convertedStockUnitPrice: origQty > 0 ? roundTo2(lineTotal / origQty) : Number(item.unit_price) || 0,
      reason: `Sudah tersimpan dalam satuan HPP (${origUnit})`,
      needsConversion: false,
      alreadyConverted: true,
    };
  }

  // Direct metric / standard bulk unit conversions regardless of item name
  if (origUnit === 'liter') {
    const factor = 1000;
    const stockQty = roundTo2(origQty * factor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: 'ml',
      suggestedConversionFactor: factor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason: 'Konversi metrik standar: 1 liter = 1.000 ml',
      needsConversion: true,
      alreadyConverted: false,
    };
  }
  if (origUnit === 'kg') {
    const factor = 1000;
    const stockQty = roundTo2(origQty * factor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: 'gr',
      suggestedConversionFactor: factor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason: 'Konversi metrik standar: 1 kg = 1.000 gr',
      needsConversion: true,
      alreadyConverted: false,
    };
  }
  if (origUnit === 'galon') {
    const factor = 19000;
    const stockQty = roundTo2(origQty * factor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: 'ml',
      suggestedConversionFactor: factor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason: '1 Galon air standar = 19 liter (19.000 ml)',
      needsConversion: true,
      alreadyConverted: false,
    };
  }
  if (origUnit === 'lusin') {
    const factor = 12;
    const stockQty = roundTo2(origQty * factor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: 'pcs',
      suggestedConversionFactor: factor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason: 'Konversi standar: 1 lusin = 12 pcs',
      needsConversion: true,
      alreadyConverted: false,
    };
  }
  if (origUnit === 'kodi') {
    const factor = 20;
    const stockQty = roundTo2(origQty * factor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: 'pcs',
      suggestedConversionFactor: factor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason: 'Konversi standar: 1 kodi = 20 pcs',
      needsConversion: true,
      alreadyConverted: false,
    };
  }

  // Already in base ml/gr/lembar/buah/slice/porsi -> no multiplication needed
  if (isBaseHppUnit(origUnit)) {
    const invUnitMismatch =
      Boolean(matchedInv) && normalizeUnitToken(matchedInv!.unit) !== origUnit;
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: origUnit,
      suggestedConversionFactor: 1,
      convertedStockQuantity: origQty,
      convertedStockUnitPrice: origQty > 0 ? roundTo2(lineTotal / origQty) : Number(item.unit_price) || 0,
      reason: invUnitMismatch
        ? `Satuan item sudah ${origUnit}, perlu menyamakan satuan di Inventori`
        : `Satuan sudah sesuai HPP (${origUnit})`,
      needsConversion: invUnitMismatch,
      alreadyConverted: !invUnitMismatch,
    };
  }

  const lowerName = item.item_name.trim().toLowerCase();
  const explicitSize = parseExplicitSizeFromName(item.item_name);

  // Explicit size written in item name (e.g. "Susu UHT 1L", "Gula Aren 500gr", "Cup 50 pcs")
  if (explicitSize && isContainerOrBulkUnit(origUnit)) {
    const isBulkPcsOnly =
      explicitSize.unit === 'pcs' && !BULK_PACKAGING_UNITS.has(origUnit) && explicitSize.size <= 1;
    if (!isBulkPcsOnly) {
      const stockQty = roundTo2(origQty * explicitSize.size);
      return {
        suggestedInventoryItem: matchedInv,
        suggestedStockUnit: explicitSize.unit,
        suggestedConversionFactor: explicitSize.size,
        convertedStockQuantity: stockQty,
        convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
        reason: `Terdeteksi ukuran "${explicitSize.matchedText}" pada nama barang (1 ${origUnitRaw} = ${explicitSize.size.toLocaleString('id-ID')} ${explicitSize.unit})`,
        needsConversion: true,
        alreadyConverted: false,
      };
    }
  }

  // Match realistic Indonesian coffee-shop product rules
  for (const rule of REALISTIC_CONVERSION_RULES) {
    if (!matchesRule(lowerName, rule)) continue;
    if (rule.bulkUnitOnly && !BULK_PACKAGING_UNITS.has(origUnit)) {
      continue;
    }

    // Refine factor if matched inventory catalog uses a different known unit (e.g. Teh Daun 80gr)
    let factor = rule.factor;
    let stockUnit: string = rule.stockUnit;
    let reason = rule.reason;

    if (matchedInv && matchedInv.sku === 'RM-80S-TEH' && stockUnit === 'gr') {
      factor = 80;
      reason = '1 pack Teh Daun = 80 gr sesuai acuan HPP';
    } else if (
      (lowerName.includes('soda') || lowerName.includes('zoda')) &&
      (origUnit === 'kaleng' || origUnit === 'can' || lowerName.includes('kaleng'))
    ) {
      factor = 250;
      reason = '1 kaleng soda = 250 ml';
    }

    const stockQty = roundTo2(origQty * factor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: stockUnit,
      suggestedConversionFactor: factor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason,
      needsConversion: true,
      alreadyConverted: false,
    };
  }

  // Fallback: linked inventory item itself is in ml or gr while purchase line is in container unit (pcs/pack/botol)
  if (matchedInv && isBaseHppUnit(matchedInv.unit) && isContainerOrBulkUnit(origUnit)) {
    const targetUnit = normalizeUnitToken(matchedInv.unit);
    const defaultFactor = targetUnit === 'ml' || targetUnit === 'gr' ? 1000 : 1;
    const stockQty = roundTo2(origQty * defaultFactor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: targetUnit,
      suggestedConversionFactor: defaultFactor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason: `Item inventori "${matchedInv.name}" menggunakan satuan HPP ${targetUnit} (sesuaikan isi per 1 ${origUnitRaw})`,
      needsConversion: true,
      alreadyConverted: false,
    };
  }

  // Packaging items bought in bulk slop/pack/dus without specific keyword
  if (
    expenseCategory === 'kemasan_perlengkapan' &&
    BULK_PACKAGING_UNITS.has(origUnit)
  ) {
    const factor = 50;
    const stockQty = roundTo2(origQty * factor);
    return {
      suggestedInventoryItem: matchedInv,
      suggestedStockUnit: 'pcs',
      suggestedConversionFactor: factor,
      convertedStockQuantity: stockQty,
      convertedStockUnitPrice: stockQty > 0 ? roundTo2(lineTotal / stockQty) : 0,
      reason: `Pembelian kemasan dalam "${origUnitRaw}" disarankan dikonversi ke pcs (cek isi per ${origUnitRaw})`,
      needsConversion: true,
      alreadyConverted: false,
    };
  }

  // Default: already aligned (e.g. individual pcs packaging or non-convertible item)
  return {
    suggestedInventoryItem: matchedInv,
    suggestedStockUnit: origUnitRaw || 'pcs',
    suggestedConversionFactor: 1,
    convertedStockQuantity: origQty,
    convertedStockUnitPrice: origQty > 0 ? roundTo2(lineTotal / origQty) : Number(item.unit_price) || 0,
    reason: `Satuan "${origUnitRaw}" sudah sesuai`,
    needsConversion: false,
    alreadyConverted: false,
  };
}

/**
 * Scans all stock-linked finance purchases (Bahan Baku & Kemasan/Perlengkapan)
 * to identify items whose purchase unit should be converted to realistic HPP/stock units.
 */
export function scanPurchasesForUnitConversion(
  purchases: PurchaseRecord[],
  inventory: InventoryItem[],
  menus: MenuItem[]
): ScanPurchasesConversionResult {
  const proposals: PurchaseUnitConversionProposal[] = [];
  const affectedPurchaseIds = new Set<string>();
  let alreadyConvertedCount = 0;

  for (const purchase of purchases) {
    const canonicalCat = resolveCanonicalExpenseCategory(purchase.expense_category);
    if (!isInventoryLinkedExpenseCategory(canonicalCat) || canonicalCat === 'pembelian_asset') {
      continue;
    }

    purchase.items.forEach((item, lineIndex) => {
      if (!item.item_name?.trim() || !(Number(item.quantity) > 0)) return;
      const inferred = inferRealisticUnitConversion(item, inventory, menus, canonicalCat);
      if (inferred.alreadyConverted) {
        alreadyConvertedCount += 1;
      }

      const proposal: PurchaseUnitConversionProposal = {
        key: `${purchase.id}::${lineIndex}`,
        purchaseId: purchase.id,
        invoiceNumber: purchase.invoice_number,
        supplierName: purchase.supplier_name,
        purchaseDate: purchase.purchase_date,
        expenseCategory: canonicalCat,
        lineIndex,
        itemName: item.item_name.trim(),
        originalQuantity: Number(item.quantity) || 0,
        originalUnit: item.unit || 'pcs',
        originalUnitPrice: Number(item.unit_price) || 0,
        originalLineTotal: getPurchaseLineNetTotal(item),
        currentInventoryItemId: item.inventory_item_id,
        suggestedInventoryItemId: inferred.suggestedInventoryItem?.id ?? item.inventory_item_id,
        suggestedInventoryItemName: inferred.suggestedInventoryItem?.name ?? null,
        suggestedStockUnit: inferred.suggestedStockUnit,
        suggestedConversionFactor: inferred.suggestedConversionFactor,
        convertedStockQuantity: inferred.convertedStockQuantity,
        convertedStockUnitPrice: inferred.convertedStockUnitPrice,
        reason: inferred.reason,
        needsConversion: inferred.needsConversion,
        alreadyConverted: inferred.alreadyConverted,
      };

      proposals.push(proposal);
      if (proposal.needsConversion) {
        affectedPurchaseIds.add(purchase.id);
      }
    });
  }

  // Sort actionable mismatches first, then newest date first
  proposals.sort((a, b) => {
    if (a.needsConversion !== b.needsConversion) return a.needsConversion ? -1 : 1;
    return (new Date(b.purchaseDate).getTime() || 0) - (new Date(a.purchaseDate).getTime() || 0);
  });

  const pendingProposals = proposals.filter((p) => p.needsConversion);

  return {
    proposals,
    pendingProposals,
    alreadyConvertedCount,
    affectedPurchasesCount: affectedPurchaseIds.size,
  };
}

/**
 * Applies selected unit conversions to Purchases and Inventory atomically.
 *
 * CRITICAL INVARIANTS:
 * - `purchase.total_cost` is NEVER modified.
 * - `item.quantity`, `item.unit`, and `item.unit_price` (original finance invoice values) are NEVER modified.
 * - Only `stock_unit`, `stock_conversion_factor`, `stock_quantity`, `stock_unit_price` (and optional `inventory_item_id`)
 *   are updated on each purchase line.
 * - Inventory stock is adjusted by exact delta `(newStockQty - oldStockQty)` so stock is never double-counted,
 *   inventory `unit` is aligned to `stockUnit`, and `last_purchase_price` reflects the newest converted HPP unit cost.
 */
export function applyUnitConversionsToPurchasesAndInventory(
  purchases: PurchaseRecord[],
  inventory: InventoryItem[],
  decisions: PurchaseUnitConversionDecision[],
  nowIso: string = new Date().toISOString()
): ApplyUnitConversionsResult {
  if (decisions.length === 0) {
    return {
      nextPurchases: purchases,
      nextInventory: inventory,
      touchedPurchaseIds: [],
      touchedInventoryIds: [],
      appliedLinesCount: 0,
    };
  }

  const decisionMap = new Map<string, PurchaseUnitConversionDecision>();
  for (const dec of decisions) {
    if (!(Number(dec.conversionFactor) > 0) || !dec.stockUnit.trim()) continue;
    decisionMap.set(`${dec.purchaseId}::${dec.lineIndex}`, {
      ...dec,
      stockUnit: dec.stockUnit.trim(),
      conversionFactor: roundTo2(Number(dec.conversionFactor)),
    });
  }

  if (decisionMap.size === 0) {
    return {
      nextPurchases: purchases,
      nextInventory: inventory,
      touchedPurchaseIds: [],
      touchedInventoryIds: [],
      appliedLinesCount: 0,
    };
  }

  const nextInventory: InventoryItem[] = inventory.map((inv) => ({ ...inv }));
  const invById = new Map<string, InventoryItem>(nextInventory.map((inv) => [inv.id, inv]));
  const invByLowerName = new Map<string, InventoryItem>(
    nextInventory.map((inv) => [inv.name.trim().toLowerCase(), inv])
  );

  // Track latest invoice timestamp per inventory item so newest HPP unit price wins
  const latestPriceByInv = new Map<string, { ts: number; unitPrice: number }>();
  const touchedPurchaseIds = new Set<string>();
  const touchedInventoryIds = new Set<string>();
  let appliedLinesCount = 0;

  const nextPurchases: PurchaseRecord[] = purchases.map((purchase) => {
    const purchaseTs = new Date(purchase.purchase_date).getTime() || 0;
    let purchaseChanged = false;

    const nextItems = purchase.items.map((item, lineIndex) => {
      const dec = decisionMap.get(`${purchase.id}::${lineIndex}`);
      if (!dec) return item;

      const origQty = Math.max(0, Number(item.quantity) || 0);
      const lineTotal = getPurchaseLineNetTotal(item);
      const newStockQty = roundTo2(origQty * dec.conversionFactor);
      const newStockUnitPrice = newStockQty > 0 ? roundTo2(lineTotal / newStockQty) : 0;

      const prevInvId = item.inventory_item_id;
      const prevInv = prevInvId ? invById.get(prevInvId) : undefined;
      const prevEffectiveQty = prevInv ? getEffectiveStockQuantity(item) : 0;

      // Resolve destination inventory item (explicit selection -> existing link -> exact name match)
      const targetInv =
        (dec.targetInventoryItemId ? invById.get(dec.targetInventoryItemId) : undefined) ??
        prevInv ??
        invByLowerName.get(item.item_name.trim().toLowerCase());

      // Check whether anything actually changed (normalize units and tolerate cent rounding)
      const sameStockUnit =
        normalizeUnitToken(item.stock_unit || '') === normalizeUnitToken(dec.stockUnit);
      const sameStockUnitPrice =
        typeof item.stock_unit_price === 'number' &&
        Math.abs(item.stock_unit_price - newStockUnitPrice) < 0.01;
      const alreadySameConversion =
        Boolean(item.stock_unit) &&
        sameStockUnit &&
        item.stock_conversion_factor === dec.conversionFactor &&
        item.stock_quantity === newStockQty &&
        sameStockUnitPrice &&
        (targetInv ? item.inventory_item_id === targetInv.id : true) &&
        (!targetInv || normalizeUnitToken(targetInv.unit) === normalizeUnitToken(dec.stockUnit));

      if (alreadySameConversion) {
        return item;
      }

      purchaseChanged = true;
      appliedLinesCount += 1;

      if (targetInv) {
        const prevUnitNorm = normalizeUnitToken(targetInv.unit);
        const nextUnitNorm = normalizeUnitToken(dec.stockUnit);

        if (prevInv && prevInv.id !== targetInv.id) {
          // Moving stock link from old item to matched HPP item
          prevInv.current_stock = Math.max(
            0,
            roundTo2(prevInv.current_stock - prevEffectiveQty)
          );
          prevInv.updated_at = nowIso;
          touchedInventoryIds.add(prevInv.id);

          targetInv.current_stock = Math.max(
            0,
            roundTo2(targetInv.current_stock + newStockQty)
          );
        } else if (prevInv && prevInv.id === targetInv.id) {
          // Replace previous un-converted contribution with exact converted quantity
          const delta = roundTo2(newStockQty - prevEffectiveQty);
          targetInv.current_stock = Math.max(0, roundTo2(targetInv.current_stock + delta));
        } else {
          // Was unlinked previously -> add converted stock now
          targetInv.current_stock = Math.max(
            0,
            roundTo2(targetInv.current_stock + newStockQty)
          );
        }

        if (prevUnitNorm !== nextUnitNorm) {
          targetInv.unit = dec.stockUnit;
          // If converting an item's unit from container (e.g. pcs) to ml/gr, rescale min threshold sensibly
          if (
            !isBaseHppUnit(prevUnitNorm) &&
            (nextUnitNorm === 'ml' || nextUnitNorm === 'gr') &&
            targetInv.min_stock_threshold > 0 &&
            targetInv.min_stock_threshold < dec.conversionFactor
          ) {
            targetInv.min_stock_threshold = Math.max(
              100,
              Math.round(targetInv.min_stock_threshold * dec.conversionFactor)
            );
          }
        }

        if (newStockUnitPrice > 0) {
          const prevLatest = latestPriceByInv.get(targetInv.id);
          if (!prevLatest || purchaseTs >= prevLatest.ts) {
            latestPriceByInv.set(targetInv.id, { ts: purchaseTs, unitPrice: newStockUnitPrice });
          }
        }

        targetInv.updated_at = nowIso;
        touchedInventoryIds.add(targetInv.id);
      }

      return {
        ...item,
        // Preserve original finance fields strictly untouched:
        quantity: item.quantity,
        unit: item.unit,
        unit_price: item.unit_price,
        inventory_item_id: targetInv ? targetInv.id : item.inventory_item_id,
        stock_unit: dec.stockUnit,
        stock_conversion_factor: dec.conversionFactor,
        stock_quantity: newStockQty,
        stock_unit_price: newStockUnitPrice,
      };
    });

    if (purchaseChanged) {
      touchedPurchaseIds.add(purchase.id);
      return {
        ...purchase,
        // Preserve original invoice total_cost strictly untouched:
        total_cost: purchase.total_cost,
        items: nextItems,
      };
    }
    return purchase;
  });

  // Apply winning newest HPP unit prices to touched inventory items
  for (const [invId, entry] of latestPriceByInv.entries()) {
    const inv = invById.get(invId);
    if (inv) {
      inv.last_purchase_price = entry.unitPrice;
      touchedInventoryIds.add(invId);
    }
  }

  return {
    nextPurchases,
    nextInventory,
    touchedPurchaseIds: Array.from(touchedPurchaseIds),
    touchedInventoryIds: Array.from(touchedInventoryIds),
    appliedLinesCount,
  };
}
