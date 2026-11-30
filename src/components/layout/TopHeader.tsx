import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { getActiveHardwareStatus } from '../../services/thermalPrinterService';
import type { PageId } from '../../types';
import { countUnreadForRole } from '../../utils/operationalNotifications';
import { getRoleDisplayLabel } from '../../utils/rbac';
import { PWAInstallButton } from '../common/PWAInstallButton';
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
  const { notifications, settings } = useStore();
  const [notifOpen, setNotifOpen] = useState(false);
  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const dropdownRef = useRef<HTMLDivElement>(null);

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
    function handleOutsideClick(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    }
    if (notifOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [notifOpen]);

  if (!user) return null;

  const unreadCount = countUnreadForRole(notifications, user.role);
  const roleLabel = getRoleDisplayLabel(user.role);
  const hwStatus = getActiveHardwareStatus();
  const isPrinterReady =
    settings.printerConnectionType === 'browser' ||
    settings.printerConnectionType === 'network' ||
    (settings.printerConnectionType === 'bluetooth' && hwStatus.bluetoothConnected) ||
    (settings.printerConnectionType === 'usb_serial' && hwStatus.serialConnected);

  const printerShortLabel =
    settings.printerConnectionType === 'bluetooth'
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
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#FFFFFF] px-3 sm:h-16 sm:gap-3 lg:px-5">
        {/* Left: Navigation Toggle + Compact Search */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Buka menu navigasi"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] hover:bg-[#E6F5EE] hover:text-[#109A58] lg:hidden"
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

          <div className="relative w-full max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
              aria-hidden="true"
            />
            <input
              type="search"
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

        {/* Right: Simplified Actions (Install + Clock + Printer + Bell + Profile) */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div className="hidden sm:block">
            <PWAInstallButton />
          </div>

          <span
            data-testid="topbar-datetime"
            className="hidden font-mono text-xs font-semibold text-[#6B7280] tabular-nums xl:inline-block xl:px-1.5"
          >
            {formattedTime}
          </span>

          {/* Thermal Printer Quick Connect Button (Open to Owner, Manager & Cashier) */}
          <button
            type="button"
            data-testid="topbar-printer-button"
            onClick={() => setPrinterModalOpen(true)}
            title="Hubungkan & Atur Printer Thermal"
            aria-label="Hubungkan Printer Thermal"
            className="relative flex h-9 items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F4F6F5] px-2.5 text-xs font-semibold text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58] sm:px-3"
          >
            <Printer className="h-4 w-4 shrink-0" />
            <span className="hidden md:inline">{printerShortLabel}</span>
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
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
              className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58]"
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
          <div className="flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#F4F6F5]/70 p-0.5 sm:py-0.5 sm:pl-1 sm:pr-3">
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
            <div className="hidden text-left sm:block">
              <p className="max-w-[120px] truncate text-xs font-semibold leading-tight text-[#1A2E26]">
                {user.full_name}
              </p>
              <span className="inline-block text-[10px] font-semibold leading-none text-[#109A58]">
                {roleLabel}
              </span>
            </div>
          </div>
        </div>
      </header>

      {printerModalOpen && (
        <ThermalPrinterModal onClose={() => setPrinterModalOpen(false)} />
      )}
    </>
  );
}
