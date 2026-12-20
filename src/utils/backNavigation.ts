import { useEffect, useRef } from 'react';

interface BackInterceptorEntry {
  token: number;
  popped: boolean;
  onBack: () => void;
}

const interceptorStack: BackInterceptorEntry[] = [];
let nextGuardToken = 1;
let ignorePopCount = 0;
let pendingGuardPops = 0;
let cleanupScheduled = false;

function hasGuardOnCurrentHistoryState(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.history.state && typeof window.history.state.margBackGuard === 'number'
  );
}

function flushPendingGuardPops(): void {
  cleanupScheduled = false;
  const count = pendingGuardPops;
  pendingGuardPops = 0;
  if (count <= 0 || typeof window === 'undefined') return;
  if (!hasGuardOnCurrentHistoryState()) return;

  try {
    ignorePopCount += 1;
    window.history.go(-count);
  } catch {
    ignorePopCount = Math.max(0, ignorePopCount - 1);
  }
}

function scheduleGuardCleanup(count: number): void {
  if (count <= 0) return;
  pendingGuardPops += count;
  if (cleanupScheduled) return;
  cleanupScheduled = true;
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(flushPendingGuardPops);
  } else {
    Promise.resolve().then(flushPendingGuardPops);
  }
}

/**
 * Registers a LIFO back-navigation handler (modal, sheet, nested step).
 * Pushes a lightweight history guard so the Android/browser system Back
 * button steps back inside the current view instead of jumping to Home.
 */
export function pushBackInterceptor(onBack: () => void): () => void {
  const token = nextGuardToken++;
  const entry: BackInterceptorEntry = { token, popped: false, onBack };
  interceptorStack.push(entry);

  if (typeof window !== 'undefined') {
    try {
      const baseState =
        window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : { margNavIndex: 0 };
      window.history.pushState({ ...baseState, margBackGuard: token }, '');
    } catch {
      // ignore in restricted environments
    }
  }

  return () => {
    const idx = interceptorStack.indexOf(entry);
    if (idx !== -1) {
      interceptorStack.splice(idx, 1);
    }
    if (!entry.popped) {
      entry.popped = true;
      scheduleGuardCleanup(1);
    }
  };
}

/**
 * Called at the very start of App's `popstate` listener.
 * Returns `true` if the pop event was consumed by an overlay/sub-step
 * guard (or by programmatic history cleanup) and should NOT change the page.
 */
export function consumeBackPopEvent(e: PopStateEvent): boolean {
  if (ignorePopCount > 0) {
    ignorePopCount -= 1;
    return true;
  }

  if (interceptorStack.length === 0) {
    return false;
  }

  const destGuard =
    e.state && typeof e.state.margBackGuard === 'number'
      ? (e.state.margBackGuard as number)
      : null;

  const top = interceptorStack[interceptorStack.length - 1];
  if (destGuard !== top.token) {
    interceptorStack.pop();
    top.popped = true;
    top.onBack();
    return true;
  }

  return false;
}

/**
 * Triggers the topmost registered back interceptor cleanly (used by in-app Back button).
 * Returns `true` if an overlay/sub-step handled the Back press.
 */
export function triggerTopBackInterceptor(): boolean {
  if (interceptorStack.length === 0) return false;
  const top = interceptorStack[interceptorStack.length - 1];
  if (hasGuardOnCurrentHistoryState() && typeof window !== 'undefined') {
    // Let popstate fire normally so browser history and React state stay perfectly aligned
    window.history.back();
    return true;
  }
  interceptorStack.pop();
  top.popped = true;
  top.onBack();
  return true;
}

export function clearAllBackInterceptorsForPageNav(): void {
  interceptorStack.length = 0;
  pendingGuardPops = 0;
}

/**
 * Hook that keeps a modal, drawer, or nested step synced with the
 * device/browser Back button while `active` is true.
 */
export function useBackInterceptor(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return undefined;
    return pushBackInterceptor(() => {
      onBackRef.current();
    });
  }, [active]);
}
