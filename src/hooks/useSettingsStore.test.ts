/**
 * Pure settings-store + pause-store tests (node environment, no jsdom).
 *
 * localStorage does not exist in the node test runner — these tests assert the
 * store works with the guarded storage fallback (defaults in, persistence
 * no-ops) AND that the persistence SHAPE is correct when a storage is present
 * (we inject a tiny in-memory polyfill for those cases).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mesh, Vector3 } from 'three';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  loadSettings,
  saveSettings,
  useSettingsStore,
  type PersistedSettings,
} from './useSettingsStore';
import { usePauseStore } from './usePauseStore';
import { stepFly, type FlyStepDeps } from '../components/Fly';

// ── In-memory localStorage polyfill for persistence-shape tests ───────────────
class MemStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
  key(i: number) {
    return Array.from(this.m.keys())[i] ?? null;
  }
}

function installStorage(): MemStorage {
  const mem = new MemStorage();
  (globalThis as unknown as { localStorage: Storage }).localStorage =
    mem as unknown as Storage;
  return mem;
}

function uninstallStorage() {
  delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
}

function resetSettingsStore() {
  useSettingsStore.setState({ ...DEFAULT_SETTINGS });
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------
describe('settings defaults', () => {
  beforeEach(resetSettingsStore);

  it('exposes comfort-forward defaults', () => {
    const s = useSettingsStore.getState();
    expect(s.turnMode).toBe('snap');
    expect(s.snapAngle).toBe(30);
    expect(s.vignetteOn).toBe(true);
    expect(s.vignetteIntensity).toBe(0.5);
    expect(s.heightMode).toBe('standing');
  });

  it('exposes audio + haptics defaults', () => {
    const s = useSettingsStore.getState();
    expect(s.masterVolume).toBe(0.8);
    expect(s.sfxVolume).toBe(1.0);
    expect(s.hapticsEnabled).toBe(true);
  });

  it('exposes accessibility defaults', () => {
    const s = useSettingsStore.getState();
    expect(s.colorblindMode).toBe(false);
    expect(s.reduceFlashing).toBe(false);
    expect(s.assistAim).toBe('off');
    expect(s.difficulty).toBe('normal');
  });

  it('marks the first-run tutorial as pending by default', () => {
    expect(useSettingsStore.getState().tutorialPending).toBe(true);
  });

  it('keeps the M4 perf overlay OFF by default', () => {
    expect(useSettingsStore.getState().showPerfStats).toBe(false);
  });

  it('DEFAULT_SETTINGS contains exactly the persisted keys', () => {
    const keys = Object.keys(DEFAULT_SETTINGS).sort();
    expect(keys).toEqual(
      [
        'assistAim',
        'colorblindMode',
        'difficulty',
        'hapticsEnabled',
        'heightMode',
        'masterVolume',
        'reduceFlashing',
        'sfxVolume',
        'showPerfStats',
        'snapAngle',
        'turnMode',
        'tutorialPending',
        'vignetteIntensity',
        'vignetteOn',
      ].sort()
    );
  });
});

// ---------------------------------------------------------------------------
// Setters + clamping
// ---------------------------------------------------------------------------
describe('settings setters', () => {
  beforeEach(resetSettingsStore);

  it('updates turnMode and snapAngle', () => {
    useSettingsStore.getState().setTurnMode('smooth');
    useSettingsStore.getState().setSnapAngle(45);
    expect(useSettingsStore.getState().turnMode).toBe('smooth');
    expect(useSettingsStore.getState().snapAngle).toBe(45);
  });

  it('clamps volumes to [0,1]', () => {
    useSettingsStore.getState().setMasterVolume(5);
    expect(useSettingsStore.getState().masterVolume).toBe(1);
    useSettingsStore.getState().setSfxVolume(-3);
    expect(useSettingsStore.getState().sfxVolume).toBe(0);
  });

  it('clamps vignetteIntensity to [0,1]', () => {
    useSettingsStore.getState().setVignetteIntensity(2);
    expect(useSettingsStore.getState().vignetteIntensity).toBe(1);
  });

  it('toggles accessibility flags', () => {
    useSettingsStore.getState().setColorblindMode(true);
    useSettingsStore.getState().setReduceFlashing(true);
    useSettingsStore.getState().setAssistAim('strong');
    useSettingsStore.getState().setDifficulty('easy');
    const s = useSettingsStore.getState();
    expect(s.colorblindMode).toBe(true);
    expect(s.reduceFlashing).toBe(true);
    expect(s.assistAim).toBe('strong');
    expect(s.difficulty).toBe('easy');
  });

  it('completeTutorial clears the pending flag', () => {
    useSettingsStore.getState().completeTutorial();
    expect(useSettingsStore.getState().tutorialPending).toBe(false);
  });

  it('setShowPerfStats toggles the perf overlay flag', () => {
    expect(useSettingsStore.getState().showPerfStats).toBe(false);
    useSettingsStore.getState().setShowPerfStats(true);
    expect(useSettingsStore.getState().showPerfStats).toBe(true);
    useSettingsStore.getState().setShowPerfStats(false);
    expect(useSettingsStore.getState().showPerfStats).toBe(false);
  });

  it('resetSettings restores defaults', () => {
    useSettingsStore.getState().setTurnMode('smooth');
    useSettingsStore.getState().setMasterVolume(0.1);
    useSettingsStore.getState().resetSettings();
    const s = useSettingsStore.getState();
    expect(s.turnMode).toBe('snap');
    expect(s.masterVolume).toBe(0.8);
  });
});

// ---------------------------------------------------------------------------
// Persistence (guarded — works with and without storage)
// ---------------------------------------------------------------------------
describe('settings persistence shape', () => {
  afterEach(uninstallStorage);

  it('loadSettings returns defaults when no storage is present', () => {
    uninstallStorage();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('saveSettings is a no-op (no throw) when no storage is present', () => {
    uninstallStorage();
    expect(() => saveSettings({ ...DEFAULT_SETTINGS })).not.toThrow();
  });

  it('round-trips the whitelisted slice through storage', () => {
    const mem = installStorage();
    const custom: PersistedSettings = {
      ...DEFAULT_SETTINGS,
      turnMode: 'smooth',
      snapAngle: 45,
      vignetteOn: false,
      vignetteIntensity: 0.25,
      heightMode: 'seated',
      masterVolume: 0.3,
      sfxVolume: 0.6,
      hapticsEnabled: false,
      colorblindMode: true,
      reduceFlashing: true,
      assistAim: 'light',
      difficulty: 'hard',
      tutorialPending: false,
      showPerfStats: true,
    };
    saveSettings(custom);

    const rawWritten = mem.getItem(SETTINGS_STORAGE_KEY);
    expect(rawWritten).not.toBeNull();
    const written = JSON.parse(rawWritten!);
    // Only the whitelisted keys are persisted — no setters / extras leak.
    expect(Object.keys(written).sort()).toEqual(
      Object.keys(DEFAULT_SETTINGS).sort()
    );
    expect(loadSettings()).toEqual(custom);
  });

  it('merges partial / unknown stored data over defaults', () => {
    const mem = installStorage();
    mem.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ turnMode: 'smooth', bogusKey: 123, snapAngle: 'nope' })
    );
    const loaded = loadSettings();
    expect(loaded.turnMode).toBe('smooth'); // valid override applied
    expect(loaded.snapAngle).toBe(DEFAULT_SETTINGS.snapAngle); // wrong type → default
    expect('bogusKey' in loaded).toBe(false); // unknown key dropped
  });

  it('returns defaults on corrupt JSON without throwing', () => {
    const mem = installStorage();
    mem.setItem(SETTINGS_STORAGE_KEY, '{not valid json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

// ---------------------------------------------------------------------------
// Pause seam
// ---------------------------------------------------------------------------
describe('pause store', () => {
  beforeEach(() => {
    usePauseStore.setState({ isPaused: false, pauseReason: null });
  });

  it('starts unpaused', () => {
    expect(usePauseStore.getState().isPaused).toBe(false);
    expect(usePauseStore.getState().pauseReason).toBeNull();
  });

  it('pause() sets isPaused and a reason (manual default)', () => {
    usePauseStore.getState().pause();
    expect(usePauseStore.getState().isPaused).toBe(true);
    expect(usePauseStore.getState().pauseReason).toBe('manual');
  });

  it('pause(reason) records the visibility reason', () => {
    usePauseStore.getState().pause('visibility');
    expect(usePauseStore.getState().pauseReason).toBe('visibility');
  });

  it('resume() clears pause and reason', () => {
    usePauseStore.getState().pause('blur');
    usePauseStore.getState().resume();
    expect(usePauseStore.getState().isPaused).toBe(false);
    expect(usePauseStore.getState().pauseReason).toBeNull();
  });

  it('pause() is idempotent — does not overwrite the first reason', () => {
    usePauseStore.getState().pause('visibility');
    usePauseStore.getState().pause('manual');
    expect(usePauseStore.getState().pauseReason).toBe('visibility');
  });

  it('togglePause flips between paused and running', () => {
    usePauseStore.getState().togglePause();
    expect(usePauseStore.getState().isPaused).toBe(true);
    expect(usePauseStore.getState().pauseReason).toBe('manual');
    usePauseStore.getState().togglePause();
    expect(usePauseStore.getState().isPaused).toBe(false);
    expect(usePauseStore.getState().pauseReason).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// VRC.Quest.Functional.2 — the LOOP actually halts while paused.
//
// These are NOT vacuous flag tests. They drive the real per-frame simulation
// (stepFly, the exact function Fly.tsx's useFrame calls) and assert the
// OBSERVABLE behavior the VRC requires: while usePauseStore.isPaused is true,
// a fly does NOT move and decrementHealth() is NEVER called — even when the fly
// is sitting on top of the player. When unpaused, the same frame DOES advance
// and DOES damage the player. If the pause gate is removed from stepFly, the
// "no movement / no damage while paused" assertions fail.
// ---------------------------------------------------------------------------
describe('VRC.Functional.2: stepFly freezes the sim while paused', () => {
  beforeEach(() => {
    usePauseStore.setState({ isPaused: false, pauseReason: null });
  });

  /** Build a stepFly deps bundle with a mock mesh + spy callbacks. */
  function makeDeps(overrides: Partial<FlyStepDeps> = {}): {
    deps: FlyStepDeps;
    decrementHealth: ReturnType<typeof vi.fn>;
    onUpdatePosition: ReturnType<typeof vi.fn>;
    onRemove: ReturnType<typeof vi.fn>;
    mesh: Mesh;
  } {
    const mesh = new Mesh();
    // Place the fly far from the player so a single moving frame is a clear,
    // non-damaging displacement (player target is (0,1.5,0)).
    mesh.position.set(0, 5, -10);
    const decrementHealth = vi.fn();
    const onUpdatePosition = vi.fn();
    const onRemove = vi.fn();
    const deps: FlyStepDeps = {
      meshRef: { current: mesh },
      delta: 0.016,
      elapsedTime: 1,
      isDead: false,
      type: 'NORMAL',
      id: 'test-fly',
      speed: 1.5,
      speedMultiplier: 1,
      _dir: new Vector3(),
      velocity: new Vector3(),
      target: new Vector3(0, 1.5, 0),
      decrementHealth,
      onUpdatePosition,
      onRemove,
      ...overrides,
    };
    return { deps, decrementHealth, onUpdatePosition, onRemove, mesh };
  }

  it('does NOT advance the fly position while paused', () => {
    const { deps, mesh } = makeDeps();
    const before = mesh.position.clone();

    usePauseStore.getState().pause('visibility');
    const advanced = stepFly(deps);

    expect(advanced).toBe(false); // frame was a no-op
    expect(mesh.position.equals(before)).toBe(true); // zero movement
  });

  it('DOES advance the fly position while running', () => {
    const { deps, mesh } = makeDeps();
    const before = mesh.position.clone();

    // running (default unpaused)
    const advanced = stepFly(deps);

    expect(advanced).toBe(true);
    expect(mesh.position.equals(before)).toBe(false); // moved toward player
  });

  it('does NOT damage the player while paused — even when the fly is on top of them', () => {
    // Fly sitting AT the player (distance 0 < 0.8 trigger). Unpaused this would
    // immediately call decrementHealth; paused it must not.
    const { deps, decrementHealth, onRemove, mesh } = makeDeps({ type: 'WASP' });
    mesh.position.set(0, 1.5, 0);

    usePauseStore.getState().pause('visibility');
    const advanced = stepFly(deps);

    expect(advanced).toBe(false);
    expect(decrementHealth).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('DOES damage the player while running when the fly reaches them', () => {
    const { deps, decrementHealth, mesh } = makeDeps({ type: 'WASP' });
    mesh.position.set(0, 1.5, 0); // on top of the player → triggers damage

    stepFly(deps);

    expect(decrementHealth).toHaveBeenCalledTimes(1);
    expect(decrementHealth).toHaveBeenCalledWith(20); // WASP damage
  });

  it('death-fall animation also freezes while paused', () => {
    const { deps, mesh } = makeDeps({ isDead: true });
    const beforeY = mesh.position.y;

    usePauseStore.getState().pause('blur');
    const advanced = stepFly(deps);

    expect(advanced).toBe(false);
    expect(mesh.position.y).toBe(beforeY); // no fall progressed
  });
});
