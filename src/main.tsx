import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {DesktopAuthBridge} from './components/DesktopAuthBridge.tsx';
import {DesktopWidget} from './components/DesktopWidget.tsx';
import {OverlayToast} from './components/OverlayToast.tsx';
import {isNativeMobileApp} from './lib/pushNotifications.ts';
import './index.css';

const params =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const isWidget = params?.get('widget') === '1';
const isOverlay = params?.get('overlay') === '1';
const isDesktopAuth = params?.get('desktopAuth') === '1';

if (
  typeof window !== 'undefined' &&
  !isNativeMobileApp() &&
  !isWidget &&
  !isOverlay &&
  !isDesktopAuth
) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(
  isDesktopAuth ? (
    <DesktopAuthBridge />
  ) : isOverlay ? (
    <OverlayToast />
  ) : isWidget ? (
    <DesktopWidget />
  ) : (
    <App />
  ),
);
