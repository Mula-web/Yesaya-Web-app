import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type DeviceOsType =
  | 'ios'
  | 'ipados'
  | 'android'
  | 'windows'
  | 'macos'
  | 'chromeos'
  | 'linux'
  | 'other';

export type DeviceBrowserType =
  | 'safari'
  | 'chrome'
  | 'edge'
  | 'firefox'
  | 'samsung'
  | 'other';

export interface DeviceOsInfo {
  os: DeviceOsType;
  browser: DeviceBrowserType;
  isMobile: boolean;
  label: string;
  browserLabel: string;
  installHint: string;
  steps: string[];
}

const INSTALL_DISMISSED_KEY = 'yesaya_install_dismissed_at';
const NOTIFICATIONS_PREF_KEY = 'yesaya_os_notifications_enabled';

let capturedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let capturedAppInstalled = false;
let earlyCaptureInitialized = false;
const promptListeners = new Set<() => void>();

export function initEarlyInstallPromptCapture(): void {
  if (typeof window === 'undefined' || earlyCaptureInitialized) return;
  earlyCaptureInitialized = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    capturedDeferredPrompt = e as BeforeInstallPromptEvent;
    promptListeners.forEach((cb) => cb());
  });

  window.addEventListener('appinstalled', () => {
    capturedDeferredPrompt = null;
    capturedAppInstalled = true;
    promptListeners.forEach((cb) => cb());
  });
}

function detectBrowser(ua: string): { browser: DeviceBrowserType; browserLabel: string } {
  if (/SamsungBrowser/i.test(ua)) {
    return { browser: 'samsung', browserLabel: 'Samsung Internet' };
  }
  if (/EdgA|EdgiOS|Edg\//i.test(ua)) {
    return { browser: 'edge', browserLabel: 'Microsoft Edge' };
  }
  if (/FxiOS|Firefox/i.test(ua)) {
    return { browser: 'firefox', browserLabel: 'Firefox' };
  }
  if (/CriOS|Chrome/i.test(ua)) {
    return { browser: 'chrome', browserLabel: 'Chrome' };
  }
  if (/Safari/i.test(ua)) {
    return { browser: 'safari', browserLabel: 'Safari' };
  }
  return { browser: 'other', browserLabel: 'Browser' };
}

export function getDeviceOsInfo(): DeviceOsInfo {
  if (typeof navigator === 'undefined') {
    return {
      os: 'other',
      browser: 'other',
      isMobile: false,
      label: 'your device',
      browserLabel: 'Browser',
      installHint: 'Open your browser menu and select "Install app" or "Add to Home Screen".',
      steps: [
        'Open your browser menu.',
        'Choose "Install app" or "Add to Home Screen".',
      ],
    };
  }

  const ua = navigator.userAgent || '';
  const platform =
    (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    '';
  const { browser, browserLabel } = detectBrowser(ua);

  const isIpad =
    /iPad/.test(ua) || (/Mac/.test(platform) && navigator.maxTouchPoints > 1);
  const isIphoneOrPod = /iPhone|iPod/.test(ua);

  if (isIpad || isIphoneOrPod) {
    const os: DeviceOsType = isIpad ? 'ipados' : 'ios';
    const label = isIpad ? 'iPad' : 'iPhone';
    const steps =
      browser === 'chrome'
        ? [
            'Tap the Share icon in the top-right address bar of Chrome.',
            'Scroll down and tap "Add to Home Screen", then tap Add.',
          ]
        : browser === 'edge'
          ? [
              'Tap the Share or Menu (≡) icon at the bottom of Edge.',
              'Tap "Add to Home Screen" and confirm to place the yesaya icon.',
            ]
          : [
              'Tap the Share button at the bottom of Safari.',
              'Scroll down and tap "Add to Home Screen", then tap Add.',
            ];
    return {
      os,
      browser,
      isMobile: true,
      label,
      browserLabel,
      installHint: steps.join(' '),
      steps,
    };
  }

  if (/Android/i.test(ua)) {
    const steps = [
      'Tap your browser menu (⋮) in the top-right corner.',
      'Tap "Install app" or "Add to Home screen" to place the yesaya icon.',
    ];
    return {
      os: 'android',
      browser,
      isMobile: true,
      label: 'Android',
      browserLabel,
      installHint: steps.join(' '),
      steps,
    };
  }

  if (/CrOS/i.test(ua)) {
    const steps = [
      'Click the Install icon on the right side of the address bar.',
      'Or open Chrome Menu (⋮) → Cast, save, and share → Install yesaya.',
    ];
    return {
      os: 'chromeos',
      browser,
      isMobile: false,
      label: 'Chromebook',
      browserLabel,
      installHint: steps.join(' '),
      steps,
    };
  }

  if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    const steps =
      browser === 'edge'
        ? [
            'Click the App Available (+) icon in the right side of the Edge address bar.',
            'Or open Menu (⋯) → Apps → "Install this site as an app" to pin yesaya to your PC.',
          ]
        : browser === 'firefox'
          ? [
              'For a standalone Windows desktop icon, open yesaya in Edge or Chrome.',
              'Then click the Install icon in the address bar to add yesaya to your Desktop & Start Menu.',
            ]
          : [
              'Click the Install icon on the right side of the Chrome address bar.',
              'Or open Menu (⋮) → Cast, save, and share → "Install yesaya" to add it to your PC.',
            ];
    return {
      os: 'windows',
      browser,
      isMobile: false,
      label: 'Windows PC',
      browserLabel,
      installHint: steps.join(' '),
      steps,
    };
  }

  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
    const steps =
      browser === 'safari'
        ? [
            'In Safari’s top menu bar, click File → "Add to Dock" (or click the Share icon → Add to Dock).',
            'Click Add to place the yesaya app icon right on your Mac Dock & Applications.',
          ]
        : browser === 'firefox'
          ? [
              'For a standalone Mac Dock icon, open yesaya in Safari or Chrome.',
              'In Safari choose File → Add to Dock, or in Chrome click Install in the address bar.',
            ]
          : [
              'Click the Install icon on the right side of the Chrome/Edge address bar.',
              'Or open Menu (⋮) → Cast, save, and share → "Install yesaya" for your Mac.',
            ];
    return {
      os: 'macos',
      browser,
      isMobile: false,
      label: 'Mac',
      browserLabel,
      installHint: steps.join(' '),
      steps,
    };
  }

  if (/Linux/i.test(platform) || /Linux/i.test(ua)) {
    const steps = [
      'Click the Install icon in the right side of your browser address bar.',
      'Or open Menu (⋮) → "Install yesaya" to place it in your desktop launcher.',
    ];
    return {
      os: 'linux',
      browser,
      isMobile: false,
      label: 'Linux PC',
      browserLabel,
      installHint: steps.join(' '),
      steps,
    };
  }

  return {
    os: 'other',
    browser,
    isMobile: false,
    label: 'your device',
    browserLabel,
    installHint: 'Open your browser menu and choose "Install app" or "Add to Home Screen".',
    steps: [
      'Open your browser menu.',
      'Select "Install app" or "Add to Home Screen".',
    ],
  };
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  return online;
}

export function usePWAInstall(delayMs = 1200) {
  initEarlyInstallPromptCapture();

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => capturedDeferredPrompt,
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      capturedAppInstalled ||
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true
    );
  });
  const [deviceOs, setDeviceOs] = useState<DeviceOsInfo>(() => getDeviceOsInfo());
  const [eligibleAfterDwell, setEligibleAfterDwell] = useState<boolean>(false);
  const [dismissedRecently, setDismissedRecently] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const raw = localStorage.getItem(INSTALL_DISMISSED_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < 3 * 24 * 60 * 60 * 1000;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    setDeviceOs(getDeviceOsInfo());

    const syncFromGlobal = () => {
      setDeferredPrompt(capturedDeferredPrompt);
      if (capturedAppInstalled) {
        setIsInstalled(true);
      }
    };
    promptListeners.add(syncFromGlobal);

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const onDisplayModeChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) setIsInstalled(true);
    };
    mediaQuery.addEventListener?.('change', onDisplayModeChange);

    const timer = window.setTimeout(() => {
      setEligibleAfterDwell(true);
    }, delayMs);

    return () => {
      promptListeners.delete(syncFromGlobal);
      mediaQuery.removeEventListener?.('change', onDisplayModeChange);
      window.clearTimeout(timer);
    };
  }, [delayMs]);

  const isIosDevice = deviceOs.os === 'ios' || deviceOs.os === 'ipados';
  const isIosSafari = isIosDevice && deviceOs.browser === 'safari';

  const promptInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'ios' | 'unavailable'
  > => {
    const activePrompt = deferredPrompt || capturedDeferredPrompt;
    if (activePrompt) {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      capturedDeferredPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        capturedAppInstalled = true;
        setIsInstalled(true);
      }
      return outcome;
    }
    if (isIosDevice) {
      return 'ios';
    }
    return 'unavailable';
  }, [deferredPrompt, isIosDevice]);

  const dismissPrompt = useCallback(() => {
    setDismissedRecently(true);
    if (typeof window !== 'undefined') {
      localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
    }
  }, []);

  const canInstallNatively = Boolean(deferredPrompt || capturedDeferredPrompt);
  const canPromptInstall = canInstallNatively || isIosDevice;
  const shouldShowDelayedBanner = !isInstalled && !dismissedRecently && eligibleAfterDwell;

  return {
    isInstalled,
    isIosSafari,
    isIosDevice,
    deviceOs,
    canInstallNatively,
    canPromptInstall,
    shouldShowDelayedBanner,
    promptInstall,
    dismissPrompt,
  };
}

export function loadNotificationsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  const saved = localStorage.getItem(NOTIFICATIONS_PREF_KEY);
  return saved === null ? true : saved === 'true';
}

export function saveNotificationsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(NOTIFICATIONS_PREF_KEY, String(enabled));
}

export async function requestAppNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export async function sendOSNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (!loadNotificationsEnabled()) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(params.title, {
          body: params.body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: params.tag || 'yesaya-alert',
          data: { url: params.url || '/' },
        });
        return;
      }
    }
    new Notification(params.title, {
      body: params.body,
      icon: '/pwa-192x192.png',
      tag: params.tag || 'yesaya-alert',
    });
  } catch {
    // Non-fatal notification failure
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeDeviceToWebPush(user: {
  userId: string;
  username: string;
  interests: string[];
  locationName?: string;
}): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }
  if (!loadNotificationsEnabled() || Notification.permission !== 'granted') {
    return false;
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg) return false;

    const keyResp = await fetch('/api/push/vapid-public-key');
    if (!keyResp.ok) return false;
    const { publicKey } = (await keyResp.json()) as { publicKey?: string };
    if (!publicKey) return false;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const keyBytes = urlBase64ToUint8Array(publicKey);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes.buffer as ArrayBuffer,
      });
    }

    const resp = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        userId: user.userId,
        username: user.username,
        interests: user.interests || [],
        locationName: user.locationName || '',
      }),
    });

    const periodicReg = reg as ServiceWorkerRegistration & {
      periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
    };
    if (periodicReg.periodicSync) {
      void periodicReg.periodicSync
        .register('yesaya-suggestions-sync', { minInterval: 12 * 60 * 60 * 1000 })
        .catch(() => {});
    }

    return resp.ok;
  } catch {
    return false;
  }
}

export async function unsubscribeDeviceFromWebPush(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {});
  } catch {
    // Non-fatal
  }
}

export async function syncPushCatalogToServer(params: {
  listings: Array<{
    id: string;
    title: string;
    kind: 'activity' | 'opportunity';
    category: string;
    creatorId: string;
    creatorUsername: string;
    areaName: string;
    tags: string[];
    lookingFor?: string;
  }>;
  people: Array<{
    userId: string;
    username: string;
    interests: string[];
    locationName?: string;
  }>;
}): Promise<void> {
  if (typeof window === 'undefined' || navigator.onLine === false) return;
  try {
    await fetch('/api/push/sync-catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  } catch {
    // Non-fatal
  }
}

export async function notifyServerEventCreated(listing: {
  id: string;
  title: string;
  kind: 'activity' | 'opportunity';
  category: string;
  creatorId: string;
  creatorUsername: string;
  areaName: string;
  tags: string[];
  lookingFor?: string;
}): Promise<void> {
  if (typeof window === 'undefined' || navigator.onLine === false) return;
  try {
    await fetch('/api/push/notify-event-created', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ listing }),
    });
  } catch {
    // Non-fatal
  }
}

export async function notifyServerProfileInterests(user: {
  userId: string;
  username: string;
  interests: string[];
  locationName?: string;
}): Promise<void> {
  if (typeof window === 'undefined' || navigator.onLine === false) return;
  try {
    await fetch('/api/push/notify-profile-interests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user }),
    });
  } catch {
    // Non-fatal
  }
}

export async function sendTestWebPush(): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return false;
    const resp = await fetch('/api/push/send-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
