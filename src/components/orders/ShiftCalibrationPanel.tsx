import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Coffee,
  Droplets,
  Flame,
  Scale,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import type { CalibrationTasteResult, ShiftCalibrationRecord } from '../../types';
import { formatDateTime } from '../../utils/format';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../../utils/pagination';
import { canDeleteShiftCalibrations, getRoleDisplayLabel } from '../../utils/rbac';
import {
  convertGramsToInventoryUnit,
  getCoffeeBeanInventoryItems,
  getTasteResultLabel,
  resolveDefaultCoffeeBeanForMenu,
  summarizeShiftCalibrations,
  validateShiftCalibrationInput,
} from '../../utils/shiftCalibration';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { DataTablePagination } from '../common/DataTablePagination';
import { SearchableSelect } from '../common/SearchableSelect';

const TASTE_OPTIONS: Array<{
  value: CalibrationTasteResult;
  label: string;
  helper: string;
  activeClass: string;
}> = [
  {
    value: 'under',
    label: 'Under-Extracted',
    helper: 'Asam / encer',
    activeClass: 'border-[#F59E0B] bg-[#FFFBEB] text-[#B45309]',
  },
  {
    value: 'balanced',
    label: 'Pas / Dialed-In',
    helper: 'Siap jual',
    activeClass: 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]',
  },
  {
    value: 'over',
    label: 'Over-Extracted',
    helper: 'Pahit / terlalu pekat',
    activeClass: 'border-[#EF4444] bg-[#FEF2F2] text-[#DC2626]',
  },
];

function formatStockQty(value: number, unit: string): string {
  const formatted = Number.isInteger(value)
    ? value.toLocaleString('id-ID')
    : Number(value.toFixed(3)).toLocaleString('id-ID', { maximumFractionDigits: 3 });
  return `${formatted} ${unit}`;
}

export function ShiftCalibrationPanel() {
  const { user } = useAuth();
  const {
    activeCashierShift,
    setShiftModalMode,
    menus,
    inventory,
    shiftCalibrations,
    recordShiftCalibration,
    deleteShiftCalibration,
  } = useStore();

  const { beans: coffeeBeanItems } = useMemo(
    () => getCoffeeBeanInventoryItems(inventory),
    [inventory]
  );

  const [selectedMenuId, setSelectedMenuId] = useState<string>(() => menus[0]?.id ?? '');
  const [selectedBeanId, setSelectedBeanId] = useState<string>(() => {
    const firstMenu = menus[0];
    if (firstMenu) {
      const def = resolveDefaultCoffeeBeanForMenu(firstMenu, inventory);
      if (def.item) return def.item.id;
    }
    return coffeeBeanItems[0]?.id ?? '';
  });
  const [doseGrams, setDoseGrams] = useState<string>('18');
  const [shotsCount, setShotsCount] = useState<string>('2');
  const [yieldMl, setYieldMl] = useState<string>('36');
  const [extractionSeconds, setExtractionSeconds] = useState<string>('28');
  const [grindSetting, setGrindSetting] = useState<string>('');
  const [tasteResult, setTasteResult] = useState<CalibrationTasteResult>('balanced');
  const [notes, setNotes] = useState<string>('');

  const [historyScope, setHistoryScope] = useState<'active_shift' | 'all'>('active_shift');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [deletingRecord, setDeletingRecord] = useState<ShiftCalibrationRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Sync defaults when menus / inventory hydrate asynchronously from Supabase
  useEffect(() => {
    if ((!selectedMenuId || !menus.some((m) => m.id === selectedMenuId)) && menus[0]) {
      const firstMenu = menus[0];
      setSelectedMenuId(firstMenu.id);
      const resolved = resolveDefaultCoffeeBeanForMenu(firstMenu, inventory);
      if (resolved.item) {
        setSelectedBeanId(resolved.item.id);
        setDoseGrams(String(resolved.defaultDoseGrams));
      }
    }
  }, [menus, inventory, selectedMenuId]);

  useEffect(() => {
    if (
      (!selectedBeanId || !coffeeBeanItems.some((item) => item.id === selectedBeanId)) &&
      coffeeBeanItems[0]
    ) {
      setSelectedBeanId(coffeeBeanItems[0].id);
    }
  }, [coffeeBeanItems, selectedBeanId]);

  useEffect(() => {
    if (!activeCashierShift && historyScope === 'active_shift') {
      setHistoryScope('all');
    }
  }, [activeCashierShift, historyScope]);

  useEffect(() => {
    setCurrentPage(1);
  }, [historyScope, activeCashierShift?.id]);

  const handleMenuChange = (nextMenuId: string) => {
    setSelectedMenuId(nextMenuId);
    const chosenMenu = menus.find((m) => m.id === nextMenuId);
    if (chosenMenu) {
      const resolved = resolveDefaultCoffeeBeanForMenu(chosenMenu, inventory);
      if (resolved.item) {
        setSelectedBeanId(resolved.item.id);
      }
      if (resolved.defaultDoseGrams > 0) {
        setDoseGrams(String(resolved.defaultDoseGrams));
      }
    }
  };

  const selectedBean = inventory.find((item) => item.id === selectedBeanId);
  const parsedDose = Number(doseGrams) || 0;
  const parsedShots = Number(shotsCount) || 0;
  const parsedYield = yieldMl.trim() ? Number(yieldMl) : undefined;
  const parsedSeconds = extractionSeconds.trim() ? Number(extractionSeconds) : undefined;

  const previewValidation = useMemo(
    () =>
      validateShiftCalibrationInput(
        {
          shift: activeCashierShift,
          menuId: selectedMenuId,
          inventoryItemId: selectedBeanId,
          doseGrams: parsedDose,
          shotsCount: parsedShots,
          yieldMl: parsedYield,
          extractionSeconds: parsedSeconds,
          tasteResult,
        },
        inventory,
        menus
      ),
    [
      activeCashierShift,
      selectedMenuId,
      selectedBeanId,
      parsedDose,
      parsedShots,
      parsedYield,
      parsedSeconds,
      tasteResult,
      inventory,
      menus,
    ]
  );

  const activeShiftSummary = useMemo(
    () =>
      activeCashierShift
        ? summarizeShiftCalibrations(shiftCalibrations, activeCashierShift.id)
        : null,
    [shiftCalibrations, activeCashierShift]
  );

  const activeShiftMenuCount = useMemo(() => {
    if (!activeCashierShift) return 0;
    return new Set(
      shiftCalibrations.filter((c) => c.shift_id === activeCashierShift.id).map((c) => c.menu_id)
    ).size;
  }, [shiftCalibrations, activeCashierShift]);

  const filteredHistory = useMemo(() => {
    if (historyScope === 'active_shift' && activeCashierShift) {
      return shiftCalibrations.filter((c) => c.shift_id === activeCashierShift.id);
    }
    return shiftCalibrations;
  }, [shiftCalibrations, historyScope, activeCashierShift]);

  const paginatedHistory = useMemo(
    () => paginateItems(filteredHistory, currentPage, pageSize),
    [filteredHistory, currentPage, pageSize]
  );

  const canDelete = user ? canDeleteShiftCalibrations(user.role) : false;

  const projectedStockAfter = useMemo(() => {
    if (!selectedBean) return null;
    const totalGrams = Math.max(0, parsedDose * parsedShots);
    const deducted = convertGramsToInventoryUnit(totalGrams, selectedBean.unit);
    return {
      totalGrams: Number(totalGrams.toFixed(2)),
      deducted,
      afterStock: Number(Math.max(0, selectedBean.current_stock - deducted).toFixed(4)),
    };
  }, [selectedBean, parsedDose, parsedShots]);

  const handleSubmitCalibration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || submitting) return;
    setFeedback(null);
    setSubmitting(true);
    const res = await recordShiftCalibration({
      menuId: selectedMenuId,
      inventoryItemId: selectedBeanId,
      doseGrams: parsedDose,
      shotsCount: parsedShots,
      yieldMl: parsedYield,
      extractionSeconds: parsedSeconds,
      grindSetting: grindSetting.trim() || undefined,
      tasteResult,
      notes: notes.trim() || undefined,
      baristaId: user.id,
      baristaName: user.full_name,
      baristaRole: user.role,
    });
    setSubmitting(false);
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.message });
      return;
    }
    setFeedback({ type: 'success', text: res.message });
    setNotes('');
    if (activeCashierShift) {
      setHistoryScope('active_shift');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingRecord || !user || deleteBusy) return;
    setDeleteBusy(true);
    const res = await deleteShiftCalibration({
      calibrationId: deletingRecord.id,
      actorRole: user.role,
    });
    setDeleteBusy(false);
    setDeletingRecord(null);
    setFeedback({
      type: res.ok ? 'success' : 'error',
      text: res.message,
    });
  };

  return (
    <div data-testid="shift-calibration-panel" className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#6B7280]">
            <span>Status Shift Aktif</span>
            <Flame className="h-4 w-4 text-[#109A58]" />
          </div>
          {activeCashierShift ? (
            <>
              <p
                data-testid="calibration-shift-status"
                className="mt-1.5 text-base font-bold text-[#1A2E26]"
              >
                {activeShiftSummary && activeShiftSummary.count > 0
                  ? 'Sudah Dikalibrasi'
                  : 'Belum Dikalibrasi'}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                {activeCashierShift.shift_number} · {activeCashierShift.cashier_name}
              </p>
            </>
          ) : (
            <>
              <p
                data-testid="calibration-shift-status"
                className="mt-1.5 text-base font-bold text-[#D97706]"
              >
                Belum Ada Shift Aktif
              </p>
              <button
                type="button"
                data-testid="calibration-open-shift-btn"
                onClick={() => setShiftModalMode('start')}
                className="mt-1.5 text-xs font-semibold text-[#109A58] hover:underline"
              >
                Buka Shift Sekarang →
              </button>
            </>
          )}
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#6B7280]">
            <span>Biji Kopi Kalibrasi (Shift Ini)</span>
            <Scale className="h-4 w-4 text-[#109A58]" />
          </div>
          <p
            data-testid="calibration-shift-total-grams"
            className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums"
          >
            {(activeShiftSummary?.totalGrams ?? 0).toLocaleString('id-ID')} gram
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">
            Otomatis terpotong dari stok inventori
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#6B7280]">
            <span>Percobaan &amp; Menu Dial-In</span>
            <Coffee className="h-4 w-4 text-[#109A58]" />
          </div>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {activeShiftSummary?.totalShots ?? 0} shot
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
            {activeShiftMenuCount} menu · {activeShiftSummary?.dialedInCount ?? 0} dialed-in
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#6B7280]">
            <span>Sisa Stok Biji Kopi Dipilih</span>
            <Droplets className="h-4 w-4 text-[#109A58]" />
          </div>
          {selectedBean ? (
            <>
              <p
                data-testid="calibration-selected-bean-stock"
                className={`mt-1.5 text-xl font-bold tabular-nums ${
                  selectedBean.current_stock <= selectedBean.min_stock_threshold
                    ? 'text-[#EF4444]'
                    : 'text-[#109A58]'
                }`}
              >
                {formatStockQty(selectedBean.current_stock, selectedBean.unit)}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-[#6B7280]">{selectedBean.name}</p>
            </>
          ) : (
            <p className="mt-1.5 text-xs text-[#6B7280]">Belum ada item biji kopi di inventori.</p>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid="calibration-feedback"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.type === 'error'
              ? 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#DC2626]'
              : 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Tutup pesan kalibrasi"
            className="text-current opacity-80 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Calibration Form */}
      <form
        onSubmit={handleSubmitCalibration}
        className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5E7EB] pb-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#1A2E26]">
              Kalibrasi Pembukaan Shift
            </h2>
          </div>
          {!activeCashierShift && (
            <button
              type="button"
              onClick={() => setShiftModalMode('start')}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E] whitespace-nowrap"
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Buka Shift Kasir</span>
            </button>
          )}
        </div>

        {!activeCashierShift ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
            <p className="font-semibold">Buka shift kasir terlebih dahulu untuk mencatat kalibrasi.</p>
          </div>
        ) : coffeeBeanItems.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#DC2626]" />
            <p className="font-semibold">Tambahkan bahan biji kopi di Inventori terlebih dahulu.</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="cal-menu-select"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Menu yang Dikalibrasi *
                </label>
                <SearchableSelect
                  id="cal-menu-select"
                  data-testid="calibration-menu-select"
                  value={selectedMenuId}
                  onChange={(e) => handleMenuChange(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                >
                  {menus.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </SearchableSelect>
              </div>

              <div>
                <label
                  htmlFor="cal-bean-select"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Stok Biji Kopi *
                </label>
                <SearchableSelect
                  id="cal-bean-select"
                  data-testid="calibration-bean-select"
                  value={selectedBeanId}
                  onChange={(e) => setSelectedBeanId(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                >
                  {coffeeBeanItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({formatStockQty(item.current_stock, item.unit)})
                    </option>
                  ))}
                </SearchableSelect>
              </div>

              <div>
                <label
                  htmlFor="cal-dose-input"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Dosis Kopi / Shot (gram) *
                </label>
                <input
                  id="cal-dose-input"
                  data-testid="calibration-dose-input"
                  type="number"
                  step="0.5"
                  min={1}
                  max={250}
                  required
                  value={doseGrams}
                  onChange={(e) => setDoseGrams(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cal-shots-input"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Jumlah Percobaan (shot) *
                </label>
                <input
                  id="cal-shots-input"
                  data-testid="calibration-shots-input"
                  type="number"
                  min={1}
                  max={50}
                  required
                  value={shotsCount}
                  onChange={(e) => setShotsCount(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cal-yield-input"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Yield Ekstraksi (ml/g)
                </label>
                <input
                  id="cal-yield-input"
                  type="number"
                  step="0.5"
                  min={0}
                  value={yieldMl}
                  onChange={(e) => setYieldMl(e.target.value)}
                  placeholder="cth: 36"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cal-seconds-input"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Waktu Ekstraksi (detik)
                </label>
                <input
                  id="cal-seconds-input"
                  type="number"
                  step="1"
                  min={0}
                  value={extractionSeconds}
                  onChange={(e) => setExtractionSeconds(e.target.value)}
                  placeholder="cth: 28"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cal-grind-input"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Setting Grinder
                </label>
                <input
                  id="cal-grind-input"
                  data-testid="calibration-grind-input"
                  type="text"
                  value={grindSetting}
                  onChange={(e) => setGrindSetting(e.target.value)}
                  placeholder="cth: 2.4 / Fine-3"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cal-notes-input"
                  className="block text-xs font-semibold text-[#1A2E26]"
                >
                  Catatan Kalibrasi
                </label>
                <input
                  id="cal-notes-input"
                  data-testid="calibration-notes-input"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="cth: Crema tebal, manis seimbang"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                />
              </div>
            </div>

            {/* Taste Result Selector */}
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#1A2E26]">
                Hasil Uji Rasa &amp; Takaran
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {TASTE_OPTIONS.map((opt) => {
                  const active = tasteResult === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`calibration-taste-${opt.value}`}
                      onClick={() => setTasteResult(opt.value)}
                      className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        active
                          ? opt.activeClass
                          : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F4F6F5]'
                      }`}
                    >
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span className="text-[11px] opacity-80">{opt.helper}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Stock Impact Preview & Submit */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-3.5">
              <div data-testid="calibration-stock-preview" className="text-xs">
                {selectedBean && projectedStockAfter ? (
                  previewValidation.ok ? (
                    <span className="text-[#4B5563] tabular-nums">
                      Pemakaian:{' '}
                      <strong className="text-[#1A2E26]">
                        {projectedStockAfter.totalGrams} gram
                      </strong>{' '}
                      ({formatStockQty(projectedStockAfter.deducted, selectedBean.unit)}) · Stok{' '}
                      <strong>{selectedBean.name}</strong>:{' '}
                      <span>{formatStockQty(selectedBean.current_stock, selectedBean.unit)}</span> →{' '}
                      <strong className="text-[#109A58]">
                        {formatStockQty(projectedStockAfter.afterStock, selectedBean.unit)}
                      </strong>
                    </span>
                  ) : (
                    <span className="font-semibold text-[#DC2626]">{previewValidation.error}</span>
                  )
                ) : (
                  <span className="text-[#6B7280]">Pilih menu dan stok biji kopi.</span>
                )}
              </div>

              <button
                type="submit"
                data-testid="calibration-submit-btn"
                disabled={submitting || !previewValidation.ok}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50 whitespace-nowrap"
              >
                <SlidersHorizontal className="h-4 w-4" />
                <span>
                  {submitting ? 'Menyimpan...' : 'Simpan Kalibrasi & Potong Stok'}
                </span>
              </button>
            </div>
          </>
        )}
      </form>

      {/* Calibration History Table */}
      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#1A2E26]">
              Riwayat Kalibrasi Shift ({filteredHistory.length})
            </h3>
          </div>

          <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-0.5">
            {activeCashierShift && (
              <button
                type="button"
                data-testid="calibration-filter-active"
                onClick={() => setHistoryScope('active_shift')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  historyScope === 'active_shift'
                    ? 'bg-white text-[#109A58] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#1A2E26]'
                }`}
              >
                Shift Aktif
              </button>
            )}
            <button
              type="button"
              data-testid="calibration-filter-all"
              onClick={() => setHistoryScope('all')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                historyScope === 'all'
                  ? 'bg-white text-[#109A58] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#1A2E26]'
              }`}
            >
              Semua Shift
            </button>
          </div>
        </div>

        {paginatedHistory.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <SlidersHorizontal className="h-8 w-8 text-[#9CA3AF]" />
            <p className="mt-3 text-sm font-semibold text-[#1A2E26]">
              Belum ada catatan kalibrasi
            </p>
            <p className="mt-1 max-w-md text-xs text-[#6B7280]">
              {historyScope === 'active_shift' && activeCashierShift
                ? `Belum ada kalibrasi tercatat untuk shift ${activeCashierShift.shift_number}. Catat uji takaran pertama di form atas.`
                : 'Catat uji takaran biji kopi setiap pembukaan shift untuk menjaga konsistensi rasa dan akurasi stok.'}
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="calibration-mobile-list">
              {paginatedHistory.items.map((rec) => (
                <div key={rec.id} className="space-y-2 px-4 py-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#1A2E26]">{rec.menu_name}</p>
                      <p className="text-[11px] text-[#6B7280]">{rec.inventory_item_name}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-bold text-[#1A2E26] tabular-nums">{rec.total_grams} g</p>
                      <span
                        className={`text-[11px] font-semibold ${
                          rec.taste_result === 'balanced'
                            ? 'text-[#109A58]'
                            : rec.taste_result === 'under'
                              ? 'text-[#D97706]'
                              : 'text-[#DC2626]'
                        }`}
                      >
                        {getTasteResultLabel(rec.taste_result)}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#4B5563] tabular-nums">
                    {rec.dose_grams}g × {rec.shots_count}
                    {rec.yield_ml !== undefined ? ` · ${rec.yield_ml} ml` : ''}
                    {rec.extraction_seconds !== undefined ? ` · ${rec.extraction_seconds} dtk` : ''}
                    {rec.grind_setting ? ` · Grinder ${rec.grind_setting}` : ''}
                  </p>
                  {rec.stock_before !== undefined && rec.stock_after !== undefined && (
                    <p className="text-[11px] text-[#6B7280] tabular-nums">
                      Stok: {formatStockQty(rec.stock_before, rec.inventory_unit)} →{' '}
                      {formatStockQty(rec.stock_after, rec.inventory_unit)}
                    </p>
                  )}
                  {rec.notes && <p className="text-[11px] text-[#6B7280]">{rec.notes}</p>}
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-[#6B7280]">
                    <span className="truncate tabular-nums">
                      {rec.shift_number} · {rec.barista_name} · {formatDateTime(rec.created_at)}
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        aria-label={`Hapus kalibrasi ${rec.menu_name}`}
                        onClick={() => setDeletingRecord(rec)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Hapus</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table data-testid="calibration-history-table" className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/70 text-[11px] font-semibold text-[#6B7280]">
                    <th className="px-4 py-3">Waktu &amp; Shift</th>
                    <th className="px-4 py-3">Menu &amp; Biji Kopi</th>
                    <th className="px-3 py-3 text-right">Pemakaian Kopi</th>
                    <th className="px-4 py-3">Parameter Dial-In</th>
                    <th className="px-3 py-3">Hasil Rasa</th>
                    <th className="px-4 py-3">Barista</th>
                    {canDelete && <th className="px-4 py-3 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {paginatedHistory.items.map((rec) => (
                    <tr
                      key={rec.id}
                      data-testid={`calibration-row-${rec.id}`}
                      className="hover:bg-[#F4F6F5]/40"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="font-mono font-semibold text-[#1A2E26]">
                          {rec.shift_number}
                        </p>
                        <p className="text-[11px] text-[#6B7280] tabular-nums">
                          {formatDateTime(rec.created_at)}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#1A2E26]">{rec.menu_name}</p>
                        <p className="text-[11px] text-[#6B7280]">{rec.inventory_item_name}</p>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                        <p className="font-semibold text-[#1A2E26]">
                          {rec.total_grams} g{' '}
                          <span className="font-normal text-[#6B7280]">
                            ({rec.dose_grams}g × {rec.shots_count})
                          </span>
                        </p>
                        {rec.stock_before !== undefined && rec.stock_after !== undefined && (
                          <p className="text-[11px] text-[#6B7280]">
                            Stok: {formatStockQty(rec.stock_before, rec.inventory_unit)} →{' '}
                            {formatStockQty(rec.stock_after, rec.inventory_unit)}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#4B5563] tabular-nums">
                        <p>
                          {rec.yield_ml !== undefined ? `${rec.yield_ml} ml` : '—'} ·{' '}
                          {rec.extraction_seconds !== undefined
                            ? `${rec.extraction_seconds} dtk`
                            : '—'}
                          {rec.grind_setting ? ` · Grinder ${rec.grind_setting}` : ''}
                        </p>
                        {rec.notes && (
                          <p className="mt-0.5 text-[11px] text-[#6B7280]">{rec.notes}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            rec.taste_result === 'balanced'
                              ? 'text-[#109A58]'
                              : rec.taste_result === 'under'
                                ? 'text-[#D97706]'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {getTasteResultLabel(rec.taste_result)}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="font-medium text-[#1A2E26]">{rec.barista_name}</p>
                        <p className="text-[11px] text-[#6B7280]">
                          {getRoleDisplayLabel(rec.barista_role)}
                        </p>
                      </td>
                      {canDelete && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            data-testid={`calibration-delete-btn-${rec.id}`}
                            aria-label={`Hapus kalibrasi ${rec.menu_name}`}
                            onClick={() => setDeletingRecord(rec)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Hapus</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <DataTablePagination
              currentPage={paginatedHistory.currentPage}
              totalPages={paginatedHistory.totalPages}
              totalItems={paginatedHistory.totalItems}
              startIndex={paginatedHistory.startIndex}
              endIndex={paginatedHistory.endIndex}
              pageSize={paginatedHistory.pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={setPageSize}
              itemLabel="kalibrasi"
            />
          </>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingRecord)}
        variant="danger"
        title="Hapus Catatan Kalibrasi Shift?"
        description={
          deletingRecord && (
            <span>
              Hapus catatan kalibrasi{' '}
              <strong className="text-[#1A2E26]">{deletingRecord.menu_name}</strong> (
              {deletingRecord.total_grams} gram{' '}
              <strong>{deletingRecord.inventory_item_name}</strong>)? Stok biji kopi sebanyak{' '}
              <strong className="text-[#109A58]">
                {formatStockQty(deletingRecord.deducted_stock_qty, deletingRecord.inventory_unit)}
              </strong>{' '}
              akan dikembalikan ke inventori dan database.
            </span>
          )
        }
        confirmLabel="Ya, Hapus & Kembalikan Stok"
        cancelLabel="Batal"
        isBusy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setDeletingRecord(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
