import type { Category, MenuItem } from '../types';

export const ALL_CATEGORY_TAB: Category = {
  id: 'all',
  name: 'Semua',
  icon_name: 'grid',
  sort_order: 0,
};

const COFFEE_NAME_REGEX = /kopi|espresso|coffee|latte|cappuccino|americano|brew/i;
const NON_COFFEE_NAME_REGEX = /non[\s-]?kopi|non[\s-]?coffee|teh|tea|matcha|cokelat|choco|minuman|drink|juice|jus|squash|mocktail|milk/i;
const FOOD_NAME_REGEX = /makan|food|rice|nasi|mie|pasta|main\s*course|berat|kitchen|bowl|burger|sandwich/i;
const SNACK_NAME_REGEX = /snack|pastry|bakery|cake|roti|kue|croissant|camilan|cemilan|ringan|dessert|toast|waffle|light\s*bite/i;

/**
 * Guarantees the "Semua" (id: 'all') filter tab is always present at index 0
 * when categories are loaded from Supabase (where the DB table only stores real categories).
 */
export function ensureAllCategoryTab(categories: Category[]): Category[] {
  const seen = new Set<string>();
  const nonAll: Category[] = [];
  let explicitAll: Category | null = null;

  for (const cat of categories) {
    const cleanId = String(cat.id ?? '').trim();
    if (!cleanId || seen.has(cleanId)) continue;
    seen.add(cleanId);
    if (cleanId === 'all') {
      explicitAll = { ...cat, id: 'all', sort_order: 0 };
    } else {
      nonAll.push({ ...cat, id: cleanId });
    }
  }

  nonAll.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  return [explicitAll ?? ALL_CATEGORY_TAB, ...nonAll];
}

/**
 * Resolves a menu's raw `category_id` against the active `categories` list.
 * Handles:
 * 1. Exact ID match
 * 2. Case-insensitive / trimmed ID or category name match
 * 3. Legacy seed alias fallback (`cat-coffee`, `cat-non-coffee`, `cat-food`, `cat-snack`)
 *    when Supabase stores UUID or custom IDs (e.g. "Kopi & Espresso").
 */
export function resolveMenuCategoryId(
  rawCategoryId: string | null | undefined,
  categories: Category[]
): string {
  const raw = String(rawCategoryId ?? '').trim();
  const realCategories = categories.filter((c) => c.id !== 'all');
  if (!raw || realCategories.length === 0) return raw;

  // 1. Exact ID match
  const exact = realCategories.find((c) => c.id === raw);
  if (exact) return exact.id;

  // 2. Case-insensitive ID or Name match
  const normalized = raw.toLowerCase();
  const byIdCi = realCategories.find((c) => c.id.trim().toLowerCase() === normalized);
  if (byIdCi) return byIdCi.id;

  const byNameCi = realCategories.find((c) => c.name.trim().toLowerCase() === normalized);
  if (byNameCi) return byNameCi.id;

  // 3. Legacy seed alias mapping (e.g. menu accidentally saved with 'cat-coffee' while DB has UUID for 'Kopi & Espresso')
  if (normalized === 'cat-coffee' || normalized === 'coffee' || normalized === 'kopi') {
    const matched =
      realCategories.find((c) => COFFEE_NAME_REGEX.test(c.name) && !NON_COFFEE_NAME_REGEX.test(c.name)) ??
      realCategories.find((c) => c.icon_name === 'coffee');
    if (matched) return matched.id;
  }

  if (normalized === 'cat-non-coffee' || normalized === 'non-coffee' || normalized === 'non-kopi') {
    const matched =
      realCategories.find((c) => /non[\s-]?(kopi|coffee)/i.test(c.name)) ??
      realCategories.find((c) => c.icon_name === 'cup-soda') ??
      realCategories.find((c) => NON_COFFEE_NAME_REGEX.test(c.name));
    if (matched) return matched.id;
  }

  if (normalized === 'cat-food' || normalized === 'food' || normalized === 'makanan') {
    const matched =
      realCategories.find((c) => FOOD_NAME_REGEX.test(c.name)) ??
      realCategories.find((c) => c.icon_name === 'utensils');
    if (matched) return matched.id;
  }

  if (normalized === 'cat-snack' || normalized === 'snack' || normalized === 'pastry') {
    const matched =
      realCategories.find((c) => SNACK_NAME_REGEX.test(c.name)) ??
      realCategories.find((c) => c.icon_name === 'cookie');
    if (matched) return matched.id;
  }

  return raw;
}

/**
 * Checks whether a menu item belongs to the currently selected POS category tab.
 */
export function doesMenuMatchCategoryFilter(
  menu: Pick<MenuItem, 'category_id'>,
  selectedCategoryId: string,
  categories: Category[]
): boolean {
  if (!selectedCategoryId || selectedCategoryId === 'all') return true;
  if (menu.category_id === selectedCategoryId) return true;
  const resolved = resolveMenuCategoryId(menu.category_id, categories);
  return resolved === selectedCategoryId;
}

export function inferCategoryVisualTone(
  categoryId: string,
  categories: Category[]
): MenuItem['visual_tone'] {
  const resolvedId = resolveMenuCategoryId(categoryId, categories);
  const cat = categories.find((c) => c.id === resolvedId);
  if (cat) {
    if (cat.icon_name === 'utensils' || FOOD_NAME_REGEX.test(cat.name)) return 'savory';
    if (cat.icon_name === 'cookie' || SNACK_NAME_REGEX.test(cat.name)) return 'pastry';
    if (cat.icon_name === 'cup-soda' || /non[\s-]?(kopi|coffee)/i.test(cat.name)) return 'matcha';
    if (cat.icon_name === 'coffee' || COFFEE_NAME_REGEX.test(cat.name)) return 'latte';
  }
  const lower = categoryId.toLowerCase();
  if (lower.includes('food')) return 'savory';
  if (lower.includes('snack') || lower.includes('pastry')) return 'pastry';
  if (lower.includes('non-coffee')) return 'matcha';
  return 'latte';
}
