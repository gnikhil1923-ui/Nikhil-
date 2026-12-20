export type ActivityCategory = 'sales' | 'stock' | 'purchase' | 'returns' | 'settings';

export interface ActivityLogEntry {
  id: string;
  ts: number;
  dateLabel: string;
  timeLabel: string;
  category: ActivityCategory;
  title: string;
  detail: string;
  actor: string;
  amount?: number;
}

const MAX_LOG_ENTRIES = 250;

function storageKey(storeId?: string | null): string {
  const suffix = storeId && storeId.trim() ? storeId.trim() : 'local';
  return `marg_activity_log_v1_${suffix}`;
}

export function loadActivityLog(storeId?: string | null): ActivityLogEntry[] {
  try {
    const raw = window.localStorage.getItem(storageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendActivityLog(
  entry: Omit<ActivityLogEntry, 'id' | 'ts' | 'dateLabel' | 'timeLabel'>,
  storeId?: string | null
): ActivityLogEntry[] {
  const now = new Date();
  const nextItem: ActivityLogEntry = {
    ...entry,
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: now.getTime(),
    dateLabel: now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    timeLabel: now.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }),
  };
  const existing = loadActivityLog(storeId);
  const updated = [nextItem, ...existing].slice(0, MAX_LOG_ENTRIES);
  try {
    window.localStorage.setItem(storageKey(storeId), JSON.stringify(updated));
  } catch {
    // Ignore storage quota issues safely
  }
  return updated;
}

export function clearActivityLog(storeId?: string | null): void {
  try {
    window.localStorage.removeItem(storageKey(storeId));
  } catch {
    // Ignore
  }
}

export interface StockAuditSnapshot {
  id: string;
  dateLabel: string;
  rackFilter: string;
  countedCount: number;
  matchedCount: number;
  shortCount: number;
  extraCount: number;
  netVarianceValue: number;
  actor: string;
}

function auditKey(storeId?: string | null): string {
  const suffix = storeId && storeId.trim() ? storeId.trim() : 'local';
  return `marg_stock_audits_v1_${suffix}`;
}

export function loadStockAudits(storeId?: string | null): StockAuditSnapshot[] {
  try {
    const raw = window.localStorage.getItem(auditKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStockAuditSnapshot(
  snap: Omit<StockAuditSnapshot, 'id' | 'dateLabel'>,
  storeId?: string | null
): StockAuditSnapshot[] {
  const now = new Date();
  const next: StockAuditSnapshot = {
    ...snap,
    id: `aud-${Date.now()}`,
    dateLabel: `${now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })} · ${now.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })}`,
  };
  const updated = [next, ...loadStockAudits(storeId)].slice(0, 60);
  try {
    window.localStorage.setItem(auditKey(storeId), JSON.stringify(updated));
  } catch {
    // Ignore
  }
  return updated;
}

export function loadSettledDebitNoteIds(storeId?: string | null): string[] {
  try {
    const suffix = storeId && storeId.trim() ? storeId.trim() : 'local';
    const raw = window.localStorage.getItem(`marg_dn_settled_v1_${suffix}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function toggleSettledDebitNoteId(
  debitNoteId: string,
  storeId?: string | null
): string[] {
  const suffix = storeId && storeId.trim() ? storeId.trim() : 'local';
  const cur = new Set(loadSettledDebitNoteIds(storeId));
  if (cur.has(debitNoteId)) cur.delete(debitNoteId);
  else cur.add(debitNoteId);
  const arr = Array.from(cur);
  try {
    window.localStorage.setItem(`marg_dn_settled_v1_${suffix}`, JSON.stringify(arr));
  } catch {
    // Ignore
  }
  return arr;
}
