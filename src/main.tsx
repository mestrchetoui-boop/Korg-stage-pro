import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerPwaAutoUpdate } from './services/pwaUpdater.ts';
import { ErrorBoundary } from './components/ErrorBoundary';

try {
  registerPwaAutoUpdate();
} catch {
  // Non-fatal in restricted offline WebViews
}

const rootEl =
  document.getElementById('root') ||
  (() => {
    const el = document.createElement('div');
    el.id = 'root';
    document.body?.appendChild(el);
    return el;
  })();

createRoot(rootEl).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
