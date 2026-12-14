import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { applyThemeToDocument, getStoredThemeId } from './utils/themes';

applyThemeToDocument(getStoredThemeId());

try {
  const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
  if (desc && ((desc.get && !desc.set) || desc.writable === false) && desc.configurable) {
    const originalFetch = window.fetch;
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      writable: true,
      enumerable: true,
      value: typeof originalFetch === 'function' ? originalFetch.bind(window) : originalFetch,
    });
  }
} catch {
  // Ignore if window.fetch cannot be redefined
}

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
