import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface PrintTargetPortalProps {
  children: ReactNode;
}

/**
 * Merender target cetak (`#brewflow-print-area`) langsung di bawah `document.body`.
 *
 * Sebelumnya target cetak berada di dalam modal yang punya `overflow-hidden`,
 * `max-h-*`, `backdrop-blur`, dan animasi `transform`. Saat `window.print()`,
 * ancestor seperti itu bisa memotong atau menggeser `position: fixed`
 * sehingga struk tidak tercetak lengkap (mis. daftar item hilang).
 *
 * Wrapper `sr-only print:not-sr-only` menyembunyikan salinan ini di layar,
 * tetapi menampilkannya saat print. Salinan preview yang terlihat di modal
 * tidak perlu lagi memakai `isPrintTarget`.
 */
export function PrintTargetPortal({ children }: PrintTargetPortalProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div data-testid="print-target-portal" className="sr-only print:not-sr-only">
      {children}
    </div>,
    document.body
  );
}
