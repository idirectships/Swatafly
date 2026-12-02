import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { useGameStore } from './hooks/useGameStore';
import { usePauseStore } from './hooks/usePauseStore';
import { useSettingsStore } from './hooks/useSettingsStore';

declare global {
  interface Window {
    __useGameStore?: typeof useGameStore;
    __usePauseStore?: typeof usePauseStore;
    __useSettingsStore?: typeof useSettingsStore;
  }
}

// E2E-only seam (same window-global pattern as window.__openSettings).
// Inert unless the page is loaded with ?e2e — never active for players.
if (new URLSearchParams(window.location.search).has('e2e')) {
  window.__useGameStore = useGameStore;
  window.__usePauseStore = usePauseStore;
  window.__useSettingsStore = useSettingsStore;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
