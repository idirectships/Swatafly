/**
 * usePauseStore — the M3 pause seam.
 *
 * WHAT THIS IS
 * ------------
 * A tiny dedicated store holding a single `isPaused` flag with `pause()` /
 * `resume()` / `togglePause()`. It is intentionally SEPARATE from useGameStore
 * so it cannot perturb scoring, wave, or spawn rules — the 27 game-store tests
 * stay green and balance is untouched. Pausing only GATES the loop; it never
 * mutates game state.
 *
 * WHY A SEPARATE STORE
 * --------------------
 * Pause is orthogonal to game rules. Headset-removal (XRSession `visibilitychange`
 * / blur) and tab `visibilitychange` must be able to freeze the simulation
 * instantly without risking a reset or a scoring side effect. Keeping it isolated
 * means the loop reads ONE boolean to decide whether to advance.
 *
 * The actual event wiring (XRSession visibility/blur listeners, document
 * visibilitychange, and the loop's `if (isPaused) return` gate) is a DOWNSTREAM
 * M3 task. This store is the shared seam those tasks read/write.
 *
 * VRC RELEVANCE
 * -------------
 * - VRC.Quest.Functional.2: app must pause / not run hidden when the headset is
 *   removed or the session loses visibility.
 *
 * PERFORMANCE CONTRACT (Quest @ 72 FPS)
 * -------------------------------------
 * - No per-frame work. The loop reads `usePauseStore.getState().isPaused` once
 *   per frame (a plain property read) and early-returns when true.
 */

import { create } from 'zustand';

export interface PauseState {
  /** True while the simulation loop should be frozen. */
  isPaused: boolean;
  /** Why we paused — lets the UI show the right message. */
  pauseReason: 'manual' | 'visibility' | 'blur' | null;

  /** Freeze the loop. Idempotent. `reason` defaults to manual (menu) pause. */
  pause: (reason?: 'manual' | 'visibility' | 'blur') => void;
  /** Unfreeze the loop. Idempotent. */
  resume: () => void;
  /** Flip between paused/running (manual reason when pausing). */
  togglePause: () => void;
}

export const usePauseStore = create<PauseState>((set, get) => ({
  isPaused: false,
  pauseReason: null,

  pause: (reason = 'manual') => {
    if (get().isPaused) return;
    set({ isPaused: true, pauseReason: reason });
  },

  resume: () => {
    if (!get().isPaused) return;
    set({ isPaused: false, pauseReason: null });
  },

  togglePause: () => {
    if (get().isPaused) {
      set({ isPaused: false, pauseReason: null });
    } else {
      set({ isPaused: true, pauseReason: 'manual' });
    }
  },
}));
