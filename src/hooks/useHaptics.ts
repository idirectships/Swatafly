/**
 * useHaptics — WebXR controller haptic feedback for Swatafly M1.
 *
 * DESIGN NOTES
 * ------------
 * • Haptics are fire-and-forget. We call pulse() and never await; a rejected
 *   promise (desktop / no actuator) is silently swallowed.
 * • No per-frame allocation. All structures are module-level or created once
 *   per hook mount.
 * • Debounce guard: a per-controller timestamp map prevents unbounded queueing
 *   on rapid repeated contacts (Quest haptic queue overflows into lag).
 * • The hook subscribes to the game event bus and unsubscribes on unmount.
 *   It must be called inside a component that lives for the duration of a
 *   session (Weapon.tsx is the right host).
 * • "swinging controller" identity is passed in via a MutableRefObject so
 *   Weapon.tsx can update it each frame without re-rendering.
 */

import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { XRInputSourceState, XRControllerState } from '@pmndrs/xr';
import { subscribeGameEvent } from './gameEvents';
import { useSettingsStore } from './useSettingsStore';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Minimal slice of XRInputSource we care about. */
type InputSourceLike = XRInputSourceState;

// ---------------------------------------------------------------------------
// Core pulse helper (module-level — no React dependency)
// ---------------------------------------------------------------------------

/** Debounce window in ms. Prevents queuing many pulses from a single contact. */
const DEBOUNCE_MS = 30;

/** Per-controller last-pulse timestamp. Key = inputSource object identity. */
const lastPulse = new WeakMap<XRInputSource, number>();

/**
 * Pulse one controller's haptic actuator.
 * Fire-and-forget; safe to call on desktop (no actuator = no-op).
 *
 * Uses the legacy `hapticActuators[0].pulse()` path, which is universally
 * supported in Quest's WebXR implementation. The newer `vibrationActuator
 * .playEffect('dual-rumble', ...)` approach is NOT yet reliably available
 * on Quest browser (as of 2026-06), so we stick with pulse().
 */
export function pulseController(
  ctrl: XRControllerState,
  intensity: number,
  durationMs: number,
): void {
  const inputSource = ctrl.inputSource;
  const gamepad = inputSource?.gamepad;
  if (!gamepad) return;

  const actuators = gamepad.hapticActuators;
  if (!actuators || actuators.length === 0) return;

  // Debounce: skip if we pulsed this controller very recently.
  const now = performance.now();
  const last = lastPulse.get(inputSource) ?? 0;
  if (now - last < DEBOUNCE_MS) return;
  lastPulse.set(inputSource, now);

  // Fire-and-forget. Swallow any rejection (desktop / unsupported device).
  actuators[0].pulse(
    Math.min(1, Math.max(0, intensity)),
    Math.max(1, durationMs),
  ).catch(() => { /* intentional no-op */ });
}

/**
 * Pulse ALL currently-active controllers (for whole-body events like health
 * loss, game over, wave start, etc.).
 */
export function pulseAllControllers(
  inputSources: readonly InputSourceLike[],
  intensity: number,
  durationMs: number,
): void {
  for (const raw of inputSources) {
    if (raw.type === 'controller') {
      pulseController(raw as XRControllerState, intensity, durationMs);
    }
  }
}

// ---------------------------------------------------------------------------
// Double-tap helper (flyPenalty spec: 0.4/40ms gap 40ms 0.4/40ms)
// ---------------------------------------------------------------------------

/**
 * Two sequential pulses with a gap between them.
 * The second call is deferred via setTimeout — still fire-and-forget.
 */
export function doubleTapController(
  ctrl: XRControllerState,
  intensity: number,
  pulseDurationMs: number,
  gapMs: number,
): void {
  pulseController(ctrl, intensity, pulseDurationMs);
  setTimeout(() => {
    pulseController(ctrl, intensity, pulseDurationMs);
  }, pulseDurationMs + gapMs);
}

export function doubleTapAllControllers(
  inputSources: readonly InputSourceLike[],
  intensity: number,
  pulseDurationMs: number,
  gapMs: number,
): void {
  for (const raw of inputSources) {
    if (raw.type === 'controller') {
      doubleTapController(raw as XRControllerState, intensity, pulseDurationMs, gapMs);
    }
  }
}

// ---------------------------------------------------------------------------
// React hook — subscribe to game bus, fire haptics
// ---------------------------------------------------------------------------

/**
 * Mount this hook inside `Weapon.tsx` (which already holds inputSources and
 * tracks the actively-swinging controller).
 *
 * @param inputSources  Live array from useXRInputSourceStates() — passed by
 *                      reference each render; the hook reads it at event time.
 * @param swingCtrlRef  Ref to the XRControllerState that fired the most recent
 *                      weaponSwing. Weapon.tsx updates this on rising-edge.
 *                      May be null when no swing is in progress.
 */
export function useHaptics(
  inputSources: readonly InputSourceLike[],
  swingCtrlRef: MutableRefObject<XRControllerState | null>,
): void {
  // We need a stable ref to inputSources so the subscription callbacks can
  // read the latest value without being re-registered on every render.
  const sourcesRef = useRef(inputSources);
  sourcesRef.current = inputSources;

  useEffect(() => {
    const unsubs: Array<() => void> = [];

    /** Read-at-call-time guard — no subscription overhead, no stale closure. */
    const hapticsOn = () => useSettingsStore.getState().hapticsEnabled;

    // --- weaponSwing: light 0.3 / 25ms on the swinging controller ---
    unsubs.push(subscribeGameEvent('weaponSwing', () => {
      if (!hapticsOn()) return;
      const ctrl = swingCtrlRef.current;
      if (!ctrl) return;
      pulseController(ctrl, 0.3, 25);
    }));

    // --- flyKill: scaled by fly type, on the swinging controller ---
    unsubs.push(subscribeGameEvent('flyKill', (ev) => {
      if (!hapticsOn()) return;
      if (ev.type !== 'flyKill') return;
      const ctrl = swingCtrlRef.current;
      if (!ctrl) return;

      if (ev.isBoss) {
        // bossKill fires its own dedicated event; skip here to avoid double
        return;
      }

      // Per-spec haptic values by fly type
      let intensity: number;
      let duration: number;
      switch (ev.flyType) {
        case 'NORMAL':  intensity = 0.6; duration = 50; break;
        case 'SPEEDY':  intensity = 0.5; duration = 40; break;
        case 'WASP':    intensity = 0.7; duration = 60; break;
        case 'TANK':    intensity = 0.8; duration = 70; break;
        case 'GIANT':   intensity = 0.9; duration = 90; break;
        default:        intensity = 0.6; duration = 50; break;
      }
      pulseController(ctrl, intensity, duration);
    }));

    // --- flyPenalty: double-tap 0.4/40ms gap 40ms 0.4/40ms ---
    unsubs.push(subscribeGameEvent('flyPenalty', () => {
      if (!hapticsOn()) return;
      const ctrl = swingCtrlRef.current;
      if (!ctrl) return;
      doubleTapController(ctrl, 0.4, 40, 40);
    }));

    // --- bossKill: strong 1.0/200ms then 0.5/120ms echo ---
    unsubs.push(subscribeGameEvent('bossKill', () => {
      if (!hapticsOn()) return;
      const ctrl = swingCtrlRef.current;
      if (!ctrl) return;
      pulseController(ctrl, 1.0, 200);
      setTimeout(() => {
        if (!hapticsOn()) return;
        const c = swingCtrlRef.current;
        if (c) pulseController(c, 0.5, 120);
      }, 200);
    }));

    // --- combo: tier-up ticks only (at tier crossings 5/10/25) ---
    unsubs.push(subscribeGameEvent('combo', (ev) => {
      if (!hapticsOn()) return;
      if (ev.type !== 'combo') return;
      const { combo } = ev;
      // Only pulse at tier crossing combos
      if (combo === 5 || combo === 10 || combo === 25) {
        pulseAllControllers(sourcesRef.current, 0.5, 30);
      }
    }));

    // --- comboBreak: 0.5/80ms thud on damage; none on penalty ---
    unsubs.push(subscribeGameEvent('comboBreak', (ev) => {
      if (!hapticsOn()) return;
      if (ev.type !== 'comboBreak') return;
      if (ev.reason === 'damage') {
        pulseAllControllers(sourcesRef.current, 0.5, 80);
      }
      // penalty already did double-tap via flyPenalty
    }));

    // --- healthLoss: sharp 0.8/90ms on BOTH controllers ---
    unsubs.push(subscribeGameEvent('healthLoss', () => {
      if (!hapticsOn()) return;
      pulseAllControllers(sourcesRef.current, 0.8, 90);
    }));

    // --- weaponUnlock: celebratory 0.7/100ms + 0.4/60ms echo, both ---
    unsubs.push(subscribeGameEvent('weaponUnlock', () => {
      if (!hapticsOn()) return;
      pulseAllControllers(sourcesRef.current, 0.7, 100);
      setTimeout(() => {
        if (!hapticsOn()) return;
        pulseAllControllers(sourcesRef.current, 0.4, 60);
      }, 100);
    }));

    // --- weaponSwitch: 0.4/30ms confirm tick ---
    unsubs.push(subscribeGameEvent('weaponSwitch', () => {
      if (!hapticsOn()) return;
      pulseAllControllers(sourcesRef.current, 0.4, 30);
    }));

    // --- waveStart: soft 0.4/60ms double-pulse, both ---
    unsubs.push(subscribeGameEvent('waveStart', () => {
      if (!hapticsOn()) return;
      doubleTapAllControllers(sourcesRef.current, 0.4, 60, 60);
    }));

    // --- bossSpawn: ominous 0.6/150ms rumble, both ---
    unsubs.push(subscribeGameEvent('bossSpawn', () => {
      if (!hapticsOn()) return;
      pulseAllControllers(sourcesRef.current, 0.6, 150);
    }));

    // --- potBreak: brittle 0.6/50ms snap on swinging controller ---
    unsubs.push(subscribeGameEvent('potBreak', () => {
      if (!hapticsOn()) return;
      const ctrl = swingCtrlRef.current;
      if (!ctrl) return;
      pulseController(ctrl, 0.6, 50);
    }));

    // --- gameOver: final 1.0/300ms fade-down, both ---
    unsubs.push(subscribeGameEvent('gameOver', () => {
      if (!hapticsOn()) return;
      pulseAllControllers(sourcesRef.current, 1.0, 300);
    }));

    // --- gameStart: 0.5/80ms "go" pulse, both ---
    unsubs.push(subscribeGameEvent('gameStart', () => {
      if (!hapticsOn()) return;
      pulseAllControllers(sourcesRef.current, 0.5, 80);
    }));

    return () => {
      for (const unsub of unsubs) unsub();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // mount once; reads live values via refs
}
