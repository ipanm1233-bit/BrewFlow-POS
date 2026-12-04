export interface SearchableSelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
  searchText?: string;
}

export interface MatchSegment {
  text: string;
  matched: boolean;
}

export interface PopoverPosition {
  top: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

function normalizeQueryText(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Filters and ranks pick-list options by character/substring and multi-token search.
 * Ranking priority:
 *  0 - label starts with query
 *  1 - a word inside label starts with query
 *  2 - label contains query contiguously
 *  3 - all space-separated tokens match across label / group / searchText
 */
export function filterSearchableOptions(
  options: SearchableSelectOption[],
  rawQuery: string
): SearchableSelectOption[] {
  const query = normalizeQueryText(rawQuery);
  if (!query) return options;

  const tokens = query.split(' ').filter(Boolean);
  const wordBoundaryRegex = new RegExp(`(?:^|[\\s/\\-·(])${escapeRegExp(query)}`, 'i');

  const scored: Array<{ option: SearchableSelectOption; score: number; index: number }> = [];

  for (let i = 0; i < options.length; i += 1) {
    const opt = options[i];
    const labelLower = opt.label.toLowerCase();
    const haystack = `${labelLower} ${(opt.group ?? '').toLowerCase()} ${(opt.searchText ?? '').toLowerCase()}`;

    let score = -1;
    if (labelLower.startsWith(query)) {
      score = 0;
    } else if (wordBoundaryRegex.test(labelLower)) {
      score = 1;
    } else if (labelLower.includes(query)) {
      score = 2;
    } else if (tokens.every((token) => haystack.includes(token))) {
      score = 3;
    }

    if (score >= 0) {
      scored.push({ option: opt, score, index: i });
    }
  }

  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.map((entry) => entry.option);
}

/**
 * Splits an option label into matched/unmatched segments for subtle character highlighting.
 */
export function computeMatchSegments(label: string, rawQuery: string): MatchSegment[] {
  const query = normalizeQueryText(rawQuery);
  if (!query) {
    return [{ text: label, matched: false }];
  }

  const labelLower = label.toLowerCase();
  const directIdx = labelLower.indexOf(query);
  if (directIdx >= 0) {
    const segments: MatchSegment[] = [];
    if (directIdx > 0) {
      segments.push({ text: label.slice(0, directIdx), matched: false });
    }
    segments.push({ text: label.slice(directIdx, directIdx + query.length), matched: true });
    if (directIdx + query.length < label.length) {
      segments.push({ text: label.slice(directIdx + query.length), matched: false });
    }
    return segments;
  }

  // Fallback: highlight individual space-separated tokens
  const tokens = Array.from(new Set(query.split(' ').filter(Boolean))).sort(
    (a, b) => b.length - a.length
  );
  if (tokens.length === 0) {
    return [{ text: label, matched: false }];
  }

  const tokenRegex = new RegExp(`(${tokens.map(escapeRegExp).join('|')})`, 'ig');
  const parts = label.split(tokenRegex).filter((p) => p.length > 0);
  return parts.map((part) => ({
    text: part,
    matched: tokens.some((t) => part.toLowerCase() === t),
  }));
}

/**
 * Calculates viewport-safe popover geometry that flips above the trigger when
 * space below is limited and clamps horizontally within viewport margins.
 */
export function computePopoverPosition(
  triggerRect: { top: number; bottom: number; left: number; width: number },
  viewport: { width: number; height: number },
  desiredMaxHeight = 268,
  minWidth = 210
): PopoverPosition {
  const margin = 8;
  const gap = 6;
  const maxAllowedWidth = Math.max(160, viewport.width - margin * 2);
  const width = Math.min(Math.max(triggerRect.width, minWidth), maxAllowedWidth);

  let left = triggerRect.left;
  if (left + width > viewport.width - margin) {
    left = Math.max(margin, viewport.width - width - margin);
  }
  if (left < margin) {
    left = margin;
  }

  const spaceBelow = viewport.height - triggerRect.bottom - gap - margin;
  const spaceAbove = triggerRect.top - gap - margin;
  const shouldFlipTop = spaceBelow < 190 && spaceAbove > spaceBelow;

  if (shouldFlipTop) {
    const maxHeight = Math.max(140, Math.min(desiredMaxHeight, spaceAbove));
    return {
      top: Math.max(margin, triggerRect.top - gap - maxHeight),
      bottom: Math.max(margin, viewport.height - triggerRect.top + gap),
      left,
      width,
      maxHeight,
      placement: 'top',
    };
  }

  const maxHeight = Math.max(140, Math.min(desiredMaxHeight, spaceBelow));
  return {
    top: triggerRect.bottom + gap,
    left,
    width,
    maxHeight,
    placement: 'bottom',
  };
}

/**
 * Returns the next enabled option index for ArrowDown (+1) or ArrowUp (-1) navigation.
 */
export function getNextEnabledOptionIndex(
  options: SearchableSelectOption[],
  currentIndex: number,
  direction: 1 | -1
): number {
  const len = options.length;
  if (len === 0) return -1;

  for (let step = 1; step <= len; step += 1) {
    const candidate =
      currentIndex < 0
        ? direction === 1
          ? step - 1
          : len - step
        : (currentIndex + direction * step + len) % len;
    if (!options[candidate]?.disabled) {
      return candidate;
    }
  }
  return -1;
}
