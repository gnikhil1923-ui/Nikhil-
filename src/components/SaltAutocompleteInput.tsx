import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INDIAN_PHARMA_SALTS } from '../data/indianPharmaSalts';
import { Medicine } from '../types/pharmacy';
import {
  ExternalSaltSuggestion,
  isMissingOrPlaceholderSalt,
  suggestExternalSaltsApi,
} from '../utils/saltLookup';

export const COMMON_PHARMA_SALTS = INDIAN_PHARMA_SALTS;

export interface SaltSuggestionItem {
  salt: string;
  catalogCount: number;
  sampleBrands: string[];
  source: 'stock' | 'external' | 'ai';
  category?: string;
  score: number;
}

interface SaltAutocompleteInputProps {
  value: string;
  onChange: (val: string) => void;
  medicines: Medicine[];
  medicineNameHint?: string;
  placeholder?: string;
  inputClassName?: string;
  tabIndex?: number;
  autoFocus?: boolean;
  ariaLabel?: string;
  compact?: boolean;
  dropdownDirection?: 'down' | 'up';
  onEnterKey?: () => void;
}

const aiSaltCache = new Map<string, ExternalSaltSuggestion[]>();

function normalizePharmaSpelling(text: string): string {
  return text
    .toLowerCase()
    .replace(/amoxy/g, 'amoxi')
    .replace(/guaiphenesin/g, 'guaifenesin')
    .replace(/sulph/g, 'sulf')
    .replace(/acetaminophen/g, 'paracetamol');
}

function isStrengthOrFormToken(tok: string): boolean {
  return /^(?:\d+(?:\.\d+)?(?:mg|mcg|g|ml|iu|%|au)?|sr|er|xl|cr|mr|dt|md|tr|iv|im|tab|tabs|cap|caps|syp|syrup|inj|gel|drop|drops|cream|oint|ointment|lotion|spray|respules|rotacaps|inhaler|powder|sachet|suspension|solution)$/.test(
    tok
  );
}

export function buildSimilarSaltSuggestions(
  query: string,
  medicines: Medicine[],
  medicineNameHint = '',
  limit = 12,
  extraExternalSalts: ExternalSaltSuggestion[] = [],
  onlyExternal = false
): SaltSuggestionItem[] {
  const catalogMap = new Map<
    string,
    {
      salt: string;
      count: number;
      brands: string[];
      source: 'stock' | 'external' | 'ai';
      category?: string;
    }
  >();

  const registerSalt = (
    rawSalt: string,
    brandName: string | undefined,
    source: 'stock' | 'external' | 'ai',
    category?: string
  ) => {
    const clean = rawSalt.trim();
    if (!clean) return;
    const key = clean.toLowerCase().replace(/\s+/g, ' ');
    const prev = catalogMap.get(key);
    if (prev) {
      if (source === 'stock') {
        prev.count += 1;
        prev.source = 'stock';
        if (brandName && prev.brands.length < 3 && !prev.brands.includes(brandName)) {
          prev.brands.push(brandName);
        }
      } else if (source === 'ai' && prev.count === 0) {
        prev.source = 'ai';
        if (category && !prev.category) prev.category = category;
      }
    } else {
      catalogMap.set(key, {
        salt: clean,
        count: source === 'stock' ? 1 : 0,
        brands: source === 'stock' && brandName ? [brandName] : [],
        source,
        category,
      });
    }
  };

  medicines.forEach((m) => {
    if (!isMissingOrPlaceholderSalt(m.name, m.salt)) {
      registerSalt(m.salt, m.name, 'stock');
    }
  });
  INDIAN_PHARMA_SALTS.forEach((s) => registerSalt(s, undefined, 'external'));
  extraExternalSalts.forEach((item) => {
    if (item?.salt) {
      registerSalt(item.salt, undefined, 'ai', item.category);
    }
  });

  const qRaw = query.trim().toLowerCase();
  const qNorm = normalizePharmaSpelling(qRaw);
  const nameHintRaw = medicineNameHint.trim().toLowerCase();
  const qAllTokens = qNorm
    .split(/[^a-z0-9.%]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const qDrugTokens = qAllTokens.filter((t) => !isStrengthOrFormToken(t) && t.length >= 3);
  const effectiveTokens = qDrugTokens.length > 0 ? qDrugTokens : qAllTokens;

  const nameTokens = normalizePharmaSpelling(nameHintRaw)
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !isStrengthOrFormToken(t));

  const scored: SaltSuggestionItem[] = [];

  catalogMap.forEach((entry) => {
    if (onlyExternal && entry.count > 0) return;

    const saltLower = entry.salt.toLowerCase();
    const saltNorm = normalizePharmaSpelling(saltLower);

    if (qRaw && saltLower === qRaw) return;

    let score = 0;

    if (!qRaw) {
      for (const nt of nameTokens) {
        const prefixLen = Math.min(5, nt.length);
        if (saltNorm.includes(nt.slice(0, prefixLen))) {
          score += 36;
        }
      }
      if (entry.source === 'ai') {
        score += 28;
      } else if (entry.count > 0) {
        score += 8 + Math.min(4, entry.count);
      } else {
        score += 6;
      }
    } else {
      if (saltNorm.startsWith(qNorm)) {
        score += 130;
      } else if (saltNorm.includes(qNorm)) {
        score += 90;
      }

      if (effectiveTokens.length > 0) {
        let matchedTokens = 0;
        let partialMatches = 0;
        for (const tok of effectiveTokens) {
          if (saltNorm.includes(tok)) {
            matchedTokens += 1;
          } else if (tok.length >= 4 && saltNorm.includes(tok.slice(0, 4))) {
            partialMatches += 1;
          }
        }
        if (matchedTokens === effectiveTokens.length) {
          score += 80 + matchedTokens * 12;
        } else if (matchedTokens > 0) {
          score += matchedTokens * 34 + partialMatches * 12;
        } else if (partialMatches > 0) {
          score += partialMatches * 16;
        }
      }

      if (score > 0 && entry.source === 'ai') {
        score += 18;
      } else if (score === 0 && entry.source === 'ai') {
        // AI already returned this specifically for the active query/brand hint
        score = 62;
      }

      if (score > 0 && entry.count > 0) {
        score += 3;
      }
    }

    if (score > 0) {
      scored.push({
        salt: entry.salt,
        catalogCount: entry.count,
        sampleBrands: entry.brands,
        source: entry.source,
        category: entry.category,
        score,
      });
    }
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // Prefer showing external options smoothly alongside in-stock ones
    if (a.source === 'ai' && b.source !== 'ai') return -1;
    if (b.source === 'ai' && a.source !== 'ai') return 1;
    return a.salt.localeCompare(b.salt);
  });

  if (onlyExternal) {
    return scored.slice(0, limit);
  }

  // Ensure both in-stock AND external (not in stock) suggestions appear in top `limit`
  const stockItems = scored.filter((s) => s.catalogCount > 0);
  const externalItems = scored.filter((s) => s.catalogCount === 0);
  if (stockItems.length === 0 || externalItems.length === 0) {
    return scored.slice(0, limit);
  }

  const maxStock = Math.min(stockItems.length, Math.max(2, Math.floor(limit * 0.4)));
  const maxExt = Math.min(externalItems.length, limit - maxStock);
  const selected = [...stockItems.slice(0, maxStock), ...externalItems.slice(0, maxExt)];
  if (selected.length < limit) {
    const used = new Set(selected.map((s) => s.salt));
    for (const item of scored) {
      if (selected.length >= limit) break;
      if (!used.has(item.salt)) {
        selected.push(item);
        used.add(item.salt);
      }
    }
  }
  selected.sort((a, b) => b.score - a.score || a.salt.localeCompare(b.salt));
  return selected.slice(0, limit);
}

export const SaltAutocompleteInput: React.FC<SaltAutocompleteInputProps> = ({
  value,
  onChange,
  medicines,
  medicineNameHint = '',
  placeholder = 'Type salt / formula...',
  inputClassName = 'w-full h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13px]',
  tabIndex,
  autoFocus = false,
  ariaLabel = 'Salt composition',
  compact = false,
  dropdownDirection = 'down',
  onEnterKey,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [onlyExternal, setOnlyExternal] = useState(false);
  const [aiResults, setAiResults] = useState<ExternalSaltSuggestion[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const uniqueCatalogSalts = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const m of medicines) {
      if (!isMissingOrPlaceholderSalt(m.name, m.salt)) {
        const clean = m.salt.trim();
        const k = clean.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          list.push(clean);
        }
      }
    }
    return list;
  }, [medicines]);

  const fetchExternalAiSalts = useCallback(
    async (forceRefresh = false) => {
      const qClean = value.trim();
      const hintClean = medicineNameHint.trim();
      if (qClean.length < 2 && hintClean.length < 2) return;

      const cacheKey = `${qClean.toLowerCase()}|${hintClean.toLowerCase()}`;
      if (!forceRefresh && aiSaltCache.has(cacheKey)) {
        setAiResults(aiSaltCache.get(cacheKey) ?? []);
        setAiError(null);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setAiLoading(true);
      setAiError(null);
      try {
        const res = await suggestExternalSaltsApi(
          {
            query: qClean,
            medicineName: hintClean,
            existingSalts: uniqueCatalogSalts.slice(0, 25),
          },
          controller.signal
        );
        if (!controller.signal.aborted) {
          aiSaltCache.set(cacheKey, res);
          setAiResults(res);
          setAiLoading(false);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setAiError((err as Error)?.message || 'Could not fetch live AI external salts');
          setAiLoading(false);
        }
      }
    },
    [value, medicineNameHint, uniqueCatalogSalts]
  );

  // Auto-fetch external AI salt suggestions when dropdown is open and user types 3+ chars
  useEffect(() => {
    if (!open) return;
    const qClean = value.trim();
    const hintClean = medicineNameHint.trim();
    if (qClean.length < 3 && hintClean.length < 3) {
      setAiResults([]);
      return;
    }

    const cacheKey = `${qClean.toLowerCase()}|${hintClean.toLowerCase()}`;
    if (aiSaltCache.has(cacheKey)) {
      setAiResults(aiSaltCache.get(cacheKey) ?? []);
      return;
    }

    const timer = window.setTimeout(() => {
      void fetchExternalAiSalts(false);
    }, 520);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, value, medicineNameHint, fetchExternalAiSalts]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const suggestions = useMemo(
    () =>
      buildSimilarSaltSuggestions(
        value,
        medicines,
        medicineNameHint,
        compact ? 9 : 14,
        aiResults,
        onlyExternal
      ),
    [value, medicines, medicineNameHint, compact, aiResults, onlyExternal]
  );

  useEffect(() => {
    setHighlightIdx(0);
  }, [value, onlyExternal]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const applySuggestion = (salt: string) => {
    onChange(salt);
    setOpen(false);
    inputRef.current?.focus();
  };

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      <input
        ref={inputRef}
        type="text"
        tabIndex={tabIndex}
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        value={value}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && open && suggestions.length > 0) {
            e.preventDefault();
            setHighlightIdx((prev) => Math.min(suggestions.length - 1, prev + 1));
            return;
          }
          if (e.key === 'ArrowUp' && open && suggestions.length > 0) {
            e.preventDefault();
            setHighlightIdx((prev) => Math.max(0, prev - 1));
            return;
          }
          if (e.key === 'Enter') {
            if (open && suggestions.length > 0 && value.trim().length > 0) {
              const picked = suggestions[highlightIdx];
              if (picked && picked.salt.toLowerCase() !== value.trim().toLowerCase()) {
                e.preventDefault();
                applySuggestion(picked.salt);
                return;
              }
            }
            if (onEnterKey) {
              e.preventDefault();
              onEnterKey();
            }
            return;
          }
          if (e.key === 'Escape' && open) {
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopPropagation();
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        className={inputClassName}
      />

      {open && (suggestions.length > 0 || aiLoading || value.trim().length >= 2) && (
        <div
          className={`absolute left-0 right-0 ${
            dropdownDirection === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'
          } rounded-xl bg-surface-container-lowest border border-outline-variant shadow-xl z-50 overflow-hidden flex flex-col ${
            compact ? 'min-w-[265px]' : ''
          }`}
        >
          <div className="px-2.5 py-1.5 bg-[#f7fafd] border-b border-outline-variant/40 flex flex-wrap items-center justify-between gap-1.5 text-[9.5px] font-mono">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-[#006b53] uppercase">
                Salts ({suggestions.length})
              </span>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setOnlyExternal(false);
                }}
                className={`px-1.5 py-0.5 rounded cursor-pointer font-bold ${
                  !onlyExternal
                    ? 'bg-[#0b3b60] text-white'
                    : 'bg-white border border-outline-variant/60 text-on-surface-variant hover:text-[#0b3b60]'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setOnlyExternal(true);
                }}
                className={`px-1.5 py-0.5 rounded cursor-pointer font-bold ${
                  onlyExternal
                    ? 'bg-[#0b3b60] text-white'
                    : 'bg-white border border-outline-variant/60 text-on-surface-variant hover:text-[#0b3b60]'
                }`}
              >
                External Only
              </button>
            </div>
            {(value.trim().length >= 2 || medicineNameHint.trim().length >= 2) && (
              <button
                type="button"
                disabled={aiLoading}
                onMouseDown={(e) => {
                  e.preventDefault();
                  void fetchExternalAiSalts(true);
                }}
                className="px-1.5 py-0.5 rounded bg-violet-50 hover:bg-violet-100 border border-violet-300 text-violet-800 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[12px]">auto_awesome</span>
                <span>{aiLoading ? 'Searching...' : 'AI External'}</span>
              </button>
            )}
          </div>

          <div className={`overflow-y-auto divide-y divide-outline-variant/30 ${compact ? 'max-h-48' : 'max-h-60'}`}>
            {suggestions.length === 0 && !aiLoading ? (
              <div className="px-3 py-2.5 text-[11px] text-on-surface-variant text-center">
                No match yet — tap <strong>AI External</strong> above to search any salt worldwide.
              </div>
            ) : (
              suggestions.map((item, idx) => {
                const active = idx === highlightIdx;
                return (
                  <button
                    key={item.salt}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(item.salt);
                    }}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      active ? 'bg-[#0b3b60]/10' : 'hover:bg-surface-container-low'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11.5px] font-semibold text-[#0b3b60] truncate">
                        {item.salt}
                      </div>
                      {item.sampleBrands.length > 0 ? (
                        <div className="text-[9.5px] text-on-surface-variant truncate">
                          In your stock: {item.sampleBrands.join(', ')}
                        </div>
                      ) : item.category ? (
                        <div className="text-[9.5px] text-violet-700 truncate">
                          {item.category} · Not in stock
                        </div>
                      ) : null}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold shrink-0 ${
                        item.catalogCount > 0
                          ? 'bg-emerald-100 text-[#006b53]'
                          : item.source === 'ai'
                          ? 'bg-violet-100 text-violet-800'
                          : 'bg-sky-100 text-[#0b3b60]'
                      }`}
                    >
                      {item.catalogCount > 0
                        ? `In Stock (${item.catalogCount})`
                        : item.source === 'ai'
                        ? 'External · AI'
                        : 'External'}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {aiError && (
            <div className="px-2.5 py-1 bg-amber-50 border-t border-amber-200 text-[9.5px] text-amber-800 font-mono truncate">
              AI External: {aiError}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
