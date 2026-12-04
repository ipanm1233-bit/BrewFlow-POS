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
  registerSW({
    immediate: true,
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
