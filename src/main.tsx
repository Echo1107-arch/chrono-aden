import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {DesktopWidget} from './components/DesktopWidget.tsx';
import {OverlayToast} from './components/OverlayToast.tsx';
import './index.css';

const params =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const isWidget = params?.get('widget') === '1';
const isOverlay = params?.get('overlay') === '1';

if (typeof window !== 'undefined' && !isWidget && !isOverlay) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(
  isOverlay ? <OverlayToast /> : isWidget ? <DesktopWidget /> : <App />,
);
