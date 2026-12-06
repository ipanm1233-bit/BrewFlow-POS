import React, { useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { useStore } from '../../context/StoreContext';

interface ModuleRefreshButtonProps {
  onAfterRefresh?: () => Promise<void> | void;
  compact?: boolean;
  label?: string;
  className?: string;
}

export function ModuleRefreshButton({
  onAfterRefresh,
  compact = false,
  label = 'Refresh',
  className = '',
}: ModuleRefreshButtonProps) {
  const { refreshAllFromSupabase } = useStore();
  const [refreshing, setRefreshing] = useState(false);
  const [justUpdated, setJustUpdated] = useState(false);

  const handleClick = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshAllFromSupabase();
      if (onAfterRefresh) {
        await onAfterRefresh();
      }
      setJustUpdated(true);
      window.setTimeout(() => setJustUpdated(false), 1800);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <button
      type="button"
      data-testid="module-refresh-btn"
      onClick={() => void handleClick()}
      disabled={refreshing}
      aria-label="Muat ulang data terbaru"
      title="Muat ulang data terbaru"
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white font-semibold text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58] disabled:opacity-60 whitespace-nowrap ${
        compact ? 'h-9 px-2.5 text-xs' : 'h-10 px-3.5 text-xs'
      } ${className}`}
    >
      {justUpdated && !refreshing ? (
        <Check className="h-4 w-4 text-[#109A58]" />
      ) : (
        <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-[#109A58]' : 'text-[#6B7280]'}`} />
      )}
      <span>{refreshing ? 'Memuat...' : justUpdated ? 'Diperbarui' : label}</span>
    </button>
  );
}
