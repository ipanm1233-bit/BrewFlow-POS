import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

interface ModalPortalProps {
  children: React.ReactNode;
  open?: boolean;
}

/**
 * Renders modal overlays directly into `document.body` via React Portal so
 * `position: fixed` is always anchored to the browser viewport rather than
 * any scrolled or transformed ancestor container.
 */
export function ModalPortal({ children, open = true }: ModalPortalProps) {
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) return null;
  if (typeof document === 'undefined') return <>{children}</>;

  return createPortal(children, document.body);
}
