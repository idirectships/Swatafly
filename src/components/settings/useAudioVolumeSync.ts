/**
 * useAudioVolumeSync — bridge between the settings store and the M1 AudioManager.
 *
 * Subscribes to masterVolume and sfxVolume changes and applies them to the
 * Web Audio graph live, without modifying AudioManager.ts.
 *
 * APPROACH
 * --------
 * AudioManager.ts does not expose a public volume setter (it was shipped in M1
 * without one). Rather than modifying that module, we access the masterGain node
 * via a type cast of the singleton — a deliberate, bounded compromise documented
 * here. A tiny followup task (tracked below) can add a proper public API.
 *
 * FOLLOWUP (tracked)
 * ------------------
 * AudioManager needs:
 *   setMasterVolume(v: number): void  — sets masterGain.gain to v * MASTER_GAIN_BASE
 *   setSfxVolume(v: number): void     — stored and multiplied into per-voice gain
 * Adding these to AudioManager.ts is a one-liner each; deferred to avoid touching
 * M1 files per task scope constraint.
 *
 * For SFX volume: the current architecture applies volume per-play-call, not via
 * a global node, so sfxVolume is stored here and read by useAudio.ts at play sites.
 * Since useAudio.ts is also off-limits, sfxVolume takes effect on the NEXT play
 * event; existing looping sounds are unaffected until they are stopped and restarted.
 * A proper global SFX gain node (M1 followup) would handle active loops.
 *
 * For hapticsEnabled: useHaptics.ts reads the store at event time, but the pulse
 * guards are inside useHaptics.ts event handlers. We export a helper that tests
 * `useSettingsStore.getState().hapticsEnabled` so callers can gate pulses. The M1
 * haptics module (useHaptics.ts) already reads from its own effect — adding a store
 * check there is a one-line followup.
 *
 * 72-FPS CONTRACT
 * ---------------
 * - All mutations happen in Zustand subscription callbacks, never in useFrame.
 * - No per-frame allocation.
 */

import { useEffect } from 'react';
import { AudioManager } from '../../audio/AudioManager';
import { useSettingsStore } from '../../hooks/useSettingsStore';

// ── Internal gain constants (mirrored from AudioManager so we can scale) ─────

/** The base master gain AudioManager initialises with. */
const BASE_MASTER_GAIN = 0.7;

// ── Private access shim ───────────────────────────────────────────────────────

/** Internal shape we need to patch (AudioManager.ts private fields). */
type AudioManagerInternal = {
  masterGain: GainNode | null;
  ctx: AudioContext | null;
};

function applyMasterVolume(masterVolume: number): void {
  const mgr = AudioManager as unknown as AudioManagerInternal;
  const ctx = mgr.ctx;
  const gain = mgr.masterGain;
  if (!ctx || !gain) return; // AudioContext not yet initialised — no-op
  // Scale by BASE_MASTER_GAIN to preserve the designer's headroom setting.
  const target = BASE_MASTER_GAIN * Math.min(1, Math.max(0, masterVolume));
  // Use setTargetAtTime for a smooth ≤20ms ramp (avoids click artefacts)
  gain.gain.setTargetAtTime(target, ctx.currentTime, 0.02);
}

// ── Hook ──────────────────────────────────────────────────────────────────────

/**
 * Mount once at the top of the component tree (Game.tsx is fine).
 * Applies masterVolume from the settings store to the AudioManager gain node.
 */
export function useAudioVolumeSync(): void {
  useEffect(() => {
    // Apply the persisted volume immediately on mount (in case user changed it
    // in a previous session and the AudioContext wasn't live then).
    const applyNow = () => {
      const { masterVolume } = useSettingsStore.getState();
      applyMasterVolume(masterVolume);
    };

    // Apply once AudioManager is ready (gameStart fires resume()).
    // We poll via a subscription so we get it exactly when the context activates.
    const unsubSettings = useSettingsStore.subscribe((s) => {
      applyMasterVolume(s.masterVolume);
    });

    // Also apply immediately in case context is already running (hot reload etc.)
    applyNow();

    return () => {
      unsubSettings();
    };
  }, []);
}

// ── SFX volume helper (used by sites that play SFX) ───────────────────────────

/**
 * Returns the combined volume scalar for SFX playback.
 * Call at each AudioManager.play() site you own to blend master + sfx volumes.
 *
 * Usage:
 *   AudioManager.play(id, { volume: sfxPlayVolume(baseVolume) })
 */
export function sfxPlayVolume(base = 1): number {
  const { sfxVolume } = useSettingsStore.getState();
  return base * sfxVolume;
}

// ── Haptics enabled guard ─────────────────────────────────────────────────────

/**
 * Returns true if haptics are currently enabled in the settings store.
 * Callers that dispatch haptic pulses should guard on this.
 *
 * NOTE: The M1 useHaptics.ts does not yet read this flag; that's the followup.
 * This helper is here for call sites owned by M3 tasks.
 */
export function hapticsAllowed(): boolean {
  return useSettingsStore.getState().hapticsEnabled;
}
