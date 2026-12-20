import React, { useCallback, useEffect, useRef, useState } from 'react';

export type TableDensity = 'compact' | 'normal' | 'large';

export interface TableColumnSpec {
  key: string;
  label: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
}

interface StoredTablePrefs {
  widths?: Record<string, number>;
  density?: TableDensity;
}

function clampWidth(val: number, spec: TableColumnSpec): number {
  return Math.round(Math.max(spec.minWidth, Math.min(spec.maxWidth, val)));
}

function buildDefaultWidths(specs: readonly TableColumnSpec[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of specs) {
    out[s.key] = s.defaultWidth;
  }
  return out;
}

export function scaleWidthsToFit(
  baseWidths: Record<string, number>,
  specs: readonly TableColumnSpec[],
  availableWidth: number
): Record<string, number> {
  const target = Math.max(320, Math.floor(availableWidth));
  const currentTotal = specs.reduce((sum, s) => sum + (baseWidths[s.key] ?? s.defaultWidth), 0);
  if (currentTotal <= 0) return { ...baseWidths };

  const minTotal = specs.reduce((sum, s) => sum + s.minWidth, 0);
  if (target <= minTotal) {
    const out: Record<string, number> = {};
    for (const s of specs) out[s.key] = s.minWidth;
    return out;
  }

  const ratio = target / currentTotal;
  const next: Record<string, number> = {};
  let sum = 0;

  for (const s of specs) {
    const raw = (baseWidths[s.key] ?? s.defaultWidth) * ratio;
    const clamped = clampWidth(raw, s);
    next[s.key] = clamped;
    sum += clamped;
  }

  // Distribute remaining +/- pixels across flexible columns (preferring product first)
  let diff = target - sum;
  const order = [...specs].sort((a, b) => (b.maxWidth - b.minWidth) - (a.maxWidth - a.minWidth));
  let guard = 0;
  while (diff !== 0 && guard < 400) {
    let changed = false;
    for (const s of order) {
      if (diff === 0) break;
      const cur = next[s.key];
      if (diff > 0 && cur < s.maxWidth) {
        next[s.key] = cur + 1;
        diff -= 1;
        changed = true;
      } else if (diff < 0 && cur > s.minWidth) {
        next[s.key] = cur - 1;
        diff += 1;
        changed = true;
      }
    }
    if (!changed) break;
    guard += 1;
  }

  return next;
}

export function useAdjustableTableColumns(
  storageKey: string,
  specs: readonly TableColumnSpec[],
  containerRef: React.RefObject<HTMLDivElement | null>,
  active = true
) {
  const specsRef = useRef(specs);
  specsRef.current = specs;

  const [hasCustomWidths, setHasCustomWidths] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as StoredTablePrefs;
      return Boolean(parsed.widths && Object.keys(parsed.widths).length > 0);
    } catch {
      return false;
    }
  });

  const [colWidths, setColWidths] = useState<Record<string, number>>(() => {
    const defaults = buildDefaultWidths(specs);
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as StoredTablePrefs;
      if (!parsed.widths) return defaults;
      const merged: Record<string, number> = {};
      for (const s of specs) {
        const saved = parsed.widths[s.key];
        merged[s.key] = typeof saved === 'number' && Number.isFinite(saved) ? clampWidth(saved, s) : s.defaultWidth;
      }
      return merged;
    } catch {
      return defaults;
    }
  });

  const [density, setDensity] = useState<TableDensity>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return 'normal';
      const parsed = JSON.parse(raw) as StoredTablePrefs;
      if (parsed.density === 'compact' || parsed.density === 'normal' || parsed.density === 'large') {
        return parsed.density;
      }
    } catch {
      // ignore
    }
    return 'normal';
  });

  const persist = useCallback(
    (nextWidths: Record<string, number>, nextDensity: TableDensity, saveWidths: boolean) => {
      try {
        const payload: StoredTablePrefs = {
          density: nextDensity,
          ...(saveWidths ? { widths: nextWidths } : {}),
        };
        localStorage.setItem(storageKey, JSON.stringify(payload));
      } catch {
        // ignore storage errors
      }
    },
    [storageKey]
  );

  // Auto-fit once when active and user hasn't manually customized widths yet
  useEffect(() => {
    if (!active || hasCustomWidths) return;
    const el = containerRef.current;
    if (!el) return;

    const fitIfOverflowing = () => {
      const avail = el.clientWidth;
      if (avail <= 200) return;
      const defaults = buildDefaultWidths(specsRef.current);
      const totalDefault = Object.values(defaults).reduce((a, b) => a + b, 0);
      if (totalDefault > avail - 2 || avail > totalDefault + 80) {
        setColWidths(scaleWidthsToFit(defaults, specsRef.current, avail - 4));
      }
    };

    const raf = window.requestAnimationFrame(fitIfOverflowing);
    const ro = new ResizeObserver(() => {
      fitIfOverflowing();
    });
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [active, hasCustomWidths, containerRef]);

  const updateDensity = useCallback(
    (next: TableDensity) => {
      setDensity(next);
      persist(colWidths, next, hasCustomWidths);
    },
    [colWidths, hasCustomWidths, persist]
  );

  const setSingleColWidth = useCallback(
    (key: string, nextPx: number) => {
      const spec = specsRef.current.find((s) => s.key === key);
      if (!spec) return;
      setHasCustomWidths(true);
      setColWidths((prev) => {
        const next = { ...prev, [key]: clampWidth(nextPx, spec) };
        persist(next, density, true);
        return next;
      });
    },
    [density, persist]
  );

  const fitToScreen = useCallback(() => {
    const el = containerRef.current;
    const avail = el?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth - 48 : 1200);
    const defaults = buildDefaultWidths(specsRef.current);
    const fitted = scaleWidthsToFit(defaults, specsRef.current, Math.max(320, avail - 4));
    setHasCustomWidths(true);
    setColWidths(fitted);
    persist(fitted, density, true);
  }, [containerRef, density, persist]);

  const resetWidths = useCallback(() => {
    const el = containerRef.current;
    const defaults = buildDefaultWidths(specsRef.current);
    const avail = el?.clientWidth ?? 0;
    const next =
      avail > 320
        ? scaleWidthsToFit(defaults, specsRef.current, avail - 4)
        : defaults;
    setHasCustomWidths(false);
    setColWidths(next);
    setDensity('normal');
    persist(next, 'normal', false);
  }, [containerRef, persist]);

  const startResize = useCallback(
    (key: string, e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const spec = specsRef.current.find((s) => s.key === key);
      if (!spec) return;

      const startX = e.clientX;
      const startW = colWidths[key] ?? spec.defaultWidth;
      let latestWidths = { ...colWidths };

      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        const clamped = clampWidth(startW + delta, spec);
        latestWidths = { ...latestWidths, [key]: clamped };
        setHasCustomWidths(true);
        setColWidths(latestWidths);
      };

      const onUp = () => {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        persist(latestWidths, density, true);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [colWidths, density, persist]
  );

  const totalTableWidth = specs.reduce((sum, s) => sum + (colWidths[s.key] ?? s.defaultWidth), 0);

  return {
    colWidths,
    density,
    totalTableWidth,
    hasCustomWidths,
    updateDensity,
    setSingleColWidth,
    fitToScreen,
    resetWidths,
    startResize,
  };
}
