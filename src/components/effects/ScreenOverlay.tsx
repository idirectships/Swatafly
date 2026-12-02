/**
 * ScreenOverlay — DOM-layer fullscreen hit-flash and vignette effects.
 *
 * Implemented as a CSS-only overlay div so it:
 *  - Works in both flat (DOM) mode and VR (the browser composites the DOM over
 *    the WebXR layer for standard WebXR sessions).
 *  - Has zero impact on the Three.js render pipeline (no postprocessing passes).
 *  - Animates through CSS transitions — no per-frame JS after trigger.
 *
 * Overlay types (may stack):
 *  - flash:   brief additive white/colored fullscreen tint (alpha ≤ 0.25, VR-safe)
 *  - vignette: edge-darkening ring (radial gradient from transparent centre to color)
 *
 * The component subscribes to game events internally; no props needed.
 * Multiple concurrent overlays are handled by a small queue — each has its own
 * scheduled auto-dismiss.
 */

import { useEffect, useRef, useCallback } from 'react';
import { subscribeGameEvent } from '../../hooks/gameEvents';
import { useSettingsStore } from '../../hooks/useSettingsStore';

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export function ScreenOverlay() {
  // We maintain a CSS variable on a wrapper div and animate it.
  // For maximum performance we bypass React state — just mutate DOM style directly.
  const flashRef = useRef<HTMLDivElement>(null);
  const vignetteRef = useRef<HTMLDivElement>(null);
  const sustainedRef = useRef<HTMLDivElement>(null);

  // Active flash timer — cancel previous if a new one arrives
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vignetteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---------------------------------------------------------------------------
  // Imperative update helpers (no React re-render)
  // ---------------------------------------------------------------------------

  const triggerFlash = useCallback((color: string, alpha: number, duration: number) => {
    const el = flashRef.current;
    if (!el) return;
    if (flashTimer.current) clearTimeout(flashTimer.current);

    el.style.backgroundColor = color;
    el.style.opacity = String(alpha);
    el.style.transition = 'none';
    el.style.pointerEvents = 'none';

    // Force reflow so the transition fires correctly
    void el.offsetWidth;

    el.style.transition = `opacity ${duration}ms ease-out`;
    flashTimer.current = setTimeout(() => {
      el.style.opacity = '0';
    }, 16); // fade after one frame
  }, []);

  const triggerVignette = useCallback((color: string, alpha: number, duration: number) => {
    const el = vignetteRef.current;
    if (!el) return;
    if (vignetteTimer.current) clearTimeout(vignetteTimer.current);

    el.style.background = `radial-gradient(ellipse at center, transparent 55%, ${color} 100%)`;
    el.style.opacity = String(alpha);
    el.style.transition = 'none';

    void el.offsetWidth;
    el.style.transition = `opacity ${duration}ms ease-out`;
    vignetteTimer.current = setTimeout(() => {
      el.style.opacity = '0';
    }, 32);
  }, []);

  /** Low-health / damage-sustained edge pulse — set alpha, caller manages lifecycle. */
  const setSustainedVignette = useCallback((color: string, alpha: number) => {
    const el = sustainedRef.current;
    if (!el) return;
    el.style.background = `radial-gradient(ellipse at center, transparent 60%, ${color} 100%)`;
    el.style.setProperty('--vignette-base-opacity', String(alpha));
    el.style.opacity = String(alpha);
    // Respect reduceFlashing: hold static opacity instead of pulsing
    el.style.animation =
      alpha > 0 && !useSettingsStore.getState().reduceFlashing
        ? 'vignette-pulse 1.4s ease-in-out infinite'
        : 'none';
  }, []);

  // ---------------------------------------------------------------------------
  // Unmount cleanup — cancel any pending timers to prevent post-unmount callbacks
  // ---------------------------------------------------------------------------
  useEffect(() => {
    return () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
      if (vignetteTimer.current) clearTimeout(vignetteTimer.current);
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Event subscriptions
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const unsubs: (() => void)[] = [];

    /** Read reduceFlashing at event time — no subscription, no stale closure. */
    const flashingReduced = () => useSettingsStore.getState().reduceFlashing;

    unsubs.push(subscribeGameEvent('flyKill', (ev) => {
      if (ev.type !== 'flyKill') return;
      // GIANT gets a faint white flash per spec — suppressed when reduceFlashing
      if (ev.flyType === 'GIANT' && !flashingReduced()) {
        triggerFlash('rgba(255,255,255,1)', 0.12, 200);
      }
    }));

    unsubs.push(subscribeGameEvent('bossKill', () => {
      // Brightest allowed flash per spec (0.25) — suppressed when reduceFlashing.
      // Keep a subtle non-flashing vignette cue so the event isn't invisible.
      if (flashingReduced()) {
        triggerVignette('rgba(255,255,180,1)', 0.15, 500);
      } else {
        triggerFlash('rgba(255,255,220,1)', 0.25, 300);
      }
    }));

    unsubs.push(subscribeGameEvent('flyPenalty', () => {
      // Brief red vignette pulse (penalty) — edge-only, not a flash hazard
      triggerVignette('rgba(220,30,30,1)', 0.15, 200);
    }));

    unsubs.push(subscribeGameEvent('weaponSwing', () => {
      // Very faint white flash on contact — suppressed when reduceFlashing
      if (!flashingReduced()) {
        triggerFlash('rgba(255,255,255,1)', 0.06, 80);
      }
    }));

    unsubs.push(subscribeGameEvent('healthLoss', (ev) => {
      if (ev.type !== 'healthLoss') return;
      // Vignette alpha scales with damage: 0.2 (5 hp) → 0.45 (25+ hp)
      const alpha = Math.min(0.45, 0.2 + (ev.amount / 25) * 0.25);
      triggerVignette('rgba(200,0,0,1)', alpha, 250);
    }));

    unsubs.push(subscribeGameEvent('comboBreak', () => {
      // Brief desaturation pulse — implement as a very brief grey vignette
      triggerVignette('rgba(150,150,150,1)', 0.12, 200);
    }));

    unsubs.push(subscribeGameEvent('gameStart', () => {
      // Clear any sustained state
      setSustainedVignette('transparent', 0);
    }));

    unsubs.push(subscribeGameEvent('gameOver', () => {
      // Slow desaturate — long fade to dark vignette
      const el = vignetteRef.current;
      if (el) {
        el.style.background = 'radial-gradient(ellipse at center, rgba(0,0,0,0) 30%, rgba(0,0,0,1) 100%)';
        el.style.transition = 'opacity 1500ms ease-in';
        el.style.opacity = '0.6';
      }
    }));

    unsubs.push(subscribeGameEvent('waveStart', (ev) => {
      if (ev.type !== 'waveStart') return;
      // Subtle camera tint shift per spec — brief blue-grey vignette
      const alpha = Math.min(0.10, 0.04 + ev.wave * 0.01);
      triggerVignette('rgba(40,60,120,1)', alpha, 600);
    }));

    unsubs.push(subscribeGameEvent('bossSpawn', () => {
      // Red tint pulse at edges
      triggerVignette('rgba(180,0,0,1)', 0.25, 800);
    }));

    return () => unsubs.forEach(u => u());
  }, [triggerFlash, triggerVignette, setSustainedVignette]);

  // ---------------------------------------------------------------------------
  // Sustained low-health vignette: poll health from store
  // Watch health changes via a subscription to healthLoss
  // ---------------------------------------------------------------------------
  useEffect(() => {
    return subscribeGameEvent('healthLoss', (ev) => {
      if (ev.type !== 'healthLoss') return;
      if (ev.health <= 20) {
        setSustainedVignette('rgba(180,0,0,1)', 0.18);
      } else {
        setSustainedVignette('transparent', 0);
      }
    });
  }, [setSustainedVignette]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 30,
        overflow: 'hidden',
      }}
    >
      {/* Hit flash — full quad */}
      <div
        ref={flashRef}
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0,
          backgroundColor: 'white',
          mixBlendMode: 'screen',
          pointerEvents: 'none',
        }}
      />

      {/* Transient vignette — edge pulse */}
      <div
        ref={vignetteRef}
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0,
          pointerEvents: 'none',
        }}
      />

      {/* Sustained low-health vignette */}
      <div
        ref={sustainedRef}
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0,
          transition: 'opacity 800ms ease-in-out',
          pointerEvents: 'none',
        }}
      />

      {/* Keyframe injection */}
      <style>{`
        @keyframes vignette-pulse {
          0%, 100% { opacity: var(--vignette-base-opacity, 0); }
          50% { opacity: calc(var(--vignette-base-opacity, 0) * 1.4); }
        }
      `}</style>
    </div>
  );
}
