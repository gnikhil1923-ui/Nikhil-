const DEVICE_ID_STORAGE_KEY = 'marg_pharma_device_id_v1';

export type DevicePlatform = 'mobile' | 'tablet' | 'desktop' | 'pwa';

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_\-]{6,64}$/.test(existing)) {
      return existing;
    }
    const rand = Math.random().toString(36).slice(2, 10);
    const created = `dev-${Date.now().toString(36)}-${rand}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `dev-${Date.now().toString(36)}`;
  }
}

export function detectDeviceProfile(): {
  id: string;
  deviceName: string;
  platform: DevicePlatform;
  browser: string;
} {
  const id = getOrCreateDeviceId();
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      id,
      deviceName: 'Store Terminal',
      platform: 'desktop',
      browser: 'Web Browser',
    };
  }

  const ua = navigator.userAgent || '';
  const lower = ua.toLowerCase();
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;

  let browser = 'Browser';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/samsungbrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/crios|chrome/i.test(ua) && !/edg/i.test(ua)) browser = 'Chrome';
  else if (/fxios|firefox/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = 'Safari';

  let osLabel = 'Desktop PC';
  let platform: DevicePlatform = 'desktop';

  if (/iphone|ipod/.test(lower)) {
    osLabel = 'iPhone';
    platform = 'mobile';
  } else if (/ipad/.test(lower) || (/macintosh/.test(lower) && navigator.maxTouchPoints > 1)) {
    osLabel = 'iPad';
    platform = 'tablet';
  } else if (/android/.test(lower)) {
    const isMobile = /mobile/.test(lower) || window.innerWidth < 768;
    osLabel = isMobile ? 'Android Phone' : 'Android Tablet';
    platform = isMobile ? 'mobile' : 'tablet';
  } else if (/windows/.test(lower)) {
    osLabel = 'Windows PC';
  } else if (/mac os x|macintosh/.test(lower)) {
    osLabel = 'Mac';
  } else if (/linux/.test(lower)) {
    osLabel = 'Linux PC';
  }

  if (isStandalone) {
    platform = 'pwa';
  }

  const deviceName = isStandalone
    ? `${osLabel} (App)`
    : `${osLabel} • ${browser}`;

  return {
    id,
    deviceName: deviceName.slice(0, 80),
    platform,
    browser: browser.slice(0, 60),
  };
}

export function formatDeviceLastSeen(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 90) return 'Active now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}
