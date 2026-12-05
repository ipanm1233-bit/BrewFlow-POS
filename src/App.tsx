import { useEffect, useRef, useState } from 'react';
import { Coffee, Sparkles, X } from 'lucide-react';
import { AccessDenied } from './components/common/AccessDenied';
import { AppLayout } from './components/layout/AppLayout';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StoreProvider, useStore } from './context/StoreContext';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { InventoryPage } from './pages/InventoryPage';
import { LoginPage } from './pages/LoginPage';
import { MenuHPPPage } from './pages/MenuHPPPage';
import { OrdersPage } from './pages/OrdersPage';
import { POSPage } from './pages/POSPage';
import { PettyCashPage } from './pages/PettyCashPage';
import { PurchasingPage } from './pages/PurchasingPage';
import { SettingsPage } from './pages/SettingsPage';
import { StockOpnamePage } from './pages/StockOpnamePage';
import { TVDisplayPage } from './pages/TVDisplayPage';
import { VendorsPage } from './pages/VendorsPage';
import { VouchersPage } from './pages/VouchersPage';
import type { PageId } from './types';
import { buildCashierGreeting } from './utils/greeting';
import { getDefaultPageForRole } from './utils/rbac';

const ACTIVE_PAGE_STORAGE_KEY = 'brewflow_active_page_v1';
const VALID_PAGES: PageId[] = [
  'dashboard',
  'pos',
  'orders',
  'vouchers',
  'menu-hpp',
  'inventory',
  'purchasing',
  'petty-cash',
  'vendors',
  'stock-opname',
  'membership',
  'tv-display',
  'employees',
  'settings',
];

function loadInitialActivePage(): PageId {
  try {
    const queryPage = new URLSearchParams(window.location.search).get('page') as PageId | null;
    if (queryPage && VALID_PAGES.includes(queryPage)) {
      window.sessionStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, queryPage);
      return queryPage;
    }
    const saved = window.sessionStorage.getItem(ACTIVE_PAGE_STORAGE_KEY) as PageId | null;
    if (saved && VALID_PAGES.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage restrictions
  }
  return 'pos';
}

function AuthenticatedApp() {
  const { user, authMode, isLoading, canAccess } = useAuth();
  const { settings, unlinkedFinanceInventorySummary, syncPurchasesToInventory } = useStore();
  const [activePage, setActivePage] = useState<PageId>(loadInitialActivePage);
  const [searchQuery, setSearchQuery] = useState('');
  const [welcomeBanner, setWelcomeBanner] = useState<{
    title: string;
    subtitle: string;
    exiting: boolean;
  } | null>(null);
  const [isFreshLoginEntrance, setIsFreshLoginEntrance] = useState(false);

  const prevUserIdRef = useRef<string | null>(null);
  const hadLoadedUnauthenticatedRef = useRef(false);
  const attemptedAutoSyncFingerprintRef = useRef<string>('');

  useEffect(() => {
    if (isLoading) return;

    if (!user) {
      hadLoadedUnauthenticatedRef.current = true;
      prevUserIdRef.current = null;
      attemptedAutoSyncFingerprintRef.current = '';
      setWelcomeBanner(null);
      setIsFreshLoginEntrance(false);
      return;
    }

    const isFreshLogin = hadLoadedUnauthenticatedRef.current && prevUserIdRef.current !== user.id;
    prevUserIdRef.current = user.id;

    if (isFreshLogin) {
      hadLoadedUnauthenticatedRef.current = false;
      setIsFreshLoginEntrance(true);
      const greeting = buildCashierGreeting({
        fullName: user.full_name,
        username: user.username,
        role: user.role,
        shift: user.shift,
        shopName: settings.shopName,
      });
      setWelcomeBanner({
        title: greeting.welcomeToastTitle,
        subtitle: greeting.welcomeToastSubtitle,
        exiting: false,
      });
      const exitTimer = window.setTimeout(() => {
        setWelcomeBanner((prev) => (prev ? { ...prev, exiting: true } : null));
      }, 3400);
      const clearTimer = window.setTimeout(() => {
        setWelcomeBanner(null);
      }, 3750);
      return () => {
        window.clearTimeout(exitTimer);
        window.clearTimeout(clearTimer);
      };
    }
  }, [isLoading, user, settings.shopName]);

  // Automatically backfill existing stock-linked finance records (Bahan Baku, Kemasan & Perlengkapan,
  // Aset) into Inventori, Menu & HPP, and Stock Opname once per unique unlinked dataset for Owner/Manager.
  useEffect(() => {
    if (isLoading || !user) return;
    if (user.role !== 'owner' && user.role !== 'manager') return;
    if (unlinkedFinanceInventorySummary.unlinkedLinesCount === 0) return;

    const fingerprint = unlinkedFinanceInventorySummary.fingerprint;
    if (!fingerprint || attemptedAutoSyncFingerprintRef.current === fingerprint) return;

    attemptedAutoSyncFingerprintRef.current = fingerprint;
    void syncPurchasesToInventory({ enableSupabaseSync: authMode === 'supabase' });
  }, [
    isLoading,
    user,
    authMode,
    unlinkedFinanceInventorySummary.unlinkedLinesCount,
    unlinkedFinanceInventorySummary.fingerprint,
    syncPurchasesToInventory,
  ]);

  useEffect(() => {
    if (user && !canAccess(activePage)) {
      const fallback = getDefaultPageForRole(user.role);
      setActivePage(fallback);
      try {
        window.sessionStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, fallback);
      } catch {
        // Ignore storage restrictions
      }
    }
  }, [user, activePage, canAccess]);

  // Navigate directly when user taps a background Web Push notification
  useEffect(() => {
    if (!user || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent<{ type?: string; targetPage?: string }>) => {
      if (event.data?.type !== 'BREWFLOW_NOTIFICATION_CLICK') return;
      const target = event.data.targetPage as PageId | undefined;
      if (target && VALID_PAGES.includes(target) && canAccess(target)) {
        setActivePage(target);
        try {
          window.sessionStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, target);
        } catch {
          // Ignore storage restrictions
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [user, canAccess]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F6F5]">
        <div className="bf-fade-in flex items-center gap-3 text-sm font-medium text-[#1A2E26]">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#109A58] text-white">
            <Coffee className="h-5 w-5" />
          </div>
          <span>Memuat BrewFlow POS...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const handleSelectPage = (page: PageId) => {
    if (page === activePage) return;
    setSearchQuery('');
    setActivePage(page);
    try {
      window.sessionStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, page);
    } catch {
      // Ignore storage restrictions
    }
  };

  const renderPage = () => {
    if (!canAccess(activePage)) {
      return <AccessDenied onNavigateBack={handleSelectPage} />;
    }

    switch (activePage) {
      case 'dashboard':
        return <DashboardPage onNavigate={handleSelectPage} />;
      case 'pos':
        return <POSPage searchQuery={searchQuery} />;
      case 'orders':
        return <OrdersPage searchQuery={searchQuery} />;
      case 'vouchers':
        return <VouchersPage searchQuery={searchQuery} />;
      case 'menu-hpp':
        return <MenuHPPPage searchQuery={searchQuery} />;
      case 'inventory':
        return <InventoryPage searchQuery={searchQuery} />;
      case 'purchasing':
        return <PurchasingPage />;
      case 'petty-cash':
        return <PettyCashPage />;
      case 'vendors':
        return <VendorsPage searchQuery={searchQuery} onNavigate={handleSelectPage} />;
      case 'stock-opname':
        return <StockOpnamePage />;
      case 'membership':
        return <CustomersPage searchQuery={searchQuery} />;
      case 'tv-display':
        return <TVDisplayPage />;
      case 'employees':
        return <EmployeesPage onNavigate={handleSelectPage} />;
      case 'settings':
        return <SettingsPage />;
    }
  };

  return (
    <>
      <AppLayout
        key={user.id}
        activePage={activePage}
        onSelectPage={handleSelectPage}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        animateEntrance={isFreshLoginEntrance}
      >
        <div
          key={activePage}
          data-testid="active-page-stage"
          data-active-page={activePage}
          className={
            activePage === 'pos'
              ? 'bf-page-enter min-h-full md:h-full'
              : 'bf-page-enter min-h-full'
          }
        >
          {renderPage()}
        </div>
      </AppLayout>

      {welcomeBanner && (
        <div
          role="status"
          aria-live="polite"
          data-testid="post-login-welcome-toast"
          className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4 sm:bottom-auto sm:top-20"
        >
          <div
            className={`${
              welcomeBanner.exiting ? 'bf-welcome-toast-exit' : 'bf-welcome-toast'
            } pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-2xl border border-[#109A58]/25 bg-[#FFFFFF] px-4 py-3 shadow-lg shadow-[#1A2E26]/10`}
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-[#1A2E26]">{welcomeBanner.title}</p>
              <p className="mt-0.5 truncate text-xs text-[#6B7280]">{welcomeBanner.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={() => setWelcomeBanner(null)}
              aria-label="Tutup sapaan"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#6B7280] transition-colors hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <AuthProvider>
        <AuthenticatedApp />
      </AuthProvider>
    </StoreProvider>
  );
}
