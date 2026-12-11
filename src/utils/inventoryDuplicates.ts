import type { InventoryItem } from '../types';

export interface InventoryDuplicateCandidate {
  item: InventoryItem;
  score: number;
  reason: 'exact' | 'similar';
}

const UNIT_ALIASES: Record<string, string> = {
  gram: 'gr',
  grams: 'gr',
  g: 'gr',
  gr: 'gr',
  kilogram: 'kg',
  kg: 'kg',
  mililiter: 'ml',
  milliliter: 'ml',
  ml: 'ml',
  liter: 'l',
  litre: 'l',
  l: 'l',
  pcs: 'pcs',
  pc: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  box: 'box',
  pack: 'pack',
  pak: 'pack',
  botol: 'botol',
  unit: 'unit',
};

function stripParenthetical(name: string): string {
  return name.replace(/\([^)]*\)/g, ' ');
}

/**
 * Normalisasi nama item untuk deteksi duplikat:
 * - huruf kecil, tanpa aksen/tanda baca
 * - keterangan dalam kurung dibuang (mis. "(Prep 1:3)", "(16oz)")
 */
export function normalizeInventoryName(rawName: string): string {
  return stripParenthetical(String(rawName ?? ''))
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizeInventoryUnit(rawUnit: string): string {
  const normalized = String(rawUnit ?? '').trim().toLowerCase();
  return UNIT_ALIASES[normalized] ?? normalized;
}

function tokenize(normalizedName: string): Set<string> {
  if (!normalizedName) return new Set();
  return new Set(normalizedName.split(' ').filter((token) => token.length > 1));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Mencari item inventori yang kemungkinan besar sama dengan nama yang baru
 * diketik, agar pembelian tidak membuat item baru yang sebenarnya sudah ada.
 */
export function findSimilarInventoryItems(params: {
  name: string;
  unit?: string;
  inventory: InventoryItem[];
  excludeIds?: ReadonlySet<string> | string[];
  limit?: number;
  minScore?: number;
}): InventoryDuplicateCandidate[] {
  const { name, unit, inventory } = params;
  const limit = params.limit ?? 3;
  const minScore = params.minScore ?? 0.6;
  const excluded = params.excludeIds
    ? params.excludeIds instanceof Set
      ? params.excludeIds
      : new Set(params.excludeIds)
    : new Set<string>();

  const normalizedName = normalizeInventoryName(name);
  if (!normalizedName) return [];

  const nameTokens = tokenize(normalizedName);
  const normalizedUnit = unit ? normalizeInventoryUnit(unit) : '';
  const candidates: InventoryDuplicateCandidate[] = [];

  for (const item of inventory) {
    if (excluded.has(item.id)) continue;
    const existingName = normalizeInventoryName(item.name);
    if (!existingName) continue;

    const sameUnit =
      normalizedUnit !== '' && normalizeInventoryUnit(item.unit) === normalizedUnit;

    let score = 0;
    let reason: InventoryDuplicateCandidate['reason'] = 'similar';

    if (existingName === normalizedName) {
      score = sameUnit ? 1 : 0.95;
      reason = 'exact';
    } else if (
      existingName.includes(normalizedName) ||
      normalizedName.includes(existingName)
    ) {
      score = 0.85;
    } else {
      const similarity = jaccardSimilarity(nameTokens, tokenize(existingName));
      if (similarity >= 0.5) {
        score = 0.5 + similarity * 0.4;
      }
    }

    if (score < minScore) continue;
    if (sameUnit) score = Math.min(1, score + 0.02);

    candidates.push({ item, score, reason });
  }

  return candidates
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .slice(0, limit);
}

/** Duplikat kuat: nama ternormalisasi sama dan satuan sama. */
export function findExactInventoryDuplicate(
  name: string,
  unit: string,
  inventory: InventoryItem[]
): InventoryItem | null {
  const normalizedName = normalizeInventoryName(name);
  const normalizedUnit = normalizeInventoryUnit(unit);
  if (!normalizedName) return null;
  return (
    inventory.find(
      (item) =>
        normalizeInventoryName(item.name) === normalizedName &&
        normalizeInventoryUnit(item.unit) === normalizedUnit
    ) ?? null
  );
}
