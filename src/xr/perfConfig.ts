/**
 * perfConfig — Quest XR performance configuration constants.
 *
 * PURPOSE
 * -------
 * Centralises the Quest-specific perf knobs so they can be understood,
 * adjusted, and reviewed in one place rather than scattered across
 * App.tsx / Game.tsx canvas props.
 *
 * SCOPE (M4 behavior-preserving foundations)
 * ------------------------------------------
 *  1. FOVEATION — fixed-foveation level for the XR projection layer.
 *     Range 0–1 per WebXR spec. 1.0 = maximum foveation (highest GPU
 *     savings, slight edge blur that is imperceptible in a fast-action
 *     game). Passed to createXRStore({ foveation }).
 *
 *  2. FRAMEBUFFER_SCALE — scale factor for the XR framebuffer relative
 *     to the device's native resolution. 1.0 = device default (Quest
 *     native panel res for the chosen mode). Keeping this explicit means
 *     the browser never silently over-resolves. Passed to
 *     createXRStore({ frameBufferScaling }).
 *
 *  3. PERF_MONITOR_BOUNDS — the [lower, upper] FPS-fraction thresholds
 *     fed to drei <PerformanceMonitor>. The monitor computes a `factor`
 *     in [0,1] and calls onDecline / onIncline when the fraction of
 *     frames within bounds changes. We use conservative bounds so DPR
 *     only steps down when performance is genuinely struggling and
 *     recovers quickly when headroom returns.
 *
 *  4. DPR_RANGE — the [min, max] device pixel ratio for adaptive quality.
 *     Under sustained frame pressure PerformanceMonitor steps DPR toward
 *     min; when headroom returns it steps back toward max. Both values
 *     are capped at 2 to avoid over-resolving on high-DPR displays.
 *
 * BEHAVIOR-PRESERVATION GUARANTEE
 * --------------------------------
 * None of these values change gameplay, physics, audio, haptics, VFX,
 * or VRC-required behaviours. They only affect GPU resolve resolution
 * and rendering workload — not simulation.
 *
 * 72-FPS SAFETY
 * -------------
 * This module is pure constants — zero per-frame work.
 */

// ── Fixed foveation ──────────────────────────────────────────────────────────

/**
 * Fixed-foveation level for the XR projection layer (0 = off, 1 = maximum).
 *
 * 1.0 gives the largest GPU savings on Quest; the foveal region stays sharp
 * and the peripheral blur is unnoticeable in a high-motion game. Lower this
 * to 0.5 if a future design review finds it visible in slow-motion or pause
 * states.
 */
export const XR_FOVEATION = 1.0;

// ── Framebuffer scale ────────────────────────────────────────────────────────

/**
 * XR framebuffer scale factor relative to the device default.
 *
 * 1.0 = device native resolution for the selected XR mode. Explicit 1.0
 * prevents the browser from selecting a higher resolution than necessary,
 * which can happen on some WebXR implementations. Reduce to 0.8 as a
 * hardware-gated follow-up once baseline FPS data from a Quest is available.
 */
export const XR_FRAMEBUFFER_SCALE = 1.0;

// ── PerformanceMonitor adaptive DPR ─────────────────────────────────────────

/**
 * DPR range fed to PerformanceMonitor's onDecline / onIncline callbacks.
 *
 * [min, max] — both capped at 2 to avoid over-resolving.
 * min = 0.75: the floor we'll drop to under sustained pressure.
 * max = 1.5: the ceiling for the 2D/desktop path (non-VR); VR ignores
 * device pixel ratio since the framebuffer is controlled by the XR layer.
 */
export const ADAPTIVE_DPR_MIN = 0.75;
export const ADAPTIVE_DPR_MAX = 1.5;

/**
 * PerformanceMonitor bounds factory.
 *
 * Returns [lower, upper] FPS-fraction thresholds. The monitor considers
 * "declined" when fewer than `lower` fraction of the sample window's frames
 * hit the refresh rate, and "inclined" when more than `upper` do.
 *
 * Conservative values: decline threshold 0.65 (plenty of headroom lost
 * before reacting), recovery threshold 0.90 (need strong headroom to step
 * back up). This prevents rapid toggling ("flipflop") which would be more
 * disruptive than a modest DPR reduction.
 *
 * @param _refreshrate - The detected display refresh rate (unused here; we
 *   use fixed thresholds because they are refresh-rate-agnostic).
 */
export function adaptiveDprBounds(_refreshrate: number): [number, number] {
  return [0.65, 0.90];
}
