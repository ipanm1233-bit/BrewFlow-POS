import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { InventoryPrepComponent } from '../types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PREP_COMPONENTS_TABLE = 'inventory_prep_components';

export function isUuidLike(value: string): boolean {
  return UUID_REGEX.test(String(value ?? '').trim());
}

export function mapInventoryPrepComponentRow(
  row: Record<string, unknown>
): InventoryPrepComponent | null {
  const prepItemId = typeof row.prep_item_id === 'string' ? row.prep_item_id.trim() : '';
  const componentItemId =
    typeof row.component_item_id === 'string' ? row.component_item_id.trim() : '';
  const quantity = Number(row.quantity_per_unit);
  if (!prepItemId || !componentItemId || !Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }
  return {
    id: typeof row.id === 'string' ? row.id : `prep-${prepItemId}-${componentItemId}`,
    prep_item_id: prepItemId,
    component_item_id: componentItemId,
    quantity_per_unit: quantity,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

export function isMissingPrepTableError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = (error.message ?? '').toLowerCase();
  const code = String(error.code ?? '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    message.includes('could not find the table') ||
    message.includes('does not exist') ||
    message.includes('schema cache')
  );
}

let prepTableAvailable = true;

/**
 * Mengambil seluruh relasi prep -> bahan induk. Tabel ini opsional: bila SQL
 * `20261211_p3_inventory_prep_components.sql` belum dijalankan, aplikasi tetap
 * berjalan seperti sebelumnya (tanpa perhitungan stok prep).
 */
export async function fetchInventoryPrepComponents(): Promise<InventoryPrepComponent[]> {
  if (!prepTableAvailable || !isSupabaseConfigured || !supabase) return [];

  try {
    const { data, error } = await supabase
      .from(PREP_COMPONENTS_TABLE)
      .select('*')
      .limit(2000);

    if (error) {
      if (isMissingPrepTableError(error)) {
        prepTableAvailable = false;
      }
      return [];
    }

    if (!Array.isArray(data)) return [];
    return data
      .map((row) => mapInventoryPrepComponentRow(row as Record<string, unknown>))
      .filter((row): row is InventoryPrepComponent => Boolean(row));
  } catch {
    return [];
  }
}

export interface PrepComponentDraft {
  component_item_id: string;
  quantity_per_unit: number;
}

export interface SavePrepComponentsResult {
  ok: boolean;
  components: InventoryPrepComponent[];
  error?: string;
}

function buildLocalComponents(
  prepItemId: string,
  drafts: PrepComponentDraft[]
): InventoryPrepComponent[] {
  return drafts.map((draft, index) => ({
    id: `prep-${prepItemId}-${draft.component_item_id}-${index}`,
    prep_item_id: prepItemId,
    component_item_id: draft.component_item_id,
    quantity_per_unit: draft.quantity_per_unit,
    updated_at: new Date().toISOString(),
  }));
}

/**
 * Mengganti seluruh komponen prep untuk satu item (delete + insert) agar hasil
 * akhirnya persis sama dengan yang diatur pengguna.
 */
export async function replaceInventoryPrepComponentsForItem(params: {
  prepItemId: string;
  drafts: PrepComponentDraft[];
  enableSupabaseSync?: boolean;
}): Promise<SavePrepComponentsResult> {
  const { prepItemId, drafts, enableSupabaseSync = false } = params;
  const cleaned = drafts
    .map((draft) => ({
      component_item_id: String(draft.component_item_id ?? '').trim(),
      quantity_per_unit: Number(draft.quantity_per_unit),
    }))
    .filter(
      (draft) =>
        draft.component_item_id &&
        draft.component_item_id !== prepItemId &&
        Number.isFinite(draft.quantity_per_unit) &&
        draft.quantity_per_unit > 0
    );

  const local = buildLocalComponents(prepItemId, cleaned);

  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { ok: true, components: local };
  }

  if (!prepTableAvailable) {
    return {
      ok: false,
      components: local,
      error:
        'Tabel inventory_prep_components belum ada di Supabase. Jalankan supabase/20261211_p3_inventory_prep_components.sql di SQL Editor.',
    };
  }

  if (!isUuidLike(prepItemId)) {
    return {
      ok: false,
      components: local,
      error: 'Sinkronkan item inventori ke Supabase terlebih dahulu sebelum mengatur bahan prep.',
    };
  }

  if (cleaned.some((draft) => !isUuidLike(draft.component_item_id))) {
    return {
      ok: false,
      components: local,
      error: 'Sebagian bahan prep belum tersinkron ke Supabase. Muat ulang data lalu coba lagi.',
    };
  }

  try {
    const { error: deleteError } = await supabase
      .from(PREP_COMPONENTS_TABLE)
      .delete()
      .eq('prep_item_id', prepItemId);

    if (deleteError) {
      if (isMissingPrepTableError(deleteError)) prepTableAvailable = false;
      return {
        ok: false,
        components: local,
        error: deleteError.message || 'Gagal memperbarui bahan prep di Supabase.',
      };
    }

    if (cleaned.length === 0) {
      return { ok: true, components: [] };
    }

    const { data, error } = await supabase
      .from(PREP_COMPONENTS_TABLE)
      .insert(
        cleaned.map((draft) => ({
          prep_item_id: prepItemId,
          component_item_id: draft.component_item_id,
          quantity_per_unit: draft.quantity_per_unit,
          updated_at: new Date().toISOString(),
        }))
      )
      .select('*');

    if (error) {
      if (isMissingPrepTableError(error)) prepTableAvailable = false;
      return {
        ok: false,
        components: local,
        error: error.message || 'Gagal menyimpan bahan prep di Supabase.',
      };
    }

    const saved = (Array.isArray(data) ? data : [])
      .map((row) => mapInventoryPrepComponentRow(row as Record<string, unknown>))
      .filter((row): row is InventoryPrepComponent => Boolean(row));

    return { ok: true, components: saved.length > 0 ? saved : local };
  } catch (err) {
    return {
      ok: false,
      components: local,
      error: err instanceof Error ? err.message : 'Gagal menyimpan bahan prep.',
    };
  }
}

/** Dipakai saat item inventori dihapus lokal (Supabase memakai ON DELETE CASCADE). */
export function removePrepComponentsForItemLocal(
  components: InventoryPrepComponent[],
  itemId: string
): InventoryPrepComponent[] {
  return components.filter(
    (link) => link.prep_item_id !== itemId && link.component_item_id !== itemId
  );
}

/** Menggabungkan hasil simpan ke state tanpa menimpa relasi item lain. */
export function mergePrepComponentsForItem(
  allComponents: InventoryPrepComponent[],
  prepItemId: string,
  nextComponents: InventoryPrepComponent[]
): InventoryPrepComponent[] {
  const others = allComponents.filter((link) => link.prep_item_id !== prepItemId);
  return [...others, ...nextComponents];
}
