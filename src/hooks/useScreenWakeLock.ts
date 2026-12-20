import { useEffect } from 'react';

/**
 * Requests a Screen Wake Lock while `active` is true so the phone screen
 * does not sleep mid-mapping, mid-audit, or during an active scan.
 * Safely re-acquires when the user returns to the tab and silently ignores
 * unsupported browsers or battery-saver rejections.
 */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof navigator === 'undefined') {
      return;
    }

    const wakeLockApi = navigator.wakeLock;
    if (!wakeLockApi || typeof wakeLockApi.request !== 'function') {
      return;
    }

    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (sentinel && !sentinel.released) return;
      try {
        const lock = await wakeLockApi.request('screen');
        if (cancelled) {
          void lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
        lock.addEventListener?.('release', () => {
          if (sentinel === lock) sentinel = null;
        });
      } catch {
        // Silently ignore if blocked by battery saver / browser policy
      }
    };

    void acquire();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquire();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => {});
      }
      sentinel = null;
    };
  }, [active]);
}
