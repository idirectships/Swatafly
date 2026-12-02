/**
 * usePerfSampler / PerfSampler — the single per-frame perf reader (M4).
 *
 * Mounts inside the Canvas/XR tree. Once per frame it:
 *   1. folds the frame delta + `renderer.info` into the shared PerfSample
 *      (allocation-free, in place),
 *   2. imperatively pushes the formatted lines to whichever overlay sinks are
 *      registered (the 2D DOM overlay and/or the in-VR text panel).
 *
 * It throttles the DISPLAY update to ~6 Hz (every ~160 ms) while still folding
 * the EMA every frame: the numbers stay smooth but we touch the DOM / SDF text
 * geometry only a few times a second, so the overlay itself costs ~nothing.
 *
 * 72-FPS CONTRACT
 * ---------------
 * - Reading `state.gl.info` is plain property access; three already maintains
 *   those counters. We add no render passes and no GPU work.
 * - The per-frame path allocates nothing (EMA math on the shared object).
 * - String/DOM/text work happens only on the throttled display tick.
 *
 * IMPORTANT (three.js): `renderer.info.autoReset` defaults to true, so the
 * render counters (calls/triangles) are reset by three at the START of each
 * render and reflect the PREVIOUS frame when we read them in useFrame. That is
 * exactly what we want — last frame's real draw/triangle totals.
 */

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  sharedSample,
  updateSample,
  type RendererInfoLike,
} from './perfStats';

// ── Display-sink bridge (module-level, like ComfortVignette) ──────────────────
// Overlays register a "push" callback; the sampler calls them on the throttled
// display tick. Each overlay reads from `sharedSample` and renders itself.

type Sink = () => void;
const sinks = new Set<Sink>();

/** Register an overlay's redraw callback. Returns an unsubscribe fn. */
export function registerPerfSink(sink: Sink): () => void {
  sinks.add(sink);
  return () => {
    sinks.delete(sink);
  };
}

/** Display refresh interval in seconds (~6 Hz). */
const DISPLAY_INTERVAL_S = 0.16;

/**
 * Invisible R3F component. Mount once inside the Canvas (gated on showPerfStats
 * by the caller). Returns null — it only samples + drives.
 */
export function PerfSampler(): null {
  // Accumulator for the throttled display tick (ref-free closure state via a
  // mutable object captured once; useFrame keeps the same fn instance).
  const acc = useFrameAccumulator();

  useFrame((state, delta) => {
    // three.js WebGLRenderer.info — structural cast to our minimal shape.
    const info = state.gl.info as unknown as RendererInfoLike | undefined;
    updateSample(sharedSample, delta, info ?? null);

    acc.t += delta;
    if (acc.t >= DISPLAY_INTERVAL_S) {
      acc.t = 0;
      for (const sink of sinks) sink();
    }
  });

  return null;
}

// Tiny helper so the accumulator survives re-renders; kept local to this module.
function useFrameAccumulator(): { t: number } {
  const ref = useRef<{ t: number }>({ t: 0 });
  return ref.current;
}
