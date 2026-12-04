const INSTALLED_DISPLAY_MODES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)',
  '(display-mode: minimal-ui)',
  '(display-mode: window-controls-overlay)',
] as const;

const ZOOM_KEYS = new Set(['+', '=', '-', '_', '0']);
const ZOOM_CODES = new Set([
  'Equal',
  'Minus',
  'Digit0',
  'NumpadAdd',
  'NumpadSubtract',
  'Numpad0',
]);

export interface DisplayModeEnv {
  matchMedia?: (query: string) => { matches: boolean };
  navigatorStandalone?: boolean;
  referrer?: string;
}

/**
 * Detects whether the application is currently running as an installed app
 * (PWA standalone/fullscreen/minimal-ui/window-controls-overlay, iOS Home Screen,
 * or Android Trusted Web Activity).
 */
export function isInstalledPwaDisplayMode(env?: DisplayModeEnv): boolean {
  const matchMediaFn =
    env?.matchMedia ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? (q: string) => window.matchMedia(q)
      : undefined);

  if (matchMediaFn) {
    for (const query of INSTALLED_DISPLAY_MODES) {
      try {
        if (matchMediaFn(query).matches) {
          return true;
        }
      } catch {
        // Ignore unsupported media query
      }
    }
  }

  const iosStandalone =
    env?.navigatorStandalone !== undefined
      ? env.navigatorStandalone
      : typeof navigator !== 'undefined' &&
        (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (iosStandalone) {
    return true;
  }

  const referrer =
    env?.referrer !== undefined
      ? env.referrer
      : typeof document !== 'undefined'
        ? document.referrer
        : '';
  if (typeof referrer === 'string' && referrer.startsWith('android-app://')) {
    return true;
  }

  return false;
}

export function shouldBlockMultiTouchZoom(touchesLength: number): boolean {
  return Number.isFinite(touchesLength) && touchesLength > 1;
}

export function shouldBlockDoubleTapZoom(
  nowMs: number,
  lastTouchEndMs: number,
  isEditableTarget: boolean,
  thresholdMs = 300
): boolean {
  if (isEditableTarget) return false;
  if (!Number.isFinite(nowMs) || !Number.isFinite(lastTouchEndMs) || lastTouchEndMs <= 0) {
    return false;
  }
  const delta = nowMs - lastTouchEndMs;
  return delta > 0 && delta <= thresholdMs;
}

export function shouldBlockWheelZoom(event: { ctrlKey?: boolean; metaKey?: boolean }): boolean {
  return Boolean(event.ctrlKey || event.metaKey);
}

export function shouldBlockKeyboardZoom(event: {
  ctrlKey?: boolean;
  metaKey?: boolean;
  key?: string;
  code?: string;
}): boolean {
  if (!event.ctrlKey && !event.metaKey) {
    return false;
  }
  if (event.key && ZOOM_KEYS.has(event.key)) {
    return true;
  }
  if (event.code && ZOOM_CODES.has(event.code)) {
    return true;
  }
  return false;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="tab"], [role="menuitem"]';

export function isInteractiveOrEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  };
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest(INTERACTIVE_SELECTOR)) {
    return true;
  }
  const tag = (el.tagName || '').toUpperCase();
  return (
    tag === 'BUTTON' ||
    tag === 'A' ||
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'LABEL'
  );
}

/**
 * Installs multi-layer zoom prevention for installed PWA & touch viewports:
 * 1. Syncs `data-pwa-installed="true"` on `<html>` so CSS lock rules apply immediately.
 * 2. Blocks iOS/iPadOS Safari pinch gestures (`gesturestart`/`gesturechange`/`gestureend`).
 * 3. Blocks multi-touch pinch (`touchstart`/`touchmove` with >1 finger) and rapid double-tap zoom
 *    on non-interactive surfaces (while preserving rapid clicks on POS buttons & inputs).
 * 4. Blocks desktop/trackpad zoom (`Ctrl/Cmd + wheel`, trackpad pinch, `Ctrl/Cmd + +/-/0`)
 *    whenever running in an installed PWA window (`standalone`, `fullscreen`, `minimal-ui`,
 *    `window-controls-overlay`, iOS Home Screen, or Android TWA).
 */
export function installAppZoomLock(
  win: Window = window,
  doc: Document = document
): () => void {
  let installed = isInstalledPwaDisplayMode({
    matchMedia: typeof win.matchMedia === 'function' ? (q) => win.matchMedia(q) : undefined,
    navigatorStandalone:
      (win.navigator as unknown as { standalone?: boolean } | undefined)?.standalone === true,
    referrer: doc.referrer,
  });

  const syncInstalledAttribute = () => {
    installed = isInstalledPwaDisplayMode({
      matchMedia: typeof win.matchMedia === 'function' ? (q) => win.matchMedia(q) : undefined,
      navigatorStandalone:
        (win.navigator as unknown as { standalone?: boolean } | undefined)?.standalone === true,
      referrer: doc.referrer,
    });
    if (installed) {
      doc.documentElement.dataset.pwaInstalled = 'true';
    } else {
      delete doc.documentElement.dataset.pwaInstalled;
    }
  };

  syncInstalledAttribute();

  let lastTouchEndMs = 0;

  const handleTouchStart = (event: TouchEvent) => {
    if (shouldBlockMultiTouchZoom(event.touches.length) && event.cancelable) {
      event.preventDefault();
    }
  };

  const handleTouchMove = (event: TouchEvent) => {
    if (shouldBlockMultiTouchZoom(event.touches.length) && event.cancelable) {
      event.preventDefault();
    }
  };

  const handleTouchEnd = (event: TouchEvent) => {
    if (event.touches.length > 0) return;
    const now = Date.now();
    const interactive = isInteractiveOrEditableTarget(event.target);
    if (shouldBlockDoubleTapZoom(now, lastTouchEndMs, interactive) && event.cancelable) {
      event.preventDefault();
    }
    lastTouchEndMs = now;
  };

  const handleGesture = (event: Event) => {
    if (event.cancelable) {
      event.preventDefault();
    }
  };

  const handleWheel = (event: WheelEvent) => {
    if (!installed) return;
    if (shouldBlockWheelZoom(event) && event.cancelable) {
      event.preventDefault();
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!installed) return;
    if (shouldBlockKeyboardZoom(event) && event.cancelable) {
      event.preventDefault();
    }
  };

  const handleAppInstalled = () => {
    installed = true;
    doc.documentElement.dataset.pwaInstalled = 'true';
  };

  doc.addEventListener('touchstart', handleTouchStart, { passive: false });
  doc.addEventListener('touchmove', handleTouchMove, { passive: false });
  doc.addEventListener('touchend', handleTouchEnd, { passive: false });
  doc.addEventListener('gesturestart', handleGesture, { passive: false });
  doc.addEventListener('gesturechange', handleGesture, { passive: false });
  doc.addEventListener('gestureend', handleGesture, { passive: false });
  win.addEventListener('wheel', handleWheel, { passive: false });
  win.addEventListener('keydown', handleKeyDown, { passive: false });
  win.addEventListener('appinstalled', handleAppInstalled);

  const mediaListeners: Array<{ mql: MediaQueryList; handler: () => void }> = [];
  if (typeof win.matchMedia === 'function') {
    for (const query of INSTALLED_DISPLAY_MODES) {
      try {
        const mql = win.matchMedia(query);
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', syncInstalledAttribute);
          mediaListeners.push({ mql, handler: syncInstalledAttribute });
        }
      } catch {
        // Ignore unsupported media query
      }
    }
  }

  return () => {
    doc.removeEventListener('touchstart', handleTouchStart);
    doc.removeEventListener('touchmove', handleTouchMove);
    doc.removeEventListener('touchend', handleTouchEnd);
    doc.removeEventListener('gesturestart', handleGesture);
    doc.removeEventListener('gesturechange', handleGesture);
    doc.removeEventListener('gestureend', handleGesture);
    win.removeEventListener('wheel', handleWheel);
    win.removeEventListener('keydown', handleKeyDown);
    win.removeEventListener('appinstalled', handleAppInstalled);
    for (const { mql, handler } of mediaListeners) {
      mql.removeEventListener('change', handler);
    }
  };
}
