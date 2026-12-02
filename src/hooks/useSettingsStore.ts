/**
 * useSettingsStore — player comfort / accessibility / volume preferences (M3).
 *
 * WHAT THIS IS
 * ------------
 * A pure Zustand store of user-tunable PREFERENCES, separate from gameplay
 * state (useGameStore). Nothing here changes game rules, scoring, waves, or
 * spawn balance — these are presentation/comfort/accessibility knobs that the
 * rendering, locomotion, and feel layers read.
 *
 * Persistence
 * -----------
 * Settings persist to localStorage under SETTINGS_STORAGE_KEY so a player's
 * comfort choices survive reloads (a Meta VRC expectation — comfort options
 * must be sticky). Persistence is GUARDED: the store works in environments
 * with no localStorage (node test runner, SSR) — it simply skips read/write.
 *
 * This module is pure logic ONLY. The wiring that consumes these values
 * (snap-turn locomotion, the comfort vignette overlay, audio gain, controller
 * visibility, aim-assist) lives in downstream M3 tasks. This store is the
 * shared seam they all read from.
 *
 * PERFORMANCE CONTRACT (Quest @ 72 FPS)
 * -------------------------------------
 * - Reads are plain object access; subscribe selectors avoid re-render churn.
 * - No work happens per frame here. Setters persist on change only (rare,
 *   menu-driven events) — never call a setter from useFrame.
 */

import { create } from 'zustand';

// ── Public option types ─────────────────────────────────────────────────────

/** Locomotion turn style. Snap is the lower-nausea default for VRC comfort. */
export type TurnMode = 'snap' | 'smooth';

/** Play posture. Affects rig height offset (wiring downstream). */
export type HeightMode = 'standing' | 'seated';

/** Aim-assist strength band (accessibility). 'off' = no assist. */
export type AssistAim = 'off' | 'light' | 'strong';

/** Overall difficulty band (accessibility). Does not alter scoring math. */
export type Difficulty = 'easy' | 'normal' | 'hard';

// ── State shape ───────────────────────────────────────────────────────────

export interface SettingsState {
  // Comfort / locomotion
  turnMode: TurnMode;
  /** Snap-turn step in degrees (only meaningful when turnMode === 'snap'). */
  snapAngle: number;
  /** Comfort tunnelling vignette on/off. */
  vignetteOn: boolean;
  /** Vignette strength 0–1 (fraction of view occluded at max comfort). */
  vignetteIntensity: number;
  /** Play posture. */
  heightMode: HeightMode;

  // Audio
  /** Master volume 0–1. */
  masterVolume: number;
  /** SFX volume 0–1 (multiplies with master downstream). */
  sfxVolume: number;

  // Haptics
  hapticsEnabled: boolean;

  // Accessibility
  /** Colorblind-friendly palette for flies / VFX. */
  colorblindMode: boolean;
  /** Suppress high-frequency flashing (photosensitivity safety). */
  reduceFlashing: boolean;
  /** Aim-assist strength. */
  assistAim: AssistAim;
  /** Difficulty band. */
  difficulty: Difficulty;

  // First-run tutorial gate
  /** True until the player has completed (or skipped) the first-run tutorial. */
  tutorialPending: boolean;

  // Developer / VRC perf instrumentation (M4)
  /**
   * Show the on-screen FPS / frame-time / draw-call perf overlay (2D + in-VR).
   * Off by default — this is a developer/Director hardware-test affordance, not
   * a shipping player feature. Toggled via the settings panels, the `P` key, or
   * the `?perf` URL parameter. Persisted so it survives a reload during testing.
   */
  showPerfStats: boolean;

  // ── Setters ──
  setTurnMode: (mode: TurnMode) => void;
  setSnapAngle: (deg: number) => void;
  setVignetteOn: (on: boolean) => void;
  setVignetteIntensity: (v: number) => void;
  setHeightMode: (mode: HeightMode) => void;
  setMasterVolume: (v: number) => void;
  setSfxVolume: (v: number) => void;
  setHapticsEnabled: (on: boolean) => void;
  setColorblindMode: (on: boolean) => void;
  setReduceFlashing: (on: boolean) => void;
  setAssistAim: (a: AssistAim) => void;
  setDifficulty: (d: Difficulty) => void;
  /** Mark the first-run tutorial done (or skipped). Persists so it won't re-show. */
  completeTutorial: () => void;
  /** Toggle / set the perf overlay (M4). */
  setShowPerfStats: (on: boolean) => void;
  /** Restore every setting to its default (the values below). */
  resetSettings: () => void;
}

// ── Defaults ────────────────────────────────────────────────────────────────
// Comfort-forward defaults: snap turn + vignette ON, moderate volumes, no
// accessibility overrides, tutorial pending on first run.

/** The persisted slice of settings — everything except the setter functions. */
export interface PersistedSettings {
  turnMode: TurnMode;
  snapAngle: number;
  vignetteOn: boolean;
  vignetteIntensity: number;
  heightMode: HeightMode;
  masterVolume: number;
  sfxVolume: number;
  hapticsEnabled: boolean;
  colorblindMode: boolean;
  reduceFlashing: boolean;
  assistAim: AssistAim;
  difficulty: Difficulty;
  tutorialPending: boolean;
  showPerfStats: boolean;
}

export const DEFAULT_SETTINGS: PersistedSettings = {
  turnMode: 'snap',
  snapAngle: 30,
  vignetteOn: true,
  vignetteIntensity: 0.5,
  heightMode: 'standing',
  masterVolume: 0.8,
  sfxVolume: 1.0,
  hapticsEnabled: true,
  colorblindMode: false,
  reduceFlashing: false,
  assistAim: 'off',
  difficulty: 'normal',
  tutorialPending: true,
  showPerfStats: false,
};

export const SETTINGS_STORAGE_KEY = 'swatafly.settings.v1';

// ── Guarded localStorage helpers ──────────────────────────────────────────────
// Safe in node (tests), SSR, or privacy-mode browsers where access throws.

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    // Touch it to surface SecurityError early (private mode can throw on access).
    void localStorage.length;
    return localStorage;
  } catch {
    return null;
  }
}

/** Read + validate persisted settings, merged over defaults. Never throws. */
export function loadSettings(): PersistedSettings {
  const store = safeStorage();
  if (!store) return { ...DEFAULT_SETTINGS };
  try {
    const raw = store.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      // First run (nothing persisted): honor the OS-level reduced-motion
      // preference as the initial value of reduceFlashing. The in-app setting
      // still overrides it once the player changes/persists preferences.
      const prefersReduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      return { ...DEFAULT_SETTINGS, reduceFlashing: prefersReduced || DEFAULT_SETTINGS.reduceFlashing };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    // Merge over defaults: unknown / missing keys fall back, extra keys ignored.
    const merged: PersistedSettings = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof PersistedSettings)[]) {
      const v = parsed[key];
      if (v !== undefined && typeof v === typeof DEFAULT_SETTINGS[key]) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (merged as any)[key] = v;
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Persist the whitelisted settings fields. Never throws. */
export function saveSettings(state: PersistedSettings): void {
  const store = safeStorage();
  if (!store) return;
  try {
    const out: Partial<PersistedSettings> = {};
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof PersistedSettings)[]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (out as any)[key] = state[key];
    }
    store.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(out));
  } catch {
    /* storage full / blocked — comfort prefs are non-critical, ignore */
  }
}

/** Extract just the persisted slice from the full store state. */
function persistedSlice(s: SettingsState): PersistedSettings {
  return {
    turnMode: s.turnMode,
    snapAngle: s.snapAngle,
    vignetteOn: s.vignetteOn,
    vignetteIntensity: s.vignetteIntensity,
    heightMode: s.heightMode,
    masterVolume: s.masterVolume,
    sfxVolume: s.sfxVolume,
    hapticsEnabled: s.hapticsEnabled,
    colorblindMode: s.colorblindMode,
    reduceFlashing: s.reduceFlashing,
    assistAim: s.assistAim,
    difficulty: s.difficulty,
    tutorialPending: s.tutorialPending,
    showPerfStats: s.showPerfStats,
  };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// ── Store ─────────────────────────────────────────────────────────────────

export const useSettingsStore = create<SettingsState>((set, get) => {
  /** Apply a partial update then persist the whitelisted slice. */
  const update = (patch: Partial<SettingsState>) => {
    set(patch);
    saveSettings(persistedSlice(get()));
  };

  return {
    ...loadSettings(),

    setTurnMode: (turnMode) => update({ turnMode }),
    setSnapAngle: (snapAngle) => update({ snapAngle }),
    setVignetteOn: (vignetteOn) => update({ vignetteOn }),
    setVignetteIntensity: (v) => update({ vignetteIntensity: clamp01(v) }),
    setHeightMode: (heightMode) => update({ heightMode }),
    setMasterVolume: (v) => update({ masterVolume: clamp01(v) }),
    setSfxVolume: (v) => update({ sfxVolume: clamp01(v) }),
    setHapticsEnabled: (hapticsEnabled) => update({ hapticsEnabled }),
    setColorblindMode: (colorblindMode) => update({ colorblindMode }),
    setReduceFlashing: (reduceFlashing) => update({ reduceFlashing }),
    setAssistAim: (assistAim) => update({ assistAim }),
    setDifficulty: (difficulty) => update({ difficulty }),
    completeTutorial: () => update({ tutorialPending: false }),
    setShowPerfStats: (showPerfStats) => update({ showPerfStats }),
    resetSettings: () => update({ ...DEFAULT_SETTINGS }),
  };
});
