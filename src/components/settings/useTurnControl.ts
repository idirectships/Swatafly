/**
 * useTurnControl — snap-turn and smooth-turn locomotion wired to the settings store.
 *
 * Applies thumbstick-based turn (snap or smooth) and seated/standing height offset
 * to the XR origin group. Reads from useSettingsStore (localStorage-persisted).
 *
 * AXES CONVENTION (Quest controller, WebXR gamepad)
 * -------------------------------------------------
 * Right thumbstick (handedness='right') for turning is the Quest standard.
 * axes[2] = thumbstick X  (−1 = left, +1 = right)
 * axes[3] = thumbstick Y  (unused here)
 *
 * 72-FPS CONTRACT
 * ---------------
 * - Zero per-frame allocation. All state kept in refs.
 * - Snap: rising-edge with hysteresis. One tick per flick.
 * - Smooth: angular rate applied as delta rotation.
 * - Height lerp: single multiply+add on existing position value.
 */

import { useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { useXRStore } from '@react-three/xr';
import { useSettingsStore } from '../../hooks/useSettingsStore';
import type { SettingsState } from '../../hooks/useSettingsStore';

// ── Constants ────────────────────────────────────────────────────────────────

/** Thumbstick dead-zone (absolute value below this = no input). */
const DEADZONE = 0.4;

/** Snap reset threshold: must fall below this before next snap can fire. */
const RESET_THRESHOLD = 0.15;

/** Smooth-turn angular rate in degrees per second. */
const SMOOTH_DEG_PER_SEC = 60;

/** Seated height offset in metres. */
const SEATED_OFFSET_Y = 0.6;

// ── Hook ─────────────────────────────────────────────────────────────────────

/**
 * Mount once inside a component that lives inside the <XR> boundary in the Canvas.
 */
export function useTurnControl(): void {
  // Live settings ref — updated via subscription, no re-render.
  const settingsRef = useRef<SettingsState>(useSettingsStore.getState());

  // Subscribe once on mount; unsubscribe on unmount to avoid leaking listeners
  // across long sessions (previously registered outside useEffect, never cleaned up).
  useEffect(() => {
    settingsRef.current = useSettingsStore.getState();
    return useSettingsStore.subscribe((s) => {
      settingsRef.current = s;
    });
  }, []);

  // Snap hysteresis flags
  const snapPosActive = useRef(false); // right/CW
  const snapNegActive = useRef(false); // left/CCW

  // Capture the XR store ref at render time (hook — cannot be called inside useFrame)
  const xrStore = useXRStore();

  useFrame((_, delta) => {
    const { turnMode, snapAngle, heightMode } = settingsRef.current;

    // Get the XR origin from the store snapshot (no allocation — plain property access)
    const xrState = xrStore.getState();
    const origin = xrState.origin;
    if (!origin) return;

    // ── 1. Height offset (seated / standing) ─────────────────────────────────
    const targetY = heightMode === 'seated' ? SEATED_OFFSET_Y : 0;
    if (Math.abs(origin.position.y - targetY) > 0.001) {
      origin.position.y += (targetY - origin.position.y) * Math.min(1, delta * 6);
    }

    // ── 2. Thumbstick turn ────────────────────────────────────────────────────
    const session = xrState.session;
    if (!session) return;

    for (const src of session.inputSources) {
      // Turn on right thumbstick (Quest convention)
      if (src.handedness !== 'right') continue;

      const axes = src.gamepad?.axes;
      if (!axes || axes.length < 3) continue;

      const axisX = axes[2] ?? 0; // right thumbstick X

      if (turnMode === 'snap') {
        if (axisX > DEADZONE && !snapPosActive.current) {
          snapPosActive.current = true;
          origin.rotation.y -= (snapAngle * Math.PI) / 180;
        } else if (axisX < RESET_THRESHOLD) {
          snapPosActive.current = false;
        }

        if (axisX < -DEADZONE && !snapNegActive.current) {
          snapNegActive.current = true;
          origin.rotation.y += (snapAngle * Math.PI) / 180;
        } else if (axisX > -RESET_THRESHOLD) {
          snapNegActive.current = false;
        }
      } else {
        if (Math.abs(axisX) > DEADZONE) {
          const rate = (SMOOTH_DEG_PER_SEC * Math.PI) / 180;
          origin.rotation.y -= axisX * rate * delta;
        }
      }
    }
  });
}
