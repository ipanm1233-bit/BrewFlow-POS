import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ErrorBoundary} from './components/common/ErrorBoundary.tsx';
import {installAppZoomLock} from './utils/zoomLock.ts';
import './index.css';

if (typeof window !== 'undefined') {
  installAppZoomLock(window, document);
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let hasReloadedForNewSw = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hasReloadedForNewSw) return;
    hasReloadedForNewSw = true;
    window.location.reload();
  });

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      void updateSW(true);
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      const checkForUpdate = () => {
        if (document.visibilityState === 'visible') {
          void registration.update().catch(() => {
            // Non-blocking SW update check
          });
        }
      };
      window.addEventListener('focus', checkForUpdate);
      document.addEventListener('visibilitychange', checkForUpdate);
      window.setInterval(checkForUpdate, 60_000);
    },
    onRegisterError(err) {
      console.warn('[PWA] Service worker registration skipped:', err);
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
