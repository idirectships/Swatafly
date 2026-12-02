/**
 * useVRCLifecycle — Meta VRC pause + focus-awareness hook.
 *
 * WHAT THIS IS
 * ------------
 * A single hook (+ tiny companion store) that satisfies two required Meta VRC
 * behaviors:
 *
 *  VRC.Quest.Functional.2 — Pause when headset is removed / session loses
 *  visibility. Covers XRSession visibilityState transitions ("hidden",
 *  "visible-blurred"), window blur/focus, and document visibilitychange (tab
 *  hidden). Calls usePauseStore.pause() / resume() which gates the game loop
 *  without touching score, health, wave, or spawn state.
 *
 *  VRC.Quest.Input.4 — Be focus-aware: when the XR session is blurred/unfocused
 *  (e.g. the Quest Universal Menu is open), hide the in-game weapon/controller
 *  visuals and stop the swat collision loop so a stray swing can't score a hit.
 *  `useXRFocusStore` exposes `controllerVisible` as a Zustand atom; Weapon.tsx
 *  reads it directly so no prop drilling is needed.
 *
 * PLACEMENT
 * ---------
 * useVRCLifecycle must be mounted inside <XR> (it calls useXRStore, which
 * requires the XR context). The companion
 * VRCLifecycleMount component is provided for easy placement inside the Canvas.
 *
 * useXRFocusStore can be read from anywhere (same Zustand pattern as the other
 * stores) — Weapon.tsx imports and subscribes to it.
 *
 * IDEMPOTENCY
 * -----------
 * usePauseStore.pause() and .resume() are both idempotent — no double-pause or
 * stuck-paused risk. Session attachment and native visibility notifications use
 * the same transition function, so duplicate reconciliation is harmless.
 *
 * RESUME POLICY
 * -------------
 * Automatic resume only fires for visibility-type pauses ('visibility' and
 * 'blur' reasons). A 'manual' pause (player hit the pause menu) is intentional
 * and is NOT auto-resumed when focus returns. This ensures the player can open
 * the Quest menu and return to the game without the pause menu being dismissed
 * unexpectedly.
 *
 * AUDIO
 * -----
 * AudioManager.suspend() / .resume() are called alongside the game-loop gate so
 * buzz loops and heartbeat go quiet while paused (VRC requirement: app must not
 * keep running/buzzing when hidden).
 *
 * 72-FPS SAFETY
 * -------------
 * Zero per-frame work. A layout effect binds the active XRSession listener;
 * ordinary effects handle DOM/window events. No allocations inside useFrame.
 */

import { useEffect, useLayoutEffect } from 'react';
import { create } from 'zustand';
import { useXRStore } from '@react-three/xr';
import { usePauseStore } from '../hooks/usePauseStore';
import { AudioManager } from '../audio/AudioManager';

interface E2EVRCLifecycleState {
  mounted: boolean;
  sessionBound: boolean;
  bindCount: number;
  unbindCount: number;
}

declare global {
  interface Window {
    __e2eVRCLifecycle?: E2EVRCLifecycleState;
  }
}

const E2E_ENABLED =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e');

// ── XR focus store (VRC.Quest.Input.4) ───────────────────────────────────────
// Tiny Zustand atom so Weapon.tsx can subscribe without prop drilling.

interface XRFocusState {
  /** True while the XR session is active AND has input focus. False when the
   *  session is blurred (Universal Menu open) or hidden — meaning the weapon
   *  visuals and collision loop must be suppressed. Always true outside VR. */
  controllerVisible: boolean;
  _setControllerVisible: (v: boolean) => void;
}

export const useXRFocusStore = create<XRFocusState>((set) => ({
  controllerVisible: true,
  _setControllerVisible: (v) => set({ controllerVisible: v }),
}));

function applyXRVisibility(visibility: XRVisibilityState | undefined): void {
  const shouldBePaused = visibility === 'hidden' || visibility === 'visible-blurred';

  // Outside VR (undefined) controllers are available to the desktop fallback.
  useXRFocusStore
    .getState()
    ._setControllerVisible(visibility === undefined || visibility === 'visible');

  const state = usePauseStore.getState();
  if (shouldBePaused) {
    if (!state.isPaused) {
      state.pause(visibility === 'hidden' ? 'visibility' : 'blur');
      AudioManager.suspend();
    }
    return;
  }

  if (state.isPaused && (state.pauseReason === 'visibility' || state.pauseReason === 'blur')) {
    state.resume();
    AudioManager.resume();
  }
}

// ── Primary hook ─────────────────────────────────────────────────────────────

/**
 * Mount inside a component that is a child of <XR> (requires XR context).
 * Registers all VRC lifecycle listeners. Use VRCLifecycleMount for convenience.
 */
export function useVRCLifecycle(): void {
  const xrStore = useXRStore();

  // ── Native XR visibility boundary → synchronous pause + controller hide ──
  useLayoutEffect(() => {
    let activeSession: XRSession | undefined;
    let activeHandler: (() => void) | undefined;
    const e2eState: E2EVRCLifecycleState | undefined = E2E_ENABLED
      ? (window.__e2eVRCLifecycle = {
          mounted: false,
          sessionBound: false,
          bindCount: 0,
          unbindCount: 0,
        })
      : undefined;

    const bindSession = (session: XRSession | undefined) => {
      if (session === activeSession) return;

      if (activeSession && activeHandler) {
        activeSession.removeEventListener('visibilitychange', activeHandler);
        if (e2eState) e2eState.unbindCount += 1;
      }

      activeSession = session;
      activeHandler = session
        ? () => {
            applyXRVisibility(session.visibilityState);
          }
        : undefined;

      // Attach before reconciling so no native transition can fall between the
      // listener registration and the initial state read.
      if (session && activeHandler) {
        session.addEventListener('visibilitychange', activeHandler);
        if (e2eState) e2eState.bindCount += 1;
        activeHandler();
      } else {
        applyXRVisibility(undefined);
      }
      if (e2eState) e2eState.sessionBound = Boolean(session && activeHandler);
    };

    // The subscription is installed before an immersive session exists. When
    // @pmndrs/xr binds one, Zustand notifies this listener synchronously in the
    // same store update instead of waiting for a React render/effect cycle.
    bindSession(xrStore.getState().session);
    const unsubscribe = xrStore.subscribe((state, previous) => {
      if (state.session !== previous.session) bindSession(state.session);
    });
    if (e2eState) e2eState.mounted = true;

    return () => {
      unsubscribe();
      if (activeSession && activeHandler) {
        activeSession.removeEventListener('visibilitychange', activeHandler);
        if (e2eState) e2eState.unbindCount += 1;
      }
      if (e2eState) {
        e2eState.sessionBound = false;
        e2eState.mounted = false;
      }
      applyXRVisibility(undefined);
    };
  }, [xrStore]);

  // ── document visibilitychange → pause / resume (tab hidden / 2D fallback) ─
  useEffect(() => {
    // Module-scoped flag so the handler closure is stable across re-renders.
    let tabPaused = false;

    function handleVisibilityChange() {
      if (document.hidden) {
        if (!tabPaused) {
          tabPaused = true;
          const state = usePauseStore.getState();
          if (!state.isPaused) {
            state.pause('visibility');
            AudioManager.suspend();
          }
        }
      } else {
        if (tabPaused) {
          tabPaused = false;
          const state = usePauseStore.getState();
          if (
            state.isPaused &&
            (state.pauseReason === 'visibility' || state.pauseReason === 'blur')
          ) {
            state.resume();
            AudioManager.resume();
          }
        }
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // ── window blur / focus → pause / resume (desktop + OS overlay) ───────────
  useEffect(() => {
    let windowPaused = false;

    function handleBlur() {
      if (!windowPaused) {
        windowPaused = true;
        const state = usePauseStore.getState();
        if (!state.isPaused) {
          state.pause('blur');
          AudioManager.suspend();
        }
      }
    }

    function handleFocus() {
      if (windowPaused) {
        windowPaused = false;
        const state = usePauseStore.getState();
        if (
          state.isPaused &&
          (state.pauseReason === 'visibility' || state.pauseReason === 'blur')
        ) {
          state.resume();
          AudioManager.resume();
        }
      }
    }

    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);
}

// ── Convenience component ─────────────────────────────────────────────────────
// A zero-render R3F component that mounts useVRCLifecycle. Place inside <XR>.

/**
 * Drop inside <XR> in Game.tsx. Renders nothing; mounts the VRC lifecycle
 * listeners for Functional.2 and Input.4.
 */
export function VRCLifecycleMount(): null {
  useVRCLifecycle();
  return null;
}
