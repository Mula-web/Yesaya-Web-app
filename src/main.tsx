import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { initEarlyInstallPromptCapture } from './lib/pwa';

initEarlyInstallPromptCapture();

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    registerSW({ immediate: true });
  } else {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw-notifications.js', { scope: '/' })
        .catch(() => {
          // Ignore non-fatal SW registration issues in restricted environments
        });
    });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
