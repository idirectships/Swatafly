/**
 * ComfortVignette — cheap DOM-layer tunnelling vignette for locomotion comfort.
 *
 * Engages (fades in) while the player is turning/moving, fades out when still.
 * Implemented as a CSS radial-gradient overlay div — zero impact on the Three.js
 * render pipeline; no postprocessing passes; no per-frame JS after trigger.
 *
 * This component mounts OUTSIDE the Canvas as a DOM overlay in Game.tsx.
 * It requires its own useFrame to read input state, so it must be mounted
 * inside a component that has access to the R3F context.
 *
 * ARCHITECTURE NOTE
 * -----------------
 * We use a portal-like split: the visual div is in the DOM, but input polling
 * must happen in an R3F useFrame context. We accomplish this by mounting an
 * invisible R3F component (ComfortVignetteR3F) inside the Canvas that drives
 * the outer DOM div via a React ref callback / module-level state.
 *
 * Alternatively, we poll the XR session directly from a DOM-side setInterval —
 * but that risks a 16ms polling lag and is hard to unsubscribe cleanly.
 *
 * The cleanest solution for this codebase: ComfortVignette renders the div only,
 * and imports a shared ref from ComfortVignetteR3F which reads axes in useFrame
 * and sets the DOM style directly via the ref. Both are exported here.
 *
 * 72-FPS CONTRACT
 * ---------------
 * - No per-frame allocation.
 * - The R3F side writes one DOM style property when active state flips (edge-triggered).
 * - CSS transition handles the animation — no JS per frame after trigger.
 */

import React, { useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { useXRStore } from '@react-three/xr';
import { useSettingsStore } from '../../hooks/useSettingsStore';
import type { SettingsState } from '../../hooks/useSettingsStore';

// ── Shared DOM ref (module-level so the R3F hook can reach the DOM div) ───────
// This is intentional: the Canvas and DOM are sibling trees and cannot share
// React context. Module-level is the correct lightweight bridge here.
let _vignetteDomRef: HTMLDivElement | null = null;

export function setVignetteDomRef(el: HTMLDivElement | null): void {
  _vignetteDomRef = el;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const VIGNETTE_AXIS_THRESHOLD = 0.25;
const FADE_IN_MS = 80;
const FADE_OUT_MS = 220;

function vignetteGradient(intensity: number): string {
  const clearPct = Math.round(80 - intensity * 40);
  return `radial-gradient(ellipse at center, transparent ${clearPct}%, rgba(0,0,0,0.92) 100%)`;
}

// ── R3F inner component (must mount inside Canvas) ────────────────────────────

/**
 * Mounts inside the Canvas/XR tree. Reads gamepad axes in useFrame and
 * imperatively drives the comfort vignette DOM overlay.
 */
export function ComfortVignetteDriver(): null {
  const settingsRef = useRef<SettingsState>(useSettingsStore.getState());

  // Subscribe once on mount; unsubscribe on unmount to avoid leaking listeners
  // across long sessions (previously registered outside useEffect, never cleaned up).
  useEffect(() => {
    settingsRef.current = useSettingsStore.getState();
    return useSettingsStore.subscribe((s) => {
      settingsRef.current = s;
    });
  }, []);

  const lastActiveRef = useRef(false);
  const xrStore = useXRStore();

  useFrame(() => {
    const { vignetteOn, vignetteIntensity } = settingsRef.current;
    const el = _vignetteDomRef;
    if (!el) return;

    if (!vignetteOn) {
      if (lastActiveRef.current) {
        lastActiveRef.current = false;
        el.style.opacity = '0';
      }
      return;
    }

    const session = xrStore.getState().session;
    let turning = false;

    if (session) {
      outer: for (const src of session.inputSources) {
        const axes = src.gamepad?.axes;
        if (!axes) continue;
        for (const a of axes) {
          if (Math.abs(a) > VIGNETTE_AXIS_THRESHOLD) {
            turning = true;
            break outer;
          }
        }
      }
    }

    if (turning !== lastActiveRef.current) {
      lastActiveRef.current = turning;
      if (turning) {
        el.style.background = vignetteGradient(vignetteIntensity);
        el.style.transition = `opacity ${FADE_IN_MS}ms ease-in`;
        el.style.opacity = String(vignetteIntensity * 0.85 + 0.1);
      } else {
        el.style.transition = `opacity ${FADE_OUT_MS}ms ease-out`;
        el.style.opacity = '0';
      }
    }
  });

  return null;
}

// ── DOM overlay component (mounts outside Canvas) ─────────────────────────────

/**
 * Renders the comfort vignette DOM div. Mount outside the Canvas in Game.tsx.
 * Must be paired with <ComfortVignetteDriver /> inside the Canvas.
 */
export function ComfortVignette(): React.ReactElement {
  const divRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVignetteDomRef(divRef.current);
    return () => setVignetteDomRef(null);
  }, []);

  // Also subscribe to vignetteOn changes to immediately hide when toggled off
  useEffect(() => {
    return useSettingsStore.subscribe((s) => {
      const el = divRef.current;
      if (!el) return;
      if (!s.vignetteOn) {
        el.style.opacity = '0';
      }
    });
  }, []);

  return (
    <div
      ref={divRef}
      style={{
        position: 'absolute',
        inset: 0,
        opacity: 0,
        pointerEvents: 'none',
        zIndex: 29,
        willChange: 'opacity',
      }}
    />
  );
}
