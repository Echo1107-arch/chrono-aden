import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {DesktopWidget} from './components/DesktopWidget.tsx';
import './index.css';

const isWidget =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('widget') === '1';

if (typeof window !== 'undefined' && !isWidget) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(
  isWidget ? <DesktopWidget /> : <App />,
);
