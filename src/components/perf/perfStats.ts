/**
 * perfStats — pure data + formatting layer for the M4 performance overlay.
 *
 * WHAT THIS IS
 * ------------
 * The non-React, non-Three core of the FPS / frame-time / draw-call overlay:
 *   - the PerfSample shape (the numbers the overlay shows),
 *   - a single shared mutable sample object (the "bridge" the R3F sampler
 *     writes and both overlays read — exactly the module-level-bridge pattern
 *     already used by ComfortVignette),
 *   - the smoothing math for FPS / frame time,
 *   - the line-formatting used by BOTH the 2D DOM overlay and the in-VR panel,
 *   - URL-parameter detection for the `?perf` toggle.
 *
 * Keeping this logic here (free of React / Three imports) makes it unit-testable
 * in the node test runner and keeps the per-frame hot path trivial.
 *
 * 72-FPS CONTRACT
 * ---------------
 * - `updateSample` mutates the SHARED sample object in place — zero allocation
 *   per frame. It performs only a handful of arithmetic ops + one EMA update.
 * - Reading `info` from a three.js renderer is plain property access; three
 *   already maintains those counters during its own render, so the overlay adds
 *   no extra GPU work — it only reads what is already there.
 */

/** One frame's worth of perf numbers, as displayed by the overlays. */
export interface PerfSample {
  /** Smoothed frames-per-second (exponential moving average). */
  fps: number;
  /** Smoothed frame time in milliseconds (1000 / fps-equivalent, EMA of dt). */
  frameMs: number;
  /** Worst (longest) frame time seen since the last reset, in ms. */
  maxFrameMs: number;
  /** Draw calls in the last rendered frame (renderer.info.render.calls). */
  drawCalls: number;
  /** Triangles rendered in the last frame (renderer.info.render.triangles). */
  triangles: number;
  /** Live geometry count (renderer.info.memory.geometries). */
  geometries: number;
  /** Live texture count (renderer.info.memory.textures). */
  textures: number;
  /** Compiled shader program count (renderer.info.programs?.length). */
  programs: number;
}

/** A fresh, zeroed sample. */
export function emptySample(): PerfSample {
  return {
    fps: 0,
    frameMs: 0,
    maxFrameMs: 0,
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
  };
}

/**
 * The shared sample object. The R3F sampler mutates this in place each frame;
 * the 2D and 3D overlays read from it. Module-level is the correct lightweight
 * bridge between the Canvas tree and the sibling DOM tree (same approach as
 * ComfortVignette's `_vignetteDomRef`).
 */
export const sharedSample: PerfSample = emptySample();

/** Smoothing factor for the FPS / frame-time EMA (0..1; higher = snappier). */
export const EMA_ALPHA = 0.1;

/**
 * The minimal shape we read off a three.js renderer's `.info`. Declared
 * structurally so this module needs no `three` import (keeps it node-testable).
 */
export interface RendererInfoLike {
  render: { calls: number; triangles: number };
  memory: { geometries: number; textures: number };
  programs?: { length: number } | null;
}

/**
 * Fold one frame's delta-time + renderer info into the target sample, in place.
 *
 * @param target  the sample to mutate (usually `sharedSample`)
 * @param deltaSec the frame delta in SECONDS (R3F useFrame's `delta`)
 * @param info    a three.js `renderer.info`-shaped object (or null pre-render)
 *
 * Returns the same `target` for convenience. Allocation-free.
 */
export function updateSample(
  target: PerfSample,
  deltaSec: number,
  info: RendererInfoLike | null
): PerfSample {
  // Guard against a zero / negative / absurd delta (tab-switch spikes, first frame).
  const dt = deltaSec > 0 && deltaSec < 1 ? deltaSec : 1 / 72;
  const instantMs = dt * 1000;
  const instantFps = 1 / dt;

  if (target.frameMs === 0) {
    // First real sample: seed the EMA so the readout isn't 0 for a beat.
    target.frameMs = instantMs;
    target.fps = instantFps;
  } else {
    target.frameMs += (instantMs - target.frameMs) * EMA_ALPHA;
    target.fps += (instantFps - target.fps) * EMA_ALPHA;
  }

  if (instantMs > target.maxFrameMs) target.maxFrameMs = instantMs;

  if (info) {
    target.drawCalls = info.render.calls;
    target.triangles = info.render.triangles;
    target.geometries = info.memory.geometries;
    target.textures = info.memory.textures;
    target.programs = info.programs ? info.programs.length : 0;
  }

  return target;
}

/** Reset the rolling worst-frame tracker (e.g. after a settled load). */
export function resetMaxFrame(target: PerfSample): void {
  target.maxFrameMs = 0;
}

/** Compact thousands formatting: 12345 -> "12.3k", 1200000 -> "1.2M". */
export function compact(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k';
  return String(Math.round(n));
}

/**
 * Render the sample as labelled display lines, shared by both overlays.
 * Pure — same input always yields the same array of strings.
 */
export function formatLines(s: PerfSample): string[] {
  return [
    `FPS   ${s.fps.toFixed(0)}`,
    `FRAME ${s.frameMs.toFixed(1)} ms  (max ${s.maxFrameMs.toFixed(1)})`,
    `DRAW  ${compact(s.drawCalls)} calls`,
    `TRIS  ${compact(s.triangles)}`,
    `GEO   ${s.geometries}   TEX ${s.textures}`,
    `PROG  ${s.programs} shaders`,
  ];
}

/**
 * A coarse FPS health band for colour-coding:
 *   'good'  >= 70 (effectively the 72 target)
 *   'warn'  >= 55
 *   'bad'   below that
 */
export function fpsBand(fps: number): 'good' | 'warn' | 'bad' {
  if (fps >= 70) return 'good';
  if (fps >= 55) return 'warn';
  return 'bad';
}

/** Hex colour for an FPS band (shared by 2D + 3D). */
export const BAND_COLOR: Record<ReturnType<typeof fpsBand>, string> = {
  good: '#1DB954', // Swatafly green
  warn: '#facc15', // yellow
  bad: '#ef4444', // red
};

/**
 * Detect whether the perf overlay should start ON from the URL, e.g.
 * `?perf`, `?perf=1`, `?perf=true`. `?perf=0` / `?perf=false` => off.
 * Pure given the search string; defaults to undefined when not specified so the
 * caller can fall back to the persisted setting.
 */
export function perfFlagFromSearch(search: string): boolean | undefined {
  const qs = new URLSearchParams(search);
  if (!qs.has('perf')) return undefined;
  const v = (qs.get('perf') ?? '').toLowerCase();
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
  return true;
}
