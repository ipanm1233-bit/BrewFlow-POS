export const DEFAULT_PAGE_SIZE = 10;
export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

export type PageNumberToken = number | 'ellipsis';

export interface PaginationResult<T> {
  items: T[];
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startIndex: number; // 1-based inclusive display start (0 when empty)
  endIndex: number;   // 1-based inclusive display end (0 when empty)
  pageSize: number;
}

export function paginateItems<T>(
  items: readonly T[],
  requestedPage: number,
  requestedPageSize: number = DEFAULT_PAGE_SIZE
): PaginationResult<T> {
  const safePageSize = Number.isFinite(requestedPageSize) && requestedPageSize > 0
    ? Math.floor(requestedPageSize)
    : DEFAULT_PAGE_SIZE;

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));

  const normalizedRequested = Number.isFinite(requestedPage)
    ? Math.floor(requestedPage)
    : 1;
  const currentPage = Math.min(Math.max(1, normalizedRequested), totalPages);

  if (totalItems === 0) {
    return {
      items: [],
      currentPage: 1,
      totalPages: 1,
      totalItems: 0,
      startIndex: 0,
      endIndex: 0,
      pageSize: safePageSize,
    };
  }

  const sliceStart = (currentPage - 1) * safePageSize;
  const sliceEnd = Math.min(sliceStart + safePageSize, totalItems);

  return {
    items: items.slice(sliceStart, sliceEnd),
    currentPage,
    totalPages,
    totalItems,
    startIndex: sliceStart + 1,
    endIndex: sliceEnd,
    pageSize: safePageSize,
  };
}

export function getPaginationPageNumbers(
  currentPage: number,
  totalPages: number,
  siblingCount = 1
): PageNumberToken[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const safeCurrent = Math.min(Math.max(1, Math.floor(currentPage)), safeTotal);
  const safeSiblings = Math.max(0, Math.floor(siblingCount));

  // If total pages fit comfortably without ellipses (e.g. <= 7 when siblingCount=1), show all
  const maxVisibleWithoutEllipsis = safeSiblings * 2 + 5;
  if (safeTotal <= maxVisibleWithoutEllipsis) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }

  const leftSibling = Math.max(safeCurrent - safeSiblings, 2);
  const rightSibling = Math.min(safeCurrent + safeSiblings, safeTotal - 1);

  const showLeftEllipsis = leftSibling > 2;
  const showRightEllipsis = rightSibling < safeTotal - 1;

  const tokens: PageNumberToken[] = [1];

  if (showLeftEllipsis) {
    tokens.push('ellipsis');
  } else {
    for (let p = 2; p < leftSibling; p++) {
      tokens.push(p);
    }
  }

  for (let p = leftSibling; p <= rightSibling; p++) {
    tokens.push(p);
  }

  if (showRightEllipsis) {
    tokens.push('ellipsis');
  } else {
    for (let p = rightSibling + 1; p < safeTotal; p++) {
      tokens.push(p);
    }
  }

  tokens.push(safeTotal);
  return tokens;
}
