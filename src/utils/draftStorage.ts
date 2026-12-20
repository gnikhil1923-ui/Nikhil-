import { useEffect, useRef } from 'react';

export const DRAFT_KEYS = {
  LAST_NAV: 'marg_last_nav_v1',
  BILL_MAPPING_DRAFT: 'marg_bill_mapping_draft_v1',
  BILL_MAPPING_OPEN: 'marg_bill_mapping_open_v1',
  PURCHASE_ENTRY_DRAFT: 'marg_purchase_entry_sheet_draft_v1',
  RX_SCANNER_OPEN: 'marg_rx_scanner_open_v1',
  RX_SCANNER_DRAFT: 'marg_rx_scanner_draft_v1',
  POS_DRAFT: 'marg_pos_draft_v1',
  stockAuditDraft: (storeId?: string | null) =>
    `marg_stock_audit_draft_v1_${(storeId || 'local').trim() || 'local'}`,
} as const;

export function saveDraft<T>(key: string, data: T): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function clearDraft(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export function setFlag(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // ignore storage errors
  }
}

export function hasFlag(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function clearFlag(key: string): void {
  clearDraft(key);
}

/**
 * Calls `flushFn` synchronously whenever the browser hides the tab,
 * locks the phone screen, switches apps, or is about to unload/reload.
 * Uses a ref so the latest closure state is always flushed without re-subscribing.
 */
export function usePageHideFlush(flushFn: () => void, enabled = true): void {
  const flushRef = useRef(flushFn);
  flushRef.current = flushFn;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushRef.current();
      }
    };
    const handlePageHide = () => {
      flushRef.current();
    };
    const handleBeforeUnload = () => {
      flushRef.current();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [enabled]);
}
