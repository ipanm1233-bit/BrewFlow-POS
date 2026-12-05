import { getAppSessionToken, supabase } from '../lib/supabase';
import type { PageId, UserRole } from '../types';
import { getBrowserDeviceSummary } from '../utils/usernameAuth';
import {
  getBrowserNotificationPermission,
  resolveNotificationPermissionAsync,
  type NotificationPermissionState,
} from './pwaNotificationService';

export const DEVICE_PUSH_ENABLED_STORAGE_KEY = 'brewflow_device_push_enabled_v1';
export const DEVICE_PUSH_ENDPOINT_STORAGE_KEY = 'brewflow_push_endpoint_v1';
export const PUSH_PROMPT_DISMISSED_STORAGE_KEY = 'brewflow_push_prompt_dismissed_v1';
export const PUSH_SUBSCRIPTION_CHANGED_EVENT = 'brewflow:push-subscription-changed';

export interface WebPushConfig {
  configured: boolean;
  publicKey: string | null;
}

export interface PersistentPushState {
  permission: NotificationPermissionState;
  subscribed: boolean;
  serverConfigured: boolean;
  persisted: boolean;
  endpoint: string | null;
  syncing: boolean;
  error?: string;
}

export interface EffectiveNotificationStatus {
  isEnabled: boolean;
  backgroundPushReady: boolean;
  needsIosHomeScreen: boolean;
  shouldShowActivationPrompt: boolean;
  label: string;
}

export interface SerializedPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

let cachedServerConfig: WebPushConfig | null = null;
let lastServerConfigFetchedAt = 0;
const SERVER_CONFIG_TTL_MS = 5 * 60 * 1000;

let latestPushState: PersistentPushState = {
  permission: 'default',
  subscribed: false,
  serverConfigured: false,
  persisted: false,
  endpoint: null,
  syncing: false,
};

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const trimmed = String(base64String ?? '').trim();
  const padding = '='.repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, '+').replace(/_/g, '/');

  const rawData =
    typeof atob === 'function'
      ? atob(base64)
      : Buffer.from(base64, 'base64').toString('binary');
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIosDevice(userAgent?: string): boolean {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return /iphone|ipad|ipod/i.test(ua);
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof window.matchMedia === 'function') {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches
    );
  }
  return false;
}

export function getStoredPushPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(DEVICE_PUSH_ENABLED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setStoredPushPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEVICE_PUSH_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
    if (enabled) {
      window.localStorage.setItem(PUSH_PROMPT_DISMISSED_STORAGE_KEY, 'true');
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function getCachedPushEndpoint(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(DEVICE_PUSH_ENDPOINT_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setCachedPushEndpoint(endpoint: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (endpoint && endpoint.trim()) {
      window.localStorage.setItem(DEVICE_PUSH_ENDPOINT_STORAGE_KEY, endpoint.trim());
    } else {
      window.localStorage.removeItem(DEVICE_PUSH_ENDPOINT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function deriveEffectiveNotificationStatus(params: {
  permission: NotificationPermissionState;
  subscribed: boolean;
  serverConfigured: boolean;
  storedEnabled: boolean;
  promptDismissed: boolean;
  isIos: boolean;
  isStandalone: boolean;
  syncing?: boolean;
}): EffectiveNotificationStatus {
  const needsIosHomeScreen = params.isIos && !params.isStandalone;

  if (params.permission === 'unsupported') {
    return {
      isEnabled: false,
      backgroundPushReady: false,
      needsIosHomeScreen,
      shouldShowActivationPrompt: false,
      label: needsIosHomeScreen ? 'Instal ke Layar Utama (iOS)' : 'Tidak didukung browser',
    };
  }

  if (params.permission === 'denied') {
    return {
      isEnabled: false,
      backgroundPushReady: false,
      needsIosHomeScreen,
      shouldShowActivationPrompt: false,
      label: 'Izin notifikasi diblokir',
    };
  }

  if (params.permission === 'granted' || (params.storedEnabled && params.subscribed)) {
    const backgroundPushReady = Boolean(params.subscribed && params.serverConfigured);
    return {
      isEnabled: true,
      backgroundPushReady,
      needsIosHomeScreen,
      shouldShowActivationPrompt: false,
      label: backgroundPushReady ? 'Push latar belakang aktif' : 'Notifikasi perangkat aktif',
    };
  }

  return {
    isEnabled: false,
    backgroundPushReady: false,
    needsIosHomeScreen,
    shouldShowActivationPrompt: !params.promptDismissed && !params.storedEnabled,
    label: 'Notifikasi belum aktif',
  };
}

export function getLatestPersistentPushState(): PersistentPushState {
  return {
    ...latestPushState,
    permission:
      latestPushState.permission === 'granted'
        ? 'granted'
        : getBrowserNotificationPermission(),
  };
}

function updatePushState(partial: Partial<PersistentPushState>): PersistentPushState {
  latestPushState = {
    ...latestPushState,
    ...partial,
  };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(PUSH_SUBSCRIPTION_CHANGED_EVENT));
  }
  return latestPushState;
}

async function buildApiHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };

  const appToken = getAppSessionToken();
  if (appToken) {
    headers.Authorization = `Bearer ${appToken}`;
    return headers;
  }

  if (supabase) {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
    } catch {
      // Ignore auth session read errors
    }
  }

  return headers;
}

export async function fetchWebPushConfig(forceRefresh = false): Promise<WebPushConfig> {
  if (typeof window === 'undefined') {
    return { configured: false, publicKey: null };
  }

  const now = Date.now();
  if (
    !forceRefresh &&
    cachedServerConfig &&
    now - lastServerConfigFetchedAt < SERVER_CONFIG_TTL_MS
  ) {
    return cachedServerConfig;
  }

  try {
    const res = await fetch('/api/web-push', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { configured: false, publicKey: null };
    }
    const data = (await res.json()) as { configured?: boolean; publicKey?: string | null };
    cachedServerConfig = {
      configured: Boolean(data.configured && data.publicKey),
      publicKey: data.publicKey ?? null,
    };
    lastServerConfigFetchedAt = now;
    return cachedServerConfig;
  } catch {
    return { configured: false, publicKey: null };
  }
}

async function waitForServiceWorkerReady(
  timeoutMs = 6000
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) {
      return existing;
    }

    const readyPromise = navigator.serviceWorker.ready;
    const timeoutPromise = new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), timeoutMs);
    });
    const resolved = await Promise.race([readyPromise, timeoutPromise]);
    if (resolved) return resolved;
    return existing ?? null;
  } catch {
    return null;
  }
}

function serializeSubscription(sub: PushSubscription): SerializedPushSubscription | null {
  try {
    const json = sub.toJSON();
    const endpoint = typeof json.endpoint === 'string' ? json.endpoint.trim() : sub.endpoint;
    const p256dh = json.keys?.p256dh ?? '';
    const auth = json.keys?.auth ?? '';
    if (!endpoint || !p256dh || !auth) return null;
    return {
      endpoint,
      expirationTime: json.expirationTime ?? null,
      keys: { p256dh, auth },
    };
  } catch {
    return null;
  }
}

export async function ensurePersistentPushSubscription(user: {
  id: string;
  full_name: string;
  role: UserRole;
}): Promise<PersistentPushState> {
  const permission = await resolveNotificationPermissionAsync();
  if (permission !== 'granted') {
    return updatePushState({
      permission,
      subscribed: false,
      persisted: false,
      syncing: false,
    });
  }

  setStoredPushPreference(true);
  updatePushState({ permission: 'granted', syncing: true, error: undefined });

  const config = await fetchWebPushConfig();
  if (!config.configured || !config.publicKey) {
    return updatePushState({
      permission: 'granted',
      serverConfigured: false,
      subscribed: Boolean(getCachedPushEndpoint()),
      persisted: false,
      endpoint: getCachedPushEndpoint(),
      syncing: false,
    });
  }

  const registration = await waitForServiceWorkerReady();
  if (!registration || !('pushManager' in registration)) {
    return updatePushState({
      permission: 'granted',
      serverConfigured: true,
      subscribed: false,
      persisted: false,
      syncing: false,
    });
  }

  let subscription: PushSubscription | null = null;
  try {
    subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    }
  } catch (err) {
    const errName = err instanceof Error ? err.name : '';
    if (errName === 'InvalidStateError') {
      try {
        const stale = await registration.pushManager.getSubscription();
        if (stale) await stale.unsubscribe();
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.publicKey),
        });
      } catch {
        return updatePushState({
          permission: 'granted',
          serverConfigured: true,
          subscribed: false,
          persisted: false,
          syncing: false,
        });
      }
    } else {
      return updatePushState({
        permission: 'granted',
        serverConfigured: true,
        subscribed: false,
        persisted: false,
        syncing: false,
      });
    }
  }

  const serialized = subscription ? serializeSubscription(subscription) : null;
  if (!serialized) {
    return updatePushState({
      permission: 'granted',
      serverConfigured: true,
      subscribed: false,
      persisted: false,
      syncing: false,
    });
  }

  setCachedPushEndpoint(serialized.endpoint);

  try {
    const headers = await buildApiHeaders();
    const response = await fetch('/api/web-push', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({
        action: 'subscribe',
        subscription: serialized,
        employeeId: user.id,
        employeeName: user.full_name,
        employeeRole: user.role,
        deviceLabel: getBrowserDeviceSummary(),
      }),
    });

    if (!response.ok) {
      return updatePushState({
        permission: 'granted',
        serverConfigured: true,
        subscribed: true,
        persisted: false,
        endpoint: serialized.endpoint,
        syncing: false,
      });
    }

    const result = (await response.json().catch(() => null)) as {
      ok?: boolean;
      persisted?: boolean;
      error?: string;
    } | null;

    return updatePushState({
      permission: 'granted',
      serverConfigured: true,
      subscribed: true,
      persisted: Boolean(result?.persisted),
      endpoint: serialized.endpoint,
      syncing: false,
      error: result?.ok === false ? result.error : undefined,
    });
  } catch {
    return updatePushState({
      permission: 'granted',
      serverConfigured: true,
      subscribed: true,
      persisted: false,
      endpoint: serialized.endpoint,
      syncing: false,
    });
  }
}

export async function sendTestBackgroundPush(): Promise<{
  ok: boolean;
  configured: boolean;
  error?: string;
}> {
  if (typeof window === 'undefined') {
    return { ok: false, configured: false };
  }

  try {
    const registration = await waitForServiceWorkerReady(4000);
    const sub = registration?.pushManager
      ? await registration.pushManager.getSubscription()
      : null;
    const serialized = sub ? serializeSubscription(sub) : null;
    if (!serialized) {
      return {
        ok: false,
        configured: latestPushState.serverConfigured,
        error: 'Langganan push belum aktif.',
      };
    }

    const headers = await buildApiHeaders();
    const res = await fetch('/api/web-push', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({
        action: 'test',
        subscription: serialized,
        title: 'BrewFlow POS — Tes Push',
        body: 'Notifikasi latar belakang aktif.',
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      configured?: boolean;
      error?: string;
    } | null;

    return {
      ok: Boolean(res.ok && data?.ok),
      configured: Boolean(data?.configured),
      error: data?.error,
    };
  } catch (err) {
    return {
      ok: false,
      configured: latestPushState.serverConfigured,
      error: err instanceof Error ? err.message : 'Gagal mengirim tes push.',
    };
  }
}

export async function dispatchBackgroundWebPush(params: {
  title: string;
  body: string;
  tag: string;
  targetPage: PageId;
  notificationId: string;
  targetRoles: UserRole[];
  requireInteraction?: boolean;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!params.targetRoles || params.targetRoles.length === 0) return;

  try {
    const headers = await buildApiHeaders();
    await fetch('/api/web-push', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      keepalive: true,
      body: JSON.stringify({
        action: 'send',
        title: params.title,
        body: params.body,
        tag: params.tag,
        targetPage: params.targetPage,
        notificationId: params.notificationId,
        targetRoles: params.targetRoles,
        requireInteraction: Boolean(params.requireInteraction),
        senderEndpoint: getCachedPushEndpoint() ?? '',
      }),
    });
  } catch {
    // Non-blocking best-effort background push
  }
}

export function syncNotificationAppBadge(unreadCount: number): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (unreadCount > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(unreadCount).catch(() => {});
    } else if (unreadCount <= 0 && typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => {});
    }
  } catch {
    // Ignore unsupported badge APIs
  }
}
