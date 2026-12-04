import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Lock,
  RefreshCw,
  Scale,
  Sparkles,
  X,
} from 'lucide-react';
import type { InventoryItem } from '../../types';
import { formatDateTime, formatRupiah } from '../../utils/format';
import {
  HPP_STOCK_UNITS,
  type PurchaseUnitConversionDecision,
  type PurchaseUnitConversionProposal,
} from '../../utils/purchaseUnitConversion';
import { ModalPortal } from '../common/ModalPortal';
import { SearchableSelect } from '../common/SearchableSelect';

interface DraftRowState {
  selected: boolean;
  factor: string;
  stockUnit: string;
  targetInventoryItemId: string;
}

export interface PurchaseUnitConversionModalProps {
  proposals: PurchaseUnitConversionProposal[];
  inventory: InventoryItem[];
  onClose: () => void;
  onApply: (decisions: PurchaseUnitConversionDecision[]) => Promise<void>;
}

function formatUnitCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return 'Rp 0';
  if (value >= 100) return formatRupiah(Math.round(value));
  return `Rp ${value.toLocaleString('id-ID', {
    minimumFractionDigits: value < 10 ? 2 : 1,
    maximumFractionDigits: 2,
  })}`;
}

export function PurchaseUnitConversionModal({
  proposals,
  inventory,
  onClose,
  onApply,
}: PurchaseUnitConversionModalProps) {
  const pendingCount = useMemo(
    () => proposals.filter((p) => p.needsConversion).length,
    [proposals]
  );
  const [filterMode, setFilterMode] = useState<'pending' | 'all'>(
    pendingCount > 0 ? 'pending' : 'all'
  );
  const [applying, setApplying] = useState(false);

  const [drafts, setDrafts] = useState<Record<string, DraftRowState>>(() => {
    const init: Record<string, DraftRowState> = {};
    for (const p of proposals) {
      init[p.key] = {
        selected: p.needsConversion,
        factor: String(p.suggestedConversionFactor),
        stockUnit: p.suggestedStockUnit,
        targetInventoryItemId: p.suggestedInventoryItemId ?? '',
      };
    }
    return init;
  });

  const visibleProposals = useMemo(
    () =>
      filterMode === 'pending'
        ? proposals.filter((p) => p.needsConversion)
        : proposals,
    [filterMode, proposals]
  );

  const consumableInventory = useMemo(
    () =>
      inventory
        .filter((inv) => inv.category_type !== 'asset')
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [inventory]
  );

  const selectedCount = useMemo(
    () =>
      proposals.filter((p) => {
        const d = drafts[p.key];
        return Boolean(d?.selected && Number(d.factor) > 0 && d.stockUnit.trim());
      }).length,
    [drafts, proposals]
  );

  const allVisibleSelected =
    visibleProposals.length > 0 &&
    visibleProposals.every((p) => Boolean(drafts[p.key]?.selected));

  const handleToggleAllVisible = (checked: boolean) => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const p of visibleProposals) {
        if (next[p.key]) {
          next[p.key] = { ...next[p.key], selected: checked };
        }
      }
      return next;
    });
  };

  const handleUpdateDraft = (key: string, patch: Partial<DraftRowState>) => {
    setDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? {
          selected: true,
          factor: '1',
          stockUnit: 'pcs',
          targetInventoryItemId: '',
        }),
        ...patch,
      },
    }));
  };

  const handleApplyClick = async () => {
    const decisions: PurchaseUnitConversionDecision[] = [];
    for (const p of proposals) {
      const d = drafts[p.key];
      if (!d?.selected) continue;
      const factor = Number(d.factor);
      if (!Number.isFinite(factor) || factor <= 0 || !d.stockUnit.trim()) continue;
      decisions.push({
        purchaseId: p.purchaseId,
        lineIndex: p.lineIndex,
        targetInventoryItemId: d.targetInventoryItemId || null,
        stockUnit: d.stockUnit.trim(),
        conversionFactor: factor,
      });
    }
    if (decisions.length === 0) return;

    setApplying(true);
    try {
      await onApply(decisions);
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return (
    <ModalPortal>
      <div
        data-testid="purchase-unit-conversion-modal"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-5"
      >
        <div className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-[#E5E7EB] bg-white shadow-2xl">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] bg-[#F8FAF9] px-5 py-4 sm:px-6">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#E6F5EE] text-[#109A58]">
                <Scale className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#1A2E26]">
                  Konversi Satuan Keuangan ke Stok Inventori &amp; HPP
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[#4B5563]">
                  Sesuaikan isi bersih per satuan beli (misal Galon = 19.000 ml, Susu 1L = 1.000 ml,
                  Kopi 1 kg = 1.000 gr) agar pemotongan stok POS &amp; perhitungan HPP akurat.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal konversi satuan"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#6B7280] hover:bg-[#E5E7EB]/60 hover:text-[#1A2E26]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Guarantee Banner + Filter Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-5 py-3 sm:px-6">
            <div className="flex items-center gap-2 rounded-xl border border-[#109A58]/25 bg-[#E6F5EE]/70 px-3 py-2 text-xs text-[#1A2E26]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[#109A58]" />
              <span>
                <strong>Qty Asli &amp; Total Biaya Keuangan tidak akan berubah.</strong> Konversi
                hanya memperbarui jumlah stok &amp; harga pokok per satuan HPP di Inventori.
              </span>
            </div>

            <div className="flex items-center gap-1.5 rounded-xl bg-[#F4F6F5] p-1">
              <button
                type="button"
                data-testid="conversion-filter-pending"
                onClick={() => setFilterMode('pending')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filterMode === 'pending'
                    ? 'bg-white text-[#1A2E26] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#1A2E26]'
                }`}
              >
                Perlu Disesuaikan ({pendingCount})
              </button>
              <button
                type="button"
                data-testid="conversion-filter-all"
                onClick={() => setFilterMode('all')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filterMode === 'all'
                    ? 'bg-white text-[#1A2E26] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#1A2E26]'
                }`}
              >
                Semua Item ({proposals.length})
              </button>
            </div>
          </div>

          {/* Table */}
          <div className="flex-1 overflow-auto px-5 py-4 sm:px-6">
            {visibleProposals.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#D1D5DB] bg-[#F8FAF9] py-12 text-center">
                <CheckCircle2 className="h-10 w-10 text-[#109A58]" />
                <p className="mt-3 text-sm font-semibold text-[#1A2E26]">
                  Seluruh data Keuangan sudah sesuai dengan satuan HPP!
                </p>
                <p className="mt-1 max-w-md text-xs text-[#6B7280]">
                  Anda tetap dapat membuka tab &quot;Semua Item&quot; untuk meninjau atau mengubah
                  faktor konversi kapan saja.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-[#E5E7EB]">
                <table className="w-full min-w-[860px] text-left text-xs">
                  <thead className="border-b border-[#E5E7EB] bg-[#F8FAF9] text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                    <tr>
                      <th className="w-10 px-3 py-3 text-center">
                        <input
                          type="checkbox"
                          aria-label="Pilih semua baris"
                          checked={allVisibleSelected}
                          onChange={(e) => handleToggleAllVisible(e.target.checked)}
                          className="h-4 w-4 accent-[#109A58]"
                        />
                      </th>
                      <th className="px-3 py-3">Item &amp; Nota Keuangan</th>
                      <th className="px-3 py-3">Data Keuangan Asli (Tetap)</th>
                      <th className="px-3 py-3">Isi per 1 Qty Asli &amp; Satuan HPP</th>
                      <th className="px-3 py-3">Target Inventori HPP</th>
                      <th className="px-3 py-3 text-right">Hasil Stok &amp; HPP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] bg-white">
                    {visibleProposals.map((p) => {
                      const d = drafts[p.key] ?? {
                        selected: p.needsConversion,
                        factor: String(p.suggestedConversionFactor),
                        stockUnit: p.suggestedStockUnit,
                        targetInventoryItemId: p.suggestedInventoryItemId ?? '',
                      };
                      const numFactor = Math.max(0, Number(d.factor) || 0);
                      const convertedQty = Math.round(p.originalQuantity * numFactor * 100) / 100;
                      const convertedUnitCost =
                        convertedQty > 0
                          ? Math.round((p.originalLineTotal / convertedQty) * 100) / 100
                          : 0;

                      return (
                        <tr
                          key={p.key}
                          data-testid={`conversion-row-${p.purchaseId}-${p.lineIndex}`}
                          className={d.selected ? 'bg-[#F8FCFA]' : 'bg-white opacity-75'}
                        >
                          <td className="px-3 py-3 text-center align-top">
                            <input
                              type="checkbox"
                              aria-label={`Pilih ${p.itemName}`}
                              checked={d.selected}
                              onChange={(e) =>
                                handleUpdateDraft(p.key, { selected: e.target.checked })
                              }
                              className="mt-1 h-4 w-4 accent-[#109A58]"
                            />
                          </td>

                          <td className="px-3 py-3 align-top">
                            <p className="font-semibold text-[#1A2E26]">{p.itemName}</p>
                            <p className="mt-0.5 text-[11px] text-[#6B7280]">
                              {p.invoiceNumber} · {p.supplierName} · {formatDateTime(p.purchaseDate)}
                            </p>
                            <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#0D8A4E]">
                              <Sparkles className="h-3 w-3 shrink-0" />
                              <span>{p.reason}</span>
                            </p>
                          </td>

                          <td className="px-3 py-3 align-top">
                            <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-2">
                              <p className="font-bold text-[#1A2E26] tabular-nums">
                                {p.originalQuantity.toLocaleString('id-ID')} {p.originalUnit}
                              </p>
                              <p className="mt-0.5 text-[11px] font-medium text-[#4B5563] tabular-nums">
                                Total: {formatRupiah(p.originalLineTotal)}
                              </p>
                              <p className="mt-0.5 text-[10px] text-[#6B7280]">
                                Tidak diubah
                              </p>
                            </div>
                          </td>

                          <td className="px-3 py-3 align-top">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-[#6B7280] whitespace-nowrap">
                                1 {p.originalUnit} =
                              </span>
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                aria-label={`Faktor konversi ${p.itemName}`}
                                data-testid={`conversion-factor-${p.purchaseId}-${p.lineIndex}`}
                                value={d.factor}
                                onChange={(e) =>
                                  handleUpdateDraft(p.key, {
                                    factor: e.target.value,
                                    selected: true,
                                  })
                                }
                                className="h-8 w-24 rounded-lg border border-[#D1D5DB] bg-white px-2 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                              />
                              <SearchableSelect
                                aria-label={`Satuan HPP ${p.itemName}`}
                                data-testid={`conversion-unit-${p.purchaseId}-${p.lineIndex}`}
                                value={d.stockUnit}
                                onChange={(e) =>
                                  handleUpdateDraft(p.key, {
                                    stockUnit: e.target.value,
                                    selected: true,
                                  })
                                }
                                className="h-8 rounded-lg border border-[#D1D5DB] bg-white px-2 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                              >
                                {HPP_STOCK_UNITS.map((u) => (
                                  <option key={u} value={u}>
                                    {u}
                                  </option>
                                ))}
                                {!HPP_STOCK_UNITS.includes(d.stockUnit as (typeof HPP_STOCK_UNITS)[number]) && (
                                  <option value={d.stockUnit}>{d.stockUnit}</option>
                                )}
                              </SearchableSelect>
                            </div>
                          </td>

                          <td className="px-3 py-3 align-top">
                            <SearchableSelect
                              aria-label={`Item inventori tujuan ${p.itemName}`}
                              value={d.targetInventoryItemId}
                              onChange={(e) => {
                                const nextId = e.target.value;
                                const inv = consumableInventory.find((item) => item.id === nextId);
                                handleUpdateDraft(p.key, {
                                  targetInventoryItemId: nextId,
                                  stockUnit: inv?.unit || d.stockUnit,
                                  selected: true,
                                });
                              }}
                              className="h-8 w-56 rounded-lg border border-[#D1D5DB] bg-white px-2 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                            >
                              <option value="">-- Simpan konversi saja --</option>
                              {consumableInventory.map((inv) => (
                                <option key={inv.id} value={inv.id}>
                                  {inv.name} ({inv.unit})
                                </option>
                              ))}
                            </SearchableSelect>
                          </td>

                          <td className="px-3 py-3 text-right align-top">
                            <div className="inline-flex flex-col items-end">
                              <span className="inline-flex items-center gap-1 font-bold text-[#109A58] tabular-nums">
                                <ArrowRight className="h-3 w-3" />
                                {convertedQty.toLocaleString('id-ID')} {d.stockUnit}
                              </span>
                              <span className="mt-0.5 text-[11px] font-medium text-[#1A2E26] tabular-nums">
                                HPP: {formatUnitCost(convertedUnitCost)}/{d.stockUnit}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-[#F8FAF9] px-5 py-3.5 sm:px-6">
            <p className="text-xs text-[#4B5563]">
              <strong className="text-[#1A2E26]">{selectedCount}</strong> item dipilih untuk
              disesuaikan ke Inventori &amp; HPP (Qty asli &amp; total biaya tetap utuh).
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={applying}
                className="h-9 rounded-full border border-[#D1D5DB] bg-white px-4 text-xs font-semibold text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                data-testid="apply-unit-conversions-btn"
                disabled={applying || selectedCount === 0}
                onClick={() => void handleApplyClick()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${applying ? 'animate-spin' : ''}`} />
                <span>
                  {applying
                    ? 'Menerapkan Konversi...'
                    : `Terapkan Konversi (${selectedCount} Item)`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
