/**
 * PerfStatsToggle — wiring for turning the M4 perf overlay on/off.
 *
 * The overlay's visibility is the `showPerfStats` flag in useSettingsStore.
 * This module exposes the three ways to flip it, all converging on that one
 * persisted flag:
 *
 *   1. URL parameter `?perf` (or `?perf=1` / `?perf=true`; `?perf=0` => off).
 *      Applied once at startup so a tester can deep-link the instrumented build.
 *   2. The `P` key (keyboard) — handy on desktop / a tethered headset.
 *   3. The Settings panels (2D + in-VR) — the in-headset path with no keyboard.
 *
 * `usePerfStatsToggle` is a tiny React hook (no render output) that installs the
 * URL-apply + keydown listener. Mount it once, OUTSIDE the Canvas, near the app
 * root. The pure URL logic lives in perfStats.ts (`perfFlagFromSearch`) so it is
 * unit-testable without a DOM.
 */

import { useEffect } from 'react';
import { useSettingsStore } from '../../hooks/useSettingsStore';
import { perfFlagFromSearch } from './perfStats';

/** Key that toggles the overlay (case-insensitive). */
const TOGGLE_KEY = 'p';

export function usePerfStatsToggle(): void {
  useEffect(() => {
    // 1. Apply the URL param once at startup (overrides the persisted value
    //    only when explicitly present).
    if (typeof window !== 'undefined') {
      const fromUrl = perfFlagFromSearch(window.location.search);
      if (fromUrl !== undefined) {
        useSettingsStore.getState().setShowPerfStats(fromUrl);
      }
    }

    // 2. `P` key toggles. Ignore when typing in a field.
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== TOGGLE_KEY) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || t?.isContentEditable) return;
      const s = useSettingsStore.getState();
      s.setShowPerfStats(!s.showPerfStats);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
