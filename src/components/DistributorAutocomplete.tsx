import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MedicineBatch, StockistPayable } from '../types/pharmacy';

export interface DistributorSuggestion {
  name: string;
  gstin?: string;
  billCount: number;
  batchCount: number;
}

export function buildDistributorSuggestions(
  stockists: StockistPayable[] = [],
  batches: MedicineBatch[] = []
): DistributorSuggestion[] {
  const map = new Map<
    string,
    {
      name: string;
      gstin: string;
      invoiceKeys: Set<string>;
      batchCount: number;
    }
  >();

  const ensureEntry = (rawName: string) => {
    const cleaned = rawName.trim();
    if (!cleaned || cleaned.toLowerCase() === 'wholesale stockist') return null;
    const key = cleaned.toLowerCase();
    let existing = map.get(key);
    if (!existing) {
      existing = {
        name: cleaned,
        gstin: '',
        invoiceKeys: new Set<string>(),
        batchCount: 0,
      };
      map.set(key, existing);
    }
    return existing;
  };

  stockists.forEach((stk) => {
    const entry = ensureEntry(stk.supplierName);
    if (!entry) return;
    if (!entry.gstin && stk.gstin && stk.gstin !== 'N/A') {
      entry.gstin = stk.gstin;
    }
    if (stk.invoiceNo?.trim()) {
      entry.invoiceKeys.add(stk.invoiceNo.trim().toLowerCase());
    } else {
      entry.invoiceKeys.add(stk.id);
    }
  });

  batches.forEach((batch) => {
    const entry = ensureEntry(batch.supplierName);
    if (!entry) return;
    entry.batchCount += 1;
    if (batch.purchaseInvoiceNo?.trim()) {
      entry.invoiceKeys.add(batch.purchaseInvoiceNo.trim().toLowerCase());
    }
  });

  return Array.from(map.values())
    .map((item) => ({
      name: item.name,
      gstin: item.gstin || undefined,
      billCount: item.invoiceKeys.size,
      batchCount: item.batchCount,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function renderHighlightedMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);
  return (
    <>
      {before}
      <span className="bg-primary-fixed text-on-primary-fixed px-0.5 rounded-sm font-extrabold">
        {match}
      </span>
      {after}
    </>
  );
}

interface DistributorAutocompleteProps {
  value: string;
  onChange: (nextName: string) => void;
  distributors: DistributorSuggestion[];
  placeholder?: string;
  required?: boolean;
  inputClassName?: string;
  ariaLabel?: string;
}

export const DistributorAutocomplete: React.FC<DistributorAutocompleteProps> = ({
  value,
  onChange,
  distributors,
  placeholder = 'Type distributor name (e.g. D...)',
  required = false,
  inputClassName = 'w-full h-10 md:h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13px] font-bold text-primary',
  ariaLabel = 'Supplier / Distributor',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const query = value.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!query) return distributors;

    const scored: Array<{ item: DistributorSuggestion; rank: number }> = [];
    for (const item of distributors) {
      const lowerName = item.name.toLowerCase();
      const lowerGstin = (item.gstin ?? '').toLowerCase();
      if (lowerName.startsWith(query)) {
        scored.push({ item, rank: 0 });
      } else if (
        lowerName
          .split(/[\s.,/-]+/)
          .some((word) => word.length > 0 && word.startsWith(query))
      ) {
        scored.push({ item, rank: 1 });
      } else if (lowerName.includes(query) || (lowerGstin && lowerGstin.includes(query))) {
        scored.push({ item, rank: 2 });
      }
    }

    scored.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.item.name.localeCompare(b.item.name);
    });

    return scored.map((s) => s.item);
  }, [distributors, query]);

  const hasExactMatch = useMemo(
    () => query.length > 0 && distributors.some((d) => d.name.toLowerCase() === query),
    [distributors, query]
  );

  useEffect(() => {
    setHighlightIdx(0);
  }, [query, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [isOpen]);

  const handleSelect = (name: string) => {
    onChange(name);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(true);
      return;
    }
    if (e.key === 'Tab') {
      setIsOpen(false);
      return;
    }
    if (!showDropdown) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightIdx((prev) => (matches.length > 0 ? (prev + 1) % matches.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightIdx((prev) =>
        matches.length > 0 ? (prev - 1 + matches.length) % matches.length : 0
      );
    } else if (e.key === 'Enter' && !e.shiftKey) {
      if (matches.length > 0 && highlightIdx >= 0 && highlightIdx < matches.length) {
        e.preventDefault();
        e.stopPropagation();
        handleSelect(matches[highlightIdx].name);
      } else {
        setIsOpen(false);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      setIsOpen(false);
    }
  };

  const showDropdown = isOpen && (matches.length > 0 || query.length > 0);

  return (
    <div
      ref={containerRef}
      onBlur={(e) => {
        if (!containerRef.current?.contains(e.relatedTarget as Node | null)) {
          setIsOpen(false);
        }
      }}
      className="relative"
    >
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          data-step2-nav="true"
          autoComplete="off"
          required={required}
          value={value}
          onFocus={() => setIsOpen(true)}
          onClick={() => setIsOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`${inputClassName} pr-14`}
        />
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {value.trim().length > 0 && (
            <button
              type="button"
              tabIndex={-1}
              aria-label="Clear distributor"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange('');
                setIsOpen(true);
                inputRef.current?.focus();
              }}
              className="w-7 h-7 rounded-md flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-error-container/40 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label="Show saved distributors"
            onMouseDown={(e) => {
              e.preventDefault();
              setIsOpen((prev) => !prev);
              inputRef.current?.focus();
            }}
            className="w-7 h-7 rounded-md flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-surface-container cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              {showDropdown ? 'expand_less' : 'expand_more'}
            </span>
          </button>
        </div>
      </div>

      {showDropdown && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 z-50 rounded-xl border border-primary/35 bg-surface-container-lowest shadow-xl overflow-hidden"
        >
          <div className="px-3 py-1.5 bg-surface-container-low border-b border-outline-variant/50 flex items-center justify-between font-mono text-[10px] font-bold text-on-surface-variant">
            <span>
              {query
                ? `Matching Distributors (${matches.length})`
                : `Saved Distributors (${matches.length})`}
            </span>
            <span className="hidden sm:inline text-[9.5px] opacity-80">
              ↑↓ Select · Enter
            </span>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-outline-variant/30">
            {matches.length > 0 ? (
              matches.map((dist, idx) => {
                const isActive = idx === highlightIdx;
                const isSelected = value.trim().toLowerCase() === dist.name.toLowerCase();
                return (
                  <button
                    key={dist.name}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelect(dist.name);
                    }}
                    className={`w-full min-h-[44px] px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-primary-fixed/40 text-primary'
                        : isSelected
                        ? 'bg-secondary-container/35 text-secondary'
                        : 'hover:bg-surface-container-low text-on-surface'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-bold truncate">
                        {renderHighlightedMatch(dist.name, value)}
                      </div>
                      <div className="font-mono text-[10px] text-on-surface-variant flex flex-wrap items-center gap-2 mt-0.5">
                        {dist.gstin && <span>GSTIN: {dist.gstin}</span>}
                        {dist.billCount > 0 && (
                          <span>
                            {dist.billCount} {dist.billCount === 1 ? 'bill' : 'bills'}
                          </span>
                        )}
                        {dist.batchCount > 0 && (
                          <span>
                            {dist.batchCount} {dist.batchCount === 1 ? 'batch' : 'batches'}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[17px] text-primary shrink-0">
                      {isSelected ? 'check_circle' : 'north_west'}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-2.5 font-mono text-[11px] text-on-surface-variant">
                No saved distributor matches "{value.trim()}".
              </div>
            )}

            {query.length > 0 && !hasExactMatch && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(value.trim());
                }}
                className="w-full min-h-[42px] px-3 py-2 text-left bg-secondary-container/25 hover:bg-secondary-container/45 text-secondary font-mono text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">add_business</span>
                <span className="truncate">Use new distributor: "{value.trim()}"</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
