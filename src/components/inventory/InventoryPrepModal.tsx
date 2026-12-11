import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { InventoryItem, InventoryPrepComponent } from '../../types';
import type { PrepComponentDraft } from '../../services/inventoryPrepService';
import { ModalPortal } from '../common/ModalPortal';
import { SearchableSelect } from '../common/SearchableSelect';

interface InventoryPrepModalProps {
  isOpen: boolean;
  prepItem: InventoryItem | null;
  inventory: InventoryItem[];
  links: InventoryPrepComponent[];
  onClose: () => void;
  onSave: (drafts: PrepComponentDraft[]) => Promise<{ ok: boolean; error?: string }>;
}

interface DraftRow {
  rowId: string;
  component_item_id: string;
  quantity: string;
}

function createRow(partial?: Partial<DraftRow>): DraftRow {
  return {
    rowId: `prep-row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    component_item_id: '',
    quantity: '',
    ...partial,
  };
}

export function InventoryPrepModal({
  isOpen,
  prepItem,
  inventory,
  links,
  onClose,
  onSave,
}: InventoryPrepModalProps) {
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !prepItem) return;
    const existing = links
      .filter((link) => link.prep_item_id === prepItem.id)
      .map((link) =>
        createRow({
          component_item_id: link.component_item_id,
          quantity: String(link.quantity_per_unit),
        })
      );
    setRows(existing.length > 0 ? existing : [createRow()]);
    setErrorMsg(null);
    setSaving(false);
  }, [isOpen, prepItem, links]);

  const componentOptions = useMemo(() => {
    if (!prepItem) return [];
    return inventory
      .filter(
        (item) =>
          item.id !== prepItem.id &&
          (item.category_type === 'raw_material' || item.category_type === 'packaging')
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [inventory, prepItem]);

  const itemById = useMemo(() => new Map(inventory.map((item) => [item.id, item])), [inventory]);

  if (!isOpen || !prepItem) return null;

  const updateRow = (rowId: string, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));
  };

  const addRow = () => setRows((prev) => [...prev, createRow()]);

  const removeRow = (rowId: string) => {
    setRows((prev) => (prev.length <= 1 ? [createRow()] : prev.filter((row) => row.rowId !== rowId)));
  };

  const previewQty = (() => {
    let possible = Number.POSITIVE_INFINITY;
    let limitingName = '';
    for (const row of rows) {
      const component = itemById.get(row.component_item_id);
      const perUnit = Number(row.quantity);
      if (!component || !Number.isFinite(perUnit) || perUnit <= 0) continue;
      const units = Math.max(0, Number(component.current_stock) || 0) / perUnit;
      if (units < possible) {
        possible = units;
        limitingName = component.name;
      }
    }
    if (!Number.isFinite(possible)) return null;
    return { units: Math.max(0, Math.floor(possible * 100) / 100), limitingName };
  })();

  const handleSubmit = async () => {
    const cleaned: PrepComponentDraft[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
      if (!row.component_item_id) continue;
      const quantity = Number(row.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        setErrorMsg('Jumlah bahan per 1 satuan prep harus lebih dari 0.');
        return;
      }
      if (row.component_item_id === prepItem.id) {
        setErrorMsg('Item prep tidak boleh menjadi bahan dirinya sendiri.');
        return;
      }
      if (seen.has(row.component_item_id)) {
        setErrorMsg('Bahan yang sama tidak boleh dipilih dua kali.');
        return;
      }
      seen.add(row.component_item_id);
      cleaned.push({ component_item_id: row.component_item_id, quantity_per_unit: quantity });
    }

    setSaving(true);
    setErrorMsg(null);
    const result = await onSave(cleaned);
    setSaving(false);
    if (!result.ok) {
      setErrorMsg(result.error ?? 'Gagal menyimpan bahan prep.');
      return;
    }
    onClose();
  };

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Bahan penyusun ${prepItem.name}`}
          className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#1A2E26]">Bahan Penyusun (Prep)</h2>
              <p className="mt-0.5 text-[11px] text-[#6B7280]">
                {prepItem.name} · stok fisik {prepItem.current_stock} {prepItem.unit}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup"
              className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F6F5]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mt-3 rounded-xl bg-[#E6F5EE]/70 px-3 py-2 text-[11px] leading-relaxed text-[#1A2E26]">
            Isi berapa banyak bahan induk yang dibutuhkan untuk membuat <b>1 {prepItem.unit}</b>{' '}
            {prepItem.name}. Stok prep akan dihitung sebagai stok fisik + hasil yang masih bisa
            dibuat dari bahan tersebut, sehingga alert &amp; kunci menu tidak muncul selama bahan
            induk masih ada.
          </p>

          <div className="mt-4 space-y-2.5">
            {rows.map((row, index) => {
              const selected = itemById.get(row.component_item_id);
              return (
                <div key={row.rowId} className="rounded-xl border border-[#E5E7EB] p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_120px_36px]">
                    <div>
                      <label
                        htmlFor={`prep-component-${index}`}
                        className="block text-[10px] font-medium text-[#6B7280]"
                      >
                        Bahan induk
                      </label>
                      <SearchableSelect
                        id={`prep-component-${index}`}
                        value={row.component_item_id}
                        onChange={(event) =>
                          updateRow(row.rowId, { component_item_id: event.target.value })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                      >
                        <option value="">Pilih bahan…</option>
                        {componentOptions.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.name} ({option.current_stock} {option.unit})
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>
                    <div>
                      <label
                        htmlFor={`prep-qty-${index}`}
                        className="block text-[10px] font-medium text-[#6B7280]"
                      >
                        Qty / 1 {prepItem.unit}
                      </label>
                      <div className="mt-1 flex items-center gap-1">
                        <input
                          id={`prep-qty-${index}`}
                          type="number"
                          min="0"
                          step="any"
                          value={row.quantity}
                          onChange={(event) =>
                            updateRow(row.rowId, { quantity: event.target.value })
                          }
                          placeholder="0"
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs tabular-nums text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                        />
                        <span className="text-[10px] text-[#6B7280]">
                          {selected?.unit ?? 'unit'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeRow(row.rowId)}
                      aria-label="Hapus bahan"
                      className="mt-4 inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={addRow}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[#109A58]/40 px-3 py-1.5 text-[11px] font-semibold text-[#109A58] hover:bg-[#E6F5EE]"
          >
            <Plus className="h-3.5 w-3.5" /> Tambah bahan
          </button>

          {previewQty && (
            <p className="mt-3 rounded-lg bg-[#F4F6F5] px-3 py-2 text-[11px] text-[#1A2E26]">
              Perkiraan hasil: <b>{previewQty.units.toLocaleString('id-ID')} {prepItem.unit}</b>{' '}
              bisa dibuat dari stok saat ini
              {previewQty.limitingName ? ` (dibatasi ${previewQty.limitingName})` : ''}.
            </p>
          )}

          {errorMsg && (
            <p className="mt-3 rounded-lg bg-[#FEF2F2] px-3 py-2 text-[11px] font-medium text-[#B91C1C]">
              {errorMsg}
            </p>
          )}

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl border border-[#E5E7EB] px-4 text-xs font-semibold text-[#374151] hover:bg-[#F4F6F5]"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={saving}
              className="h-9 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0E7A45] disabled:opacity-60"
            >
              {saving ? 'Menyimpan…' : 'Simpan Bahan Prep'}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
