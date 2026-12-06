import { useEffect, useRef, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import {
  buildLowStockPayload,
  buildOpnameReminderPayload,
} from '../../services/whatsappService';
import {
  getBrowserNotificationPermission,
  installNotificationAudioUnlock,
  observeNotificationPermission,
  requestBrowserNotificationPermission,
  showDevicePushNotification,
  type NotificationPermissionState,
} from '../../services/pwaNotificationService';
import {
  PUSH_PROMPT_DISMISSED_STORAGE_KEY,
  PUSH_SUBSCRIPTION_CHANGED_EVENT,
  deriveEffectiveNotificationStatus,
  ensurePersistentPushSubscription,
  getLatestPersistentPushState,
  getStoredPushPreference,
  isIosDevice,
  isStandalonePwa,
  setStoredPushPreference,
  syncNotificationAppBadge,
  type PersistentPushState,
} from '../../services/webPushService';
import type { AppNotification } from '../../types';
import {
  countUnreadForRole,
  isNotificationVisibleForRole,
  shouldAlertDeviceForNotification,
} from '../../utils/operationalNotifications';
import {
  DEFAULT_PERIODIC_RECAP_HOURS,
  isPeriodicRecapDue,
} from '../../utils/whatsappRecap';

export function NotificationWatcher() {
  const { user, authMode } = useAuth();
  const {
    settings,
    notifications,
    dueOpnameSchedules,
    lowStockItems,
    isLocallyDispatchedNotification,
    markNotificationRead,
    refreshOpnameWatcher,
    sendWhatsAppMessage,
    lastPeriodicRecapAt,
    sendPeriodicRecapWhatsApp,
  } = useStore();

  const liveSupabaseEnabled = authMode === 'supabase';
  const notifiedScheduleIdsRef = useRef<Set<string>>(new Set());
  const notifiedLowStockSignatureRef = useRef<string>('');
  const recapInFlightRef = useRef<boolean>(false);
  const seenNotificationIdsRef = useRef<Set<string> | null>(null);
  const lastUserKeyRef = useRef<string | null>(null);
  const [liveToast, setLiveToast] = useState<AppNotification | null>(null);
  const [permission, setPermission] = useState<NotificationPermissionState>(() =>
    getBrowserNotificationPermission()
  );
  const [pushState, setPushState] = useState<PersistentPushState>(() =>
    getLatestPersistentPushState()
  );
  const [storedEnabled, setStoredEnabled] = useState<boolean>(() => getStoredPushPreference());
  const [promptDismissed, setPromptDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(PUSH_PROMPT_DISMISSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    return installNotificationAudioUnlock();
  }, []);

  // Observe authoritative OS/browser permission & keep push state synced across components
  useEffect(() => {
    const unsubPerm = observeNotificationPermission((nextPerm) => {
      setPermission(nextPerm);
      if (nextPerm === 'granted') {
        setStoredPushPreference(true);
        setStoredEnabled(true);
        setPromptDismissed(true);
      }
    });

    const handlePushStateChanged = () => {
      setPushState(getLatestPersistentPushState());
      setStoredEnabled(getStoredPushPreference());
    };
    window.addEventListener(PUSH_SUBSCRIPTION_CHANGED_EVENT, handlePushStateChanged);

    return () => {
      unsubPerm();
      window.removeEventListener(PUSH_SUBSCRIPTION_CHANGED_EVENT, handlePushStateChanged);
    };
  }, []);

  // Automatically create/re-sync persistent Web Push subscription on login, app reopen, and SW rotation
  useEffect(() => {
    if (!user) return;
    let active = true;

    const syncSubscription = () => {
      void ensurePersistentPushSubscription({
        id: user.id,
        full_name: user.full_name,
        role: user.role,
      }).then((nextState) => {
        if (!active) return;
        setPushState(nextState);
        if (nextState.permission === 'granted' || nextState.subscribed) {
          setPermission('granted');
          setStoredEnabled(true);
          setPromptDismissed(true);
        }
      });
    };

    syncSubscription();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncSubscription();
      }
    };
    const handleSwMessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type === 'BREWFLOW_PUSH_SUBSCRIPTION_CHANGED') {
        syncSubscription();
      }
    };

    window.addEventListener('pageshow', syncSubscription);
    document.addEventListener('visibilitychange', handleVisibility);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      active = false;
      window.removeEventListener('pageshow', syncSubscription);
      document.removeEventListener('visibilitychange', handleVisibility);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [user, permission]);

  // Sync PWA app icon badge with unread count
  useEffect(() => {
    if (!user) {
      syncNotificationAppBadge(0);
      return;
    }
    const unread = countUnreadForRole(notifications, user.role);
    syncNotificationAppBadge(unread);
  }, [notifications, user]);

  // Periodic schedule evaluation & Supabase sync every 60 seconds
  useEffect(() => {
    if (!user) return;
    void refreshOpnameWatcher(liveSupabaseEnabled);

    const intervalId = window.setInterval(() => {
      void refreshOpnameWatcher(liveSupabaseEnabled);
    }, 60_000);

    return () => window.clearInterval(intervalId);
  }, [user, liveSupabaseEnabled, refreshOpnameWatcher]);

  // Real-time OS/PWA Push & In-App Toast for newly arriving role-targeted notifications
  useEffect(() => {
    if (!user) return;

    const userKey = `${user.id}:${user.role}`;
    const roleNotifications = notifications.filter((n) =>
      isNotificationVisibleForRole(n, user.role)
    );

    if (seenNotificationIdsRef.current === null || lastUserKeyRef.current !== userKey) {
      seenNotificationIdsRef.current = new Set(roleNotifications.map((n) => n.id));
      lastUserKeyRef.current = userKey;
      return;
    }

    const newlyArrived = roleNotifications.filter((n) => {
      const shouldAlert = shouldAlertDeviceForNotification({
        notification: n,
        activeUserRole: user.role,
        activeUserName: user.full_name,
        seenIds: seenNotificationIdsRef.current!,
      });
      if (!shouldAlert) return false;
      return !isLocallyDispatchedNotification(n.id);
    });

    for (const item of roleNotifications) {
      seenNotificationIdsRef.current.add(item.id);
    }

    if (newlyArrived.length === 0) return;

    const latest = newlyArrived[0];
    setLiveToast(latest);

    void showDevicePushNotification({
      title: `BrewFlow POS · ${latest.title}`,
      body: latest.message,
      tag: latest.id,
      targetPage: latest.targetPage,
      playSound: true,
      requireInteraction: latest.type === 'restock_request' || latest.type === 'owner_message',
    });

    const hideTimer = window.setTimeout(() => {
      setLiveToast((current) => (current?.id === latest.id ? null : current));
    }, 8000);

    return () => window.clearTimeout(hideTimer);
  }, [notifications, user, isLocallyDispatchedNotification]);

  // Automatic WhatsApp reminder for due Stock Opname schedules (Owner & Manager)
  useEffect(() => {
    if (!user || !settings.whatsappAutoOpnameReminder) return;
    if (user.role === 'cashier') return;

    const targets = [settings.whatsappManagerPhone, settings.whatsappOwnerPhone].filter(Boolean);
    if (targets.length === 0) return;

    for (const schedule of dueOpnameSchedules) {
      if (notifiedScheduleIdsRef.current.has(schedule.id)) continue;
      notifiedScheduleIdsRef.current.add(schedule.id);

      void sendWhatsAppMessage({
        eventType: 'opname_reminder',
        targets,
        data: buildOpnameReminderPayload(schedule),
        enableSupabaseSync: liveSupabaseEnabled,
      });
    }
  }, [
    user,
    dueOpnameSchedules,
    settings.whatsappAutoOpnameReminder,
    settings.whatsappManagerPhone,
    settings.whatsappOwnerPhone,
    liveSupabaseEnabled,
    sendWhatsAppMessage,
  ]);

  // Automatic WhatsApp alert when low-stock set changes
  useEffect(() => {
    if (!user || !settings.whatsappAutoLowStock || lowStockItems.length === 0) return;
    if (user.role === 'cashier') return;

    const signature = lowStockItems
      .map((i) => `${i.id}:${i.current_stock}`)
      .sort()
      .join('|');

    if (signature === notifiedLowStockSignatureRef.current) return;
    notifiedLowStockSignatureRef.current = signature;

    const targets = [settings.whatsappOwnerPhone, settings.whatsappManagerPhone].filter(Boolean);
    if (targets.length === 0) return;

    void sendWhatsAppMessage({
      eventType: 'low_stock_alert',
      targets,
      data: buildLowStockPayload(lowStockItems),
      enableSupabaseSync: liveSupabaseEnabled,
    });
  }, [
    user,
    lowStockItems,
    settings.whatsappAutoLowStock,
    settings.whatsappOwnerPhone,
    settings.whatsappManagerPhone,
    liveSupabaseEnabled,
    sendWhatsAppMessage,
  ]);

  // Automatic periodic WhatsApp recap to Owner while app is open
  useEffect(() => {
    if (!user || user.role === 'cashier') return;
    if (!settings.whatsappAutoPeriodicRecap) return;
    if (!settings.whatsappOwnerPhone?.trim()) return;

    const intervalHours = Math.max(
      1,
      Math.round(Number(settings.whatsappPeriodicRecapHours) || DEFAULT_PERIODIC_RECAP_HOURS)
    );

    const checkAndSendRecap = () => {
      if (recapInFlightRef.current) return;
      const isDue = isPeriodicRecapDue({
        lastSentAtIso: lastPeriodicRecapAt,
        intervalHours,
      });
      if (!isDue) return;

      recapInFlightRef.current = true;
      void sendPeriodicRecapWhatsApp({
        enableSupabaseSync: liveSupabaseEnabled,
        isManual: false,
      }).finally(() => {
        recapInFlightRef.current = false;
      });
    };

    const initialTimer = window.setTimeout(checkAndSendRecap, 15_000);
    const pollId = window.setInterval(checkAndSendRecap, 60_000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(pollId);
    };
  }, [
    user,
    lastPeriodicRecapAt,
    liveSupabaseEnabled,
    sendPeriodicRecapWhatsApp,
    settings.whatsappAutoPeriodicRecap,
    settings.whatsappOwnerPhone,
    settings.whatsappPeriodicRecapHours,
  ]);

  const handleEnableDeviceNotifications = async () => {
    const next = await requestBrowserNotificationPermission();
    setPermission(next);
    if (next === 'granted') {
      setStoredPushPreference(true);
      setStoredEnabled(true);
      setPromptDismissed(true);
    }
    window.dispatchEvent(new Event('brewflow:notification-permission-changed'));
    if (next === 'granted' && user) {
      const synced = await ensurePersistentPushSubscription({
        id: user.id,
        full_name: user.full_name,
        role: user.role,
      });
      setPushState(synced);
      await showDevicePushNotification({
        title: 'BrewFlow POS — Notifikasi Aktif',
        body: 'Notifikasi perangkat aktif dan tersimpan otomatis.',
        tag: 'brewflow-push-ready',
        targetPage: 'dashboard',
        playSound: true,
        fromUserGesture: true,
      });
    }
  };

  const handleDismissPrompt = () => {
    setPromptDismissed(true);
    try {
      window.localStorage.setItem(PUSH_PROMPT_DISMISSED_STORAGE_KEY, 'true');
    } catch {
      // Ignore storage errors
    }
  };

  const effectiveStatus = deriveEffectiveNotificationStatus({
    permission,
    subscribed: pushState.subscribed,
    serverConfigured: pushState.serverConfigured,
    storedEnabled,
    promptDismissed,
    isIos: isIosDevice(),
    isStandalone: isStandalonePwa(),
    syncing: pushState.syncing,
  });

  const showPermissionPrompt = Boolean(user && effectiveStatus.shouldShowActivationPrompt);

  if (!liveToast && !showPermissionPrompt) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2.5">
      {liveToast && (
        <div
          role="status"
          data-testid="live-ops-toast"
          className="flex items-start gap-3 rounded-2xl border border-[#109A58]/35 bg-[#FFFFFF] p-4 shadow-xl"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
            <BellRing className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[#1A2E26]">{liveToast.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#6B7280]">{liveToast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              markNotificationRead(liveToast.id);
              setLiveToast(null);
            }}
            aria-label="Tutup notifikasi cepat"
            className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showPermissionPrompt && (
        <div
          role="region"
          aria-label="Aktivasi notifikasi perangkat"
          data-testid="device-notification-prompt"
          className="flex items-center gap-3 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-3.5 shadow-lg"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
            <BellRing className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#1A2E26]">Aktifkan Notifikasi</p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                data-testid="prompt-enable-device-push-btn"
                onClick={() => void handleEnableDeviceNotifications()}
                className="rounded-lg bg-[#109A58] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0D8A4E]"
              >
                Aktifkan
              </button>
              <button
                type="button"
                onClick={handleDismissPrompt}
                className="rounded-lg px-2 py-1.5 text-[11px] font-medium text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
              >
                Nanti
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
