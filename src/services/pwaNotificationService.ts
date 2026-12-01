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

/**
 * Installs one-time passive user-gesture listeners so Web Audio chime can play cleanly
 * when cross-device notifications arrive, without triggering Chrome autoplay console warnings.
 */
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

/**
 * Plays a gentle two-tone operational chime using Web Audio API (no external audio assets needed).
 * Strictly respects browser autoplay policy so it NEVER logs AudioContext autoplay warnings.
 */
export function playNotificationChime(forceFromUserGesture = false): void {
  if (typeof window === 'undefined') return;
  if (forceFromUserGesture) {
    unlockSharedAudioContext();
  }
  if (!hasUserActivation()) {
    // Do not create or start an AudioContext before the user has interacted with the page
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

/**
 * Dispatches an OS / PWA notification via the active Service Worker registration
 * (best for installed mobile/desktop PWAs) with fallback to the standard Web Notification API.
 */
export async function showDevicePushNotification(params: {
  title: string;
  body: string;
  tag?: string;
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
  if (Notification.permission !== 'granted') {
    return false;
  }

  const options: NotificationOptions & { vibrate?: number[] } = {
    body: params.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag,
    requireInteraction: params.requireInteraction ?? false,
    vibrate: [180, 90, 180],
  };

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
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

/**
 * Broadcasts an operational event across open tabs/windows on the same origin
 * so Owner & Cashier windows stay instantly synchronized alongside localStorage & Supabase.
 */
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
