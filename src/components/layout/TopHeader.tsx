import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  History,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Printer,
  Search,
  Square,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { getActiveHardwareStatus } from '../../services/thermalPrinterService';
import type { PageId } from '../../types';
import { countUnreadForRole } from '../../utils/operationalNotifications';
import { getRoleDisplayLabel } from '../../utils/rbac';
import { PWAInstallButton } from '../common/PWAInstallButton';
import {
  EndShiftModal,
  ShiftHistoryModal,
  StartShiftModal,
} from '../pos/CashierShiftModals';
import { NotificationCenterDropdown } from './NotificationCenterDropdown';
import { ThermalPrinterModal } from './ThermalPrinterModal';

interface TopHeaderProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onOpenMobileNav: () => void;
  desktopSidebarHidden: boolean;
  onToggleDesktopSidebar: () => void;
  onNavigate: (page: PageId) => void;
}

export function TopHeader({
  searchQuery,
  onSearchChange,
  onOpenMobileNav,
  desktopSidebarHidden,
  onToggleDesktopSidebar,
  onNavigate,
}: TopHeaderProps) {
  const { user } = useAuth();
  const {
    notifications,
    settings,
    orders,
    purchases,
    financeIncomes,
    pettyCashTransactions,
    cashierShifts,
    activeCashierShift,
    shiftModalMode,
    setShiftModalMode,
    startCashierShift,
    closeCashierShift,
  } = useStore();
  const [notifOpen, setNotifOpen] = useState(false);
  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const dropdownRef = useRef<HTMLDivElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setAvatarLoadError(false);
  }, [user?.photo_url]);

  useEffect(() => {
    if (mobileSearchOpen) {
      mobileSearchInputRef.current?.focus();
    }
  }, [mobileSearchOpen]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('[data-searchable-select-popover="true"]')) {
        return;
      }
      if (dropdownRef.current && !dropdownRef.current.contains(target as Node)) {
        setNotifOpen(false);
      }
    }
    if (notifOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [notifOpen]);

  const closedShiftCount = useMemo(
    () => cashierShifts.filter((s) => s.status === 'closed').length,
    [cashierShifts]
  );

  const activeShiftStartedTime = useMemo(() => {
    if (!activeCashierShift) return '';
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(new Date(activeCashierShift.started_at))
      .replace(/\./g, ':');
  }, [activeCashierShift]);

  if (!user) return null;

  const unreadCount = countUnreadForRole(notifications, user.role);
  const roleLabel = getRoleDisplayLabel(user.role);
  const hwStatus = getActiveHardwareStatus();
  const isPrinterReady =
    settings.printerConnectionType === 'browser' ||
    settings.printerConnectionType === 'rawbt' ||
    settings.printerConnectionType === 'network' ||
    (settings.printerConnectionType === 'bluetooth' && hwStatus.bluetoothConnected) ||
    (settings.printerConnectionType === 'usb_serial' && hwStatus.serialConnected);

  const printerShortLabel =
    settings.printerConnectionType === 'rawbt'
      ? 'RawBT'
      : settings.printerConnectionType === 'bluetooth'
        ? 'BT'
        : settings.printerConnectionType === 'network'
          ? 'LAN'
          : settings.printerConnectionType === 'usb_serial'
            ? 'USB'
            : 'Printer';

  const formattedTime = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(now)
    .replace(/\./g, ':');

  return (
    <>
      <header
        data-testid="app-top-header"
        className="shrink-0 border-b border-[#E5E7EB] bg-[#FFFFFF]"
      >
        <div className="flex h-14 items-center justify-between gap-1.5 px-2.5 sm:h-16 sm:gap-3 sm:px-4 lg:px-5">
          {/* Left: Navigation Toggle + Search (Compact Icon on Mobile, Inline Input on sm+) */}
          <div className="flex min-w-0 items-center gap-1.5 sm:flex-1 sm:gap-2">
            <button
              type="button"
              onClick={onOpenMobileNav}
              aria-label="Buka menu navigasi"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] transition-colors hover:bg-[#E6F5EE] hover:text-[#109A58] lg:hidden"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>

            <button
              type="button"
              onClick={onToggleDesktopSidebar}
              title={desktopSidebarHidden ? 'Tampilkan sidebar menu' : 'Sembunyikan sidebar menu'}
              aria-label={desktopSidebarHidden ? 'Tampilkan sidebar menu' : 'Sembunyikan sidebar menu'}
              aria-pressed={desktopSidebarHidden}
              data-testid="header-toggle-sidebar"
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58] lg:flex"
            >
              {desktopSidebarHidden ? (
                <PanelLeftOpen className="h-4.5 w-4.5" />
              ) : (
                <PanelLeftClose className="h-4.5 w-4.5" />
              )}
            </button>

            {/* Mobile Search Toggle Button (< sm) */}
            <button
              type="button"
              data-testid="mobile-search-toggle"
              onClick={() => setMobileSearchOpen((prev) => !prev)}
              aria-label={mobileSearchOpen ? 'Tutup pencarian' : 'Cari menu atau pesanan'}
              aria-expanded={mobileSearchOpen}
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors sm:hidden ${
                mobileSearchOpen || searchQuery
                  ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                  : 'border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] hover:border-[#109A58]'
              }`}
            >
              {mobileSearchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
              {!mobileSearchOpen && searchQuery && (
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#109A58]"
                />
              )}
            </button>

            {/* Tablet & Desktop Inline Search Input (sm+) */}
            <div className="relative hidden w-full max-w-[240px] sm:block md:max-w-xs lg:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
                aria-hidden="true"
              />
              <input
                type="text"
                inputMode="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Cari menu, pesanan, stok..."
                aria-label="Cari menu, bahan, pesanan, atau member"
                className="h-9 w-full rounded-full border border-[#E5E7EB] bg-[#F4F6F5]/80 pl-9 pr-8 text-xs text-[#1A2E26] placeholder:text-[#6B7280] transition-colors focus:border-[#109A58] focus:bg-white focus:outline-none sm:text-sm"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#1A2E26]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Right: Shift Controls + Utilities (Printer, Bell, Profile) */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Shift Start / End Button */}
            {activeCashierShift ? (
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="active-shift-badge"
                  title={`${activeCashierShift.shift_number} · ${activeCashierShift.shift_label} · Mulai ${activeShiftStartedTime}`}
                  className="hidden h-9 items-center gap-1.5 rounded-full border border-[#109A58]/30 bg-[#E6F5EE] px-2.5 text-xs font-semibold text-[#109A58] xl:inline-flex"
                >
                  <span className="h-2 w-2 rounded-full bg-[#109A58]" />
                  <span className="whitespace-nowrap">
                    {activeCashierShift.shift_label} · {activeShiftStartedTime}
                  </span>
                </span>
                <button
                  type="button"
                  data-testid="end-shift-btn"
                  onClick={() => setShiftModalMode('end')}
                  title={`Akhiri ${activeCashierShift.shift_label} (Mulai ${activeShiftStartedTime})`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#DC2626] px-2.5 text-[11.5px] font-semibold text-white shadow-xs transition-colors hover:bg-[#B91C1C] sm:px-3.5 sm:text-xs"
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[#86EFAC] xl:hidden"
                  />
                  <Square className="hidden h-3 w-3 fill-current sm:block" />
                  <span className="whitespace-nowrap">Akhiri Shift</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="start-shift-btn"
                onClick={() => setShiftModalMode('start')}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#109A58] px-3 text-[11.5px] font-semibold text-white shadow-xs transition-colors hover:bg-[#0D8A4E] sm:px-3.5 sm:text-xs"
              >
                <Play className="h-3 w-3 fill-current shrink-0" />
                <span className="whitespace-nowrap">Mulai Shift</span>
              </button>
            )}

            {/* Shift History Button (Compact icon button on mobile/tablet, labeled on 2xl) */}
            <button
              type="button"
              data-testid="shift-history-btn"
              onClick={() => setShiftModalMode('history')}
              title={
                closedShiftCount > 0
                  ? `Riwayat Shift (${closedShiftCount})`
                  : 'Riwayat Shift Kasir'
              }
              aria-label={`Riwayat Shift Kasir${closedShiftCount > 0 ? ` (${closedShiftCount})` : ''}`}
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58] 2xl:w-auto 2xl:gap-1.5 2xl:px-3"
            >
              <History className="h-4 w-4 shrink-0" />
              <span className="hidden text-xs font-semibold 2xl:inline">Riwayat</span>
              {closedShiftCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#109A58] px-1 text-[10px] font-bold text-white tabular-nums 2xl:static 2xl:ml-0.5">
                  {closedShiftCount}
                </span>
              )}
            </button>

            <span
              aria-hidden="true"
              className="hidden h-5 w-px bg-[#E5E7EB] md:inline-block"
            />

            <div className="hidden lg:block">
              <PWAInstallButton />
            </div>

            <span
              data-testid="topbar-datetime"
              className="hidden font-mono text-xs font-semibold text-[#6B7280] tabular-nums 2xl:inline-block 2xl:px-1"
            >
              {formattedTime}
            </span>

            {/* Thermal Printer Quick Connect Button */}
            <button
              type="button"
              data-testid="topbar-printer-button"
              onClick={() => setPrinterModalOpen(true)}
              title="Hubungkan & Atur Printer Thermal"
              aria-label="Hubungkan Printer Thermal"
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58] md:w-auto md:gap-1.5 md:px-3"
            >
              <Printer className="h-4 w-4 shrink-0" />
              <span className="hidden text-xs font-semibold md:inline">{printerShortLabel}</span>
              <span
                aria-hidden="true"
                className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full md:static ${
                  isPrinterReady ? 'bg-[#109A58]' : 'bg-[#F59E0B]'
                }`}
              />
            </button>

            {/* Notification Bell */}
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                data-testid="header-notification-bell"
                onClick={() => setNotifOpen((prev) => !prev)}
                aria-label={`Notifikasi (${unreadCount} belum dibaca)`}
                aria-expanded={notifOpen}
                className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58]"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span
                    data-testid="header-notification-badge"
                    className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold text-white tabular-nums"
                  >
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <NotificationCenterDropdown
                  onNavigate={onNavigate}
                  onClose={() => setNotifOpen(false)}
                />
              )}
            </div>

            {/* Sleek User Profile Pill */}
            <div className="flex shrink-0 items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#F4F6F5]/70 p-0.5 md:py-0.5 md:pl-1 md:pr-3">
              {user.photo_url && !avatarLoadError ? (
                <img
                  src={user.photo_url}
                  alt={user.full_name}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarLoadError(true)}
                  className="h-8 w-8 shrink-0 rounded-full border border-[#E5E7EB] object-cover"
                />
              ) : (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#109A58] text-xs font-bold text-white">
                  {user.avatar_initials?.trim() ||
                    user.full_name
                      .trim()
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase() ?? '')
                      .join('') ||
                    'BF'}
                </div>
              )}
              <div className="hidden text-left md:block">
                <p className="max-w-[110px] truncate text-xs font-semibold leading-tight text-[#1A2E26]">
                  {user.full_name}
                </p>
                <span className="inline-block text-[10px] font-semibold leading-none text-[#109A58]">
                  {roleLabel}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Expandable Mobile Search Bar (< sm only) */}
        {mobileSearchOpen && (
          <div
            data-testid="mobile-search-bar"
            className="border-t border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 sm:hidden"
          >
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
                aria-hidden="true"
              />
              <input
                ref={mobileSearchInputRef}
                type="text"
                inputMode="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Cari menu, pesanan, stok..."
                aria-label="Cari menu, bahan, pesanan, atau member"
                className="h-9 w-full rounded-full border border-[#109A58]/50 bg-[#F4F6F5]/70 pl-9 pr-9 text-xs text-[#1A2E26] placeholder:text-[#6B7280] focus:border-[#109A58] focus:bg-white focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#1A2E26]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {printerModalOpen && (
        <ThermalPrinterModal onClose={() => setPrinterModalOpen(false)} />
      )}

      <StartShiftModal
        isOpen={shiftModalMode === 'start'}
        cashierName={user.full_name || user.username || 'Kasir'}
        cashierRole={user.role}
        defaultShiftLabel={user.shift}
        onClose={() => setShiftModalMode(null)}
        onConfirm={({ shiftLabel, openingCash, notes }) => {
          startCashierShift({
            cashierId: user.id,
            cashierName: user.full_name || user.username || 'Kasir',
            cashierRole: user.role,
            shiftLabel,
            openingCash,
            notes,
          });
          setShiftModalMode(null);
        }}
      />

      <EndShiftModal
        isOpen={shiftModalMode === 'end'}
        activeShift={activeCashierShift}
        orders={orders}
        purchases={purchases}
        financeIncomes={financeIncomes}
        pettyCashTransactions={pettyCashTransactions}
        settings={settings}
        onClose={() => setShiftModalMode(null)}
        onConfirmCloseShift={(input) => closeCashierShift(input)}
      />

      <ShiftHistoryModal
        isOpen={shiftModalMode === 'history'}
        shifts={cashierShifts}
        orders={orders}
        purchases={purchases}
        financeIncomes={financeIncomes}
        pettyCashTransactions={pettyCashTransactions}
        settings={settings}
        onClose={() => setShiftModalMode(null)}
      />
    </>
  );
}
