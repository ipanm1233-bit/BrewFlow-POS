import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import {
  computeMatchSegments,
  computePopoverPosition,
  filterSearchableOptions,
  getNextEnabledOptionIndex,
  type PopoverPosition,
  type SearchableSelectOption,
} from '../../utils/searchableSelect';

export interface SearchableSelectChangeEvent {
  target: { value: string; name: string };
  currentTarget: { value: string; name: string };
}

export interface SearchableSelectProps {
  id?: string;
  name?: string;
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onChange?: (event: SearchableSelectChangeEvent) => void;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  onBlur?: () => void;
  className?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  title?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'data-testid'?: string;
  options?: SearchableSelectOption[];
  children?: React.ReactNode;
}

function extractNodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

function extractOptionsFromChildren(
  children: React.ReactNode,
  currentGroup?: string
): SearchableSelectOption[] {
  const result: SearchableSelectOption[] = [];

  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;

    if (child.type === React.Fragment) {
      const fragProps = child.props as { children?: React.ReactNode };
      result.push(...extractOptionsFromChildren(fragProps.children, currentGroup));
      return;
    }

    if (child.type === 'optgroup') {
      const groupProps = child.props as {
        label?: string;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const groupLabel = groupProps.label ?? '';
      const groupItems = extractOptionsFromChildren(groupProps.children, groupLabel);
      if (groupProps.disabled) {
        result.push(...groupItems.map((item) => ({ ...item, disabled: true })));
      } else {
        result.push(...groupItems);
      }
      return;
    }

    if (child.type === 'option') {
      const optProps = child.props as {
        value?: string | number;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const label = extractNodeText(optProps.children).trim();
      const rawValue = optProps.value !== undefined ? String(optProps.value) : label;
      result.push({
        value: rawValue,
        label: label || rawValue,
        group: currentGroup,
        disabled: Boolean(optProps.disabled),
      });
    }
  });

  return result;
}

/**
 * Compact, clutter-free searchable pick list component.
 * Renders as a clean single-line select trigger when closed and opens a
 * viewport-aware floating popover with instant character-by-character search.
 * Drop-in compatible with standard `<option>` / `<optgroup>` children and `onChange`.
 */
export function SearchableSelect({
  id,
  name = '',
  value,
  defaultValue,
  onChange,
  disabled = false,
  required = false,
  autoFocus = false,
  onBlur,
  className = '',
  placeholder = 'Pilih...',
  searchPlaceholder = 'Cari pilihan...',
  emptyMessage = 'Pilihan tidak ditemukan',
  title,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'data-testid': dataTestId,
  options: explicitOptions,
  children,
}: SearchableSelectProps) {
  const generatedId = useId();
  const listboxId = `${id || generatedId}-listbox`;

  const parsedOptions = useMemo<SearchableSelectOption[]>(() => {
    if (explicitOptions) return explicitOptions;
    return extractOptionsFromChildren(children);
  }, [explicitOptions, children]);

  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(() =>
    defaultValue !== undefined ? String(defaultValue) : parsedOptions[0]?.value ?? ''
  );

  const selectedValue = isControlled
    ? Array.isArray(value)
      ? String(value[0] ?? '')
      : String(value ?? '')
    : uncontrolledValue;

  const selectedOption = useMemo(
    () => parsedOptions.find((opt) => opt.value === selectedValue) ?? null,
    [parsedOptions, selectedValue]
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [popoverPos, setPopoverPos] = useState<PopoverPosition | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const filteredOptions = useMemo(
    () => filterSearchableOptions(parsedOptions, query),
    [parsedOptions, query]
  );

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    setPopoverPos(
      computePopoverPosition(
        { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width },
        { width: window.innerWidth, height: window.innerHeight },
        268,
        200
      )
    );
  }, []);

  const closePopover = useCallback((returnFocus = false) => {
    setOpen(false);
    setQuery('');
    setHighlightedIndex(-1);
    if (returnFocus) {
      window.requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const openPopover = useCallback(
    (initialQuery = '') => {
      if (disabled) return;
      setQuery(initialQuery);
      setOpen(true);
      updatePosition();
    },
    [disabled, updatePosition]
  );

  const commitSelection = useCallback(
    (option: SearchableSelectOption) => {
      if (option.disabled) return;
      if (!isControlled) {
        setUncontrolledValue(option.value);
      }
      onChange?.({
        target: { value: option.value, name },
        currentTarget: { value: option.value, name },
      });
      closePopover(true);
    },
    [isControlled, onChange, name, closePopover]
  );

  // Sync position and auto-focus compact search input when opened
  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = window.requestAnimationFrame(() => {
      updatePosition();
      searchInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, updatePosition]);

  // Keep popover anchored while scrolling containers or resizing window
  useEffect(() => {
    if (!open) return;
    const handleReposition = () => updatePosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  // Close when clicking outside trigger + popover
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closePopover(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open, closePopover]);

  useEffect(() => {
    if (autoFocus && !disabled) {
      triggerRef.current?.focus();
    }
  }, [autoFocus, disabled]);

  // Keep highlighted option valid as filter query changes
  useEffect(() => {
    if (!open) return;
    if (filteredOptions.length === 0) {
      setHighlightedIndex(-1);
      return;
    }
    if (!query.trim()) {
      const selIdx = filteredOptions.findIndex(
        (opt) => opt.value === selectedValue && !opt.disabled
      );
      setHighlightedIndex(selIdx >= 0 ? selIdx : getNextEnabledOptionIndex(filteredOptions, -1, 1));
    } else {
      setHighlightedIndex(getNextEnabledOptionIndex(filteredOptions, -1, 1));
    }
  }, [open, query, filteredOptions, selectedValue]);

  // Ensure highlighted item stays scrolled into view inside the listbox
  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    const el = optionRefs.current[highlightedIndex];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, highlightedIndex]);

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openPopover('');
      return;
    }
    // Type-ahead directly on focused trigger opens popover immediately with typed character
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openPopover(e.key);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => getNextEnabledOptionIndex(filteredOptions, prev, 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => getNextEnabledOptionIndex(filteredOptions, prev, -1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const targetOption =
        highlightedIndex >= 0
          ? filteredOptions[highlightedIndex]
          : filteredOptions.find((o) => !o.disabled);
      if (targetOption) {
        commitSelection(targetOption);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePopover(true);
      return;
    }
    if (e.key === 'Tab') {
      closePopover(false);
    }
  };

  const displayLabel = selectedOption ? selectedOption.label : placeholder;
  const isPlaceholder = !selectedOption || selectedOption.value === '';

  const popoverNode =
    open && popoverPos && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            data-searchable-select-popover="true"
            data-testid={dataTestId ? `${dataTestId}-popover` : undefined}
            style={{
              position: 'fixed',
              ...(popoverPos.placement === 'top' && popoverPos.bottom !== undefined
                ? { bottom: popoverPos.bottom }
                : { top: popoverPos.top }),
              left: popoverPos.left,
              width: popoverPos.width,
              maxHeight: popoverPos.maxHeight,
            }}
            className="z-[90] flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-xl"
          >
            {/* Compact inline character search input */}
            <div className="flex shrink-0 items-center gap-1.5 border-b border-[#F3F4F6] px-2.5 py-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={searchPlaceholder}
                aria-label={ariaLabel ? `Cari ${ariaLabel}` : 'Cari pilihan'}
                data-testid={dataTestId ? `${dataTestId}-search` : undefined}
                autoComplete="off"
                spellCheck={false}
                className="w-full min-w-0 bg-transparent text-xs text-[#1A2E26] placeholder:text-[#9CA3AF] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Hapus pencarian"
                  className="rounded p-0.5 text-[#9CA3AF] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Filtered options list */}
            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel || 'Daftar pilihan'}
              className="flex-1 overflow-y-auto py-1"
            >
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-[#6B7280]">
                  {query.trim() ? `${emptyMessage} untuk "${query.trim()}"` : emptyMessage}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const prevOpt = idx > 0 ? filteredOptions[idx - 1] : null;
                  const showGroupHeader = Boolean(opt.group && opt.group !== prevOpt?.group);
                  const isSelected = opt.value === selectedValue;
                  const isHighlighted = idx === highlightedIndex;
                  const segments = computeMatchSegments(opt.label, query);

                  return (
                    <React.Fragment key={`${opt.group ?? ''}-${opt.value}-${idx}`}>
                      {showGroupHeader && (
                        <div className="px-3 pb-1 pt-2 text-[11px] font-semibold text-[#6B7280]">
                          {opt.group}
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={opt.disabled}
                        onMouseEnter={() => {
                          if (!opt.disabled) setHighlightedIndex(idx);
                        }}
                        onClick={() => commitSelection(opt)}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                          opt.disabled
                            ? 'cursor-not-allowed text-[#9CA3AF]'
                            : isSelected
                              ? 'bg-[#E6F5EE]/75 font-semibold text-[#0D6E40]'
                              : isHighlighted
                                ? 'bg-[#F4F6F5] text-[#1A2E26]'
                                : 'text-[#1A2E26] hover:bg-[#F4F6F5]'
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {segments.map((seg, segIdx) =>
                            seg.matched ? (
                              <span
                                key={segIdx}
                                className="font-semibold text-[#109A58] underline decoration-[#109A58]/40 underline-offset-2"
                              >
                                {seg.text}
                              </span>
                            ) : (
                              <React.Fragment key={segIdx}>{seg.text}</React.Fragment>
                            )
                          )}
                        </span>
                        {isSelected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#109A58]" aria-hidden="true" />
                        )}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  const normalizedTriggerClass = useMemo(
    () => className.replace(/\bblock\b/g, '').trim(),
    [className]
  );
  const triggerDisplayClass = /\b(w-full|flex-1)\b/.test(normalizedTriggerClass)
    ? 'flex'
    : 'inline-flex';

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-required={required || undefined}
        data-testid={dataTestId}
        data-value={selectedValue}
        title={title ?? displayLabel}
        disabled={disabled}
        onClick={() => (open ? closePopover(false) : openPopover(''))}
        onKeyDown={handleTriggerKeyDown}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (open || (next && popoverRef.current?.contains(next))) return;
          onBlur?.();
        }}
        className={`${triggerDisplayClass} items-center justify-between gap-2 bg-white text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${normalizedTriggerClass} ${
          open ? 'border-[#109A58] ring-2 ring-[#109A58]/15' : ''
        }`}
      >
        <span
          className={`min-w-0 flex-1 truncate ${
            isPlaceholder && !selectedOption?.label ? 'text-[#6B7280]' : ''
          }`}
        >
          {displayLabel}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 text-[#6B7280] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#109A58]' : ''
          }`}
        />
      </button>
      {name && <input type="hidden" name={name} value={selectedValue} />}
      {popoverNode}
    </>
  );
}
