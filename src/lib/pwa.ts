import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const INSTALL_DISMISSED_KEY = 'yesaya_install_dismissed_at';
const NOTIFICATIONS_PREF_KEY = 'yesaya_os_notifications_enabled';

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

export function usePWAInstall(delayMs = 24_000) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true
    );
  });
  const [isIosSafari, setIsIosSafari] = useState<boolean>(false);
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

    const ua = window.navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) && !('MSStream' in window);
    const safari = /^((?!chrome|android).)*safari/i.test(ua);
    setIsIosSafari(ios && safari);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    const timer = window.setTimeout(() => {
      setEligibleAfterDwell(true);
    }, delayMs);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.clearTimeout(timer);
    };
  }, [delayMs]);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'> => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setIsInstalled(true);
      }
      return outcome;
    }
    if (isIosSafari) {
      return 'ios';
    }
    return 'unavailable';
  }, [deferredPrompt, isIosSafari]);

  const dismissPrompt = useCallback(() => {
    setDismissedRecently(true);
    if (typeof window !== 'undefined') {
      localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
    }
  }, []);

  const canPromptInstall = Boolean(deferredPrompt) || isIosSafari;
  const shouldShowDelayedBanner =
    !isInstalled && !dismissedRecently && eligibleAfterDwell && canPromptInstall;

  return {
    isInstalled,
    isIosSafari,
    canInstallNatively: Boolean(deferredPrompt),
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
