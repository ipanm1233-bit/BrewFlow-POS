import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  PAGE_SIZE_OPTIONS,
  getPaginationPageNumbers,
} from '../../utils/pagination';

interface DataTablePaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  itemLabel?: string;
  pageSizeOptions?: readonly number[];
  className?: string;
}

export function DataTablePagination({
  currentPage,
  totalPages,
  totalItems,
  startIndex,
  endIndex,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'data',
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  className = '',
}: DataTablePaginationProps) {
  if (totalItems === 0) return null;

  const pageTokens = getPaginationPageNumbers(currentPage, totalPages);

  return (
    <div
      data-testid="table-pagination"
      className={`flex flex-col gap-3 border-t border-[#E5E7EB] bg-[#F9FAFB]/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 ${className}`}
    >
      {/* Left: Range summary + page size selector */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#6B7280]">
        <span className="tabular-nums" data-testid="pagination-summary">
          Menampilkan{' '}
          <span className="font-semibold text-[#1A2E26]">{startIndex}</span>
          {'\u2013'}
          <span className="font-semibold text-[#1A2E26]">{endIndex}</span> dari{' '}
          <span className="font-semibold text-[#1A2E26]">{totalItems}</span>{' '}
          {itemLabel}
        </span>

        <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-[#6B7280]">Tampilkan</span>
          <select
            aria-label="Jumlah data per halaman"
            data-testid="pagination-page-size"
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
              onPageChange(1);
            }}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none focus:ring-2 focus:ring-[#109A58]/15"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt} / hal
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Right: Page navigation controls */}
      {totalPages > 1 && (
        <nav
          aria-label="Navigasi halaman"
          className="flex items-center justify-end gap-1"
        >
          <button
            type="button"
            data-testid="pagination-prev"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
            aria-label="Halaman sebelumnya"
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-semibold text-[#1A2E26] whitespace-nowrap transition-colors hover:bg-[#F4F6F5] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sebelumnya</span>
          </button>

          <div className="flex items-center gap-1">
            {pageTokens.map((token, idx) =>
              token === 'ellipsis' ? (
                <span
                  key={`ellipsis-${idx}`}
                  className="inline-flex h-9 w-7 items-center justify-center text-xs font-medium text-[#9CA3AF] select-none"
                >
                  &hellip;
                </span>
              ) : (
                <button
                  key={token}
                  type="button"
                  data-testid={`pagination-page-${token}`}
                  aria-current={token === currentPage ? 'page' : undefined}
                  onClick={() => onPageChange(token)}
                  className={`inline-flex h-9 min-w-[36px] items-center justify-center rounded-lg px-2 text-xs font-semibold tabular-nums transition-colors ${
                    token === currentPage
                      ? 'bg-[#109A58] text-white shadow-xs'
                      : 'border border-[#E5E7EB] bg-white text-[#1A2E26] hover:bg-[#F4F6F5]'
                  }`}
                >
                  {token}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            data-testid="pagination-next"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(currentPage + 1)}
            aria-label="Halaman berikutnya"
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-semibold text-[#1A2E26] whitespace-nowrap transition-colors hover:bg-[#F4F6F5] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span className="hidden sm:inline">Berikutnya</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </nav>
      )}
    </div>
  );
}
