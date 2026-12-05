import type { AppNotification } from '../types';

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

const BROADCAST_CHANNEL_NAME = 'brewflow_ops_notifications_v1';

export function getBrowserNotificationPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission as NotificationPermissionState;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result as NotificationPermissionState;
  } catch {
    return getBrowserNotificationPermission();
  }
}

/**
 * Resolves the authoritative OS/browser notification permission by checking:
 * 1. `Notification.permission`
 * 2. `navigator.permissions.query({ name: 'notifications' })`
 * 3. Active Service Worker `PushSubscription` (guards installed mobile PWAs whose cold-start
 *    `Notification.permission` briefly lags as 'default' while OS permission is already granted).
 */
export async function resolveNotificationPermissionAsync(): Promise<NotificationPermissionState> {
  const syncPerm = getBrowserNotificationPermission();
  if (syncPerm === 'granted' || syncPerm === 'denied') {
    return syncPerm;
  }

  if (
    typeof navigator !== 'undefined' &&
    navigator.permissions &&
    typeof navigator.permissions.query === 'function'
  ) {
    try {
      const status = await navigator.permissions.query({
        name: 'notifications' as PermissionName,
      });
      if (status.state === 'granted') return 'granted';
      if (status.state === 'denied') return 'denied';
    } catch {
      // Safari / WebView fallback
    }
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.pushManager) {
        const sub = await reg.pushManager.getSubscription();
        if (sub?.endpoint) {
          return 'granted';
        }
      }
    } catch {
      // Ignore SW query failures
    }
  }

  return syncPerm;
}

/**
 * Observes notification permission across app restarts, background resume,
 * custom events, and the Permissions API so installed PWAs never falsely revert to 'default'.
 */
export function observeNotificationPermission(
  onChange: (permission: NotificationPermissionState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  let cancelled = false;
  const syncNow = () => {
    void resolveNotificationPermissionAsync().then((resolved) => {
      if (!cancelled) onChange(resolved);
    });
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      syncNow();
    }
  };

  window.addEventListener('brewflow:notification-permission-changed', syncNow);
  window.addEventListener('focus', syncNow);
  window.addEventListener('pageshow', syncNow);
  document.addEventListener('visibilitychange', handleVisibility);

  // Immediately reconcile on mount
  syncNow();

  let permStatus: PermissionStatus | null = null;
  if (
    typeof navigator !== 'undefined' &&
    navigator.permissions &&
    typeof navigator.permissions.query === 'function'
  ) {
    void navigator.permissions
      .query({ name: 'notifications' as PermissionName })
      .then((status) => {
        if (cancelled) return;
        permStatus = status;
        status.onchange = () => syncNow();
      })
      .catch(() => {});
  }

  return () => {
    cancelled = true;
    window.removeEventListener('brewflow:notification-permission-changed', syncNow);
    window.removeEventListener('focus', syncNow);
    window.removeEventListener('pageshow', syncNow);
    document.removeEventListener('visibilitychange', handleVisibility);
    if (permStatus) {
      permStatus.onchange = null;
    }
  };
}

let sharedAudioCtx: AudioContext | null = null;
let audioGestureUnlocked = false;
let audioUnlockListenersInstalled = false;

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function hasUserActivation(): boolean {
  if (audioGestureUnlocked) return true;
  if (typeof navigator === 'undefined') return false;
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
    .userActivation;
  return Boolean(activation?.hasBeenActive);
}

function unlockSharedAudioContext(): void {
  audioGestureUnlocked = true;
  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) return;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
  } catch {
    // Ignore Web Audio restrictions
  }
}

export function installNotificationAudioUnlock(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (audioUnlockListenersInstalled) return () => {};
  audioUnlockListenersInstalled = true;

  const handleFirstGesture = () => {
    unlockSharedAudioContext();
    window.removeEventListener('pointerdown', handleFirstGesture);
    window.removeEventListener('keydown', handleFirstGesture);
    window.removeEventListener('touchstart', handleFirstGesture);
    window.removeEventListener('click', handleFirstGesture);
  };

  window.addEventListener('pointerdown', handleFirstGesture, { passive: true });
  window.addEventListener('keydown', handleFirstGesture, { passive: true });
  window.addEventListener('touchstart', handleFirstGesture, { passive: true });
  window.addEventListener('click', handleFirstGesture, { passive: true });

  return () => {
    window.removeEventListener('pointerdown', handleFirstGesture);
    window.removeEventListener('keydown', handleFirstGesture);
    window.removeEventListener('touchstart', handleFirstGesture);
    window.removeEventListener('click', handleFirstGesture);
    audioUnlockListenersInstalled = false;
  };
}

export function isNotificationAudioUnlocked(): boolean {
  return hasUserActivation();
}

export function playNotificationChime(forceFromUserGesture = false): void {
  if (typeof window === 'undefined') return;
  if (forceFromUserGesture) {
    unlockSharedAudioContext();
  }
  if (!hasUserActivation()) {
    return;
  }

  try {
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;

    const scheduleTones = () => {
      if (ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const playTone = (freq: number, start: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.11, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + duration);
      };

      playTone(880, now, 0.14);
      playTone(1174.66, now + 0.12, 0.2);
    };

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(scheduleTones)
        .catch(() => {});
    } else if (ctx.state === 'running') {
      scheduleTones();
    }
  } catch {
    // Ignore autoplay or Web Audio restrictions
  }
}

export async function showDevicePushNotification(params: {
  title: string;
  body: string;
  tag?: string;
  targetPage?: string;
  playSound?: boolean;
  fromUserGesture?: boolean;
  requireInteraction?: boolean;
}): Promise<boolean> {
  if (params.playSound) {
    playNotificationChime(Boolean(params.fromUserGesture));
  }

  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  const effectivePermission = await resolveNotificationPermissionAsync();
  if (effectivePermission !== 'granted') {
    return false;
  }

  const targetPage = params.targetPage ?? 'dashboard';
  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: params.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag,
    renotify: Boolean(params.tag),
    requireInteraction: params.requireInteraction ?? false,
    vibrate: [180, 90, 180],
    data: {
      url: `/?page=${encodeURIComponent(targetPage)}`,
      targetPage,
      notificationId: params.tag ?? '',
    },
  };

  try {
    if ('serviceWorker' in navigator) {
      let registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1500)),
        ]);
      }
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fall back to direct Notification constructor
  }

  try {
    const notif = new Notification(params.title, options);
    notif.onclick = () => {
      try {
        window.focus();
        notif.close();
      } catch {
        // Ignore focus errors
      }
    };
    return true;
  } catch {
    return false;
  }
}

export function broadcastOperationalEvent(notification: AppNotification): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.postMessage({ type: 'NEW_NOTIFICATION', payload: notification });
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors
  }
}

export function subscribeOperationalBroadcast(
  onNotification: (notification: AppNotification) => void
): () => void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return () => {};
  }
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<{ type?: string; payload?: AppNotification }>) => {
      if (event.data?.type === 'NEW_NOTIFICATION' && event.data.payload) {
        onNotification(event.data.payload);
      }
    };
    return () => channel.close();
  } catch {
    return () => {};
  }
}
