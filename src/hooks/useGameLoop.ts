import { useState, useEffect, useCallback, useRef } from 'react';
import { Vector3 } from 'three';
import { useGameStore, FlyType } from './useGameStore';
import { usePauseStore } from './usePauseStore';
import { emitGameEvent } from './gameEvents';
import { createFly, resolveFlyHit, type FlyData, type FlyHitOutcome } from './flyHit';
import { notifyKillFlyId } from '../components/effects/useVFX';

export interface PotData {
  id: string;
  position: Vector3;
  isBroken: boolean;
}

export interface FlyCollisionTarget {
  id: string;
  position: Vector3;
  positionReady: boolean;
}

/** One authoritative spawn position shared by rendering and collision. */
function createFlySpawnPosition(): Vector3 {
  return new Vector3((Math.random() - 0.5) * 20, Math.random() * 5 + 1, -15 - Math.random() * 10);
}

/** Pick enemy type from the probability ladder based on current wave/score/weapon count. */
export function pickFlyType(
  wave: number,
  score: number,
  weaponCount: number,
  rand: number,
): FlyType {
  if (wave > 5 || weaponCount > 6) {
    if (rand > 0.95) return 'BOSS';
    if (rand > 0.8) return 'GIANT';
    if (rand > 0.6) return 'TANK';
    if (rand > 0.5) return 'WASP';
    if (rand > 0.3) return 'SPEEDY';
    if (rand > 0.2) return 'BUTTERFLY';
    return 'NORMAL';
  }
  if (wave > 2 || score > 1000) {
    if (rand > 0.9) return 'GIANT';
    if (rand > 0.8) return 'WASP';
    if (rand > 0.6) return 'TANK';
    if (rand > 0.4) return 'SPEEDY';
    if (rand > 0.3) return 'BUTTERFLY';
    return 'NORMAL';
  }
  if (wave > 0 || score > 300) {
    if (rand > 0.85) return 'WASP';
    if (rand > 0.7) return 'TANK';
    if (rand > 0.5) return 'SPEEDY';
    if (rand > 0.4) return 'BUTTERFLY';
    return 'NORMAL';
  }
  if (rand > 0.9) return 'BUTTERFLY';
  if (rand > 0.8) return 'SPEEDY';
  return 'NORMAL';
}

/** Compute spawn-interval in ms for the current wave. */
export function spawnDelay(wave: number): number {
  return Math.max(200, 2000 - wave * 150);
}

/**
 * Manages the fly spawn scheduler, fly list, pot list, and per-fly position
 * tracking. Returns everything Game.tsx needs to wire up the 3D scene.
 */
export function useGameLoop() {
  const [flies, setFlies] = useState<FlyData[]>([]);
  const [pots, setPots] = useState<PotData[]>([]);

  const {
    isStarted,
    isGameOver,
    score,
    unlockedWeapons,
    insectsSpawned,
    environment,
    incrementSpawnCount,
    incrementScore,
    applyPenalty,
    unlockWeapon,
    incrementBrokenItems,
  } = useGameStore();

  const spawnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fliesRef = useRef<FlyData[]>([]);
  const flyTargetsRef = useRef<Map<string, FlyCollisionTarget>>(new Map());

  const replaceFlies = useCallback((nextFlies: FlyData[]) => {
    fliesRef.current = nextFlies;
    setFlies(nextFlies);
  }, []);

  const spawnFly = useCallback(() => {
    if (!isStarted || isGameOver) return;

    // VRC.Quest.Functional.2: when the loop is paused (headset removed / session
    // hidden or blurred / tab hidden), do NOT spawn or reschedule. The resume
    // effect below restarts the scheduler when pause clears, so the app does not
    // keep running while hidden.
    if (usePauseStore.getState().isPaused) return;

    const id = Math.random().toString(36).slice(2, 11);
    const wave = Math.floor(insectsSpawned / 10);
    const type = pickFlyType(wave, score, unlockedWeapons.length, Math.random());

    // --- Feel seam: this fly is the first of a new wave (count is pre-increment) ---
    if (insectsSpawned % 10 === 0) {
      emitGameEvent({ type: 'waveStart', wave });
    }
    // --- Feel seam: a BOSS just entered the arena ---
    if (type === 'BOSS') {
      emitGameEvent({ type: 'bossSpawn' });
    }

    flyTargetsRef.current.set(id, {
      id,
      position: createFlySpawnPosition(),
      positionReady: false,
    });
    replaceFlies([...fliesRef.current, createFly(id, type)]);
    incrementSpawnCount();

    spawnTimerRef.current = setTimeout(spawnFly, spawnDelay(wave));
  }, [
    isStarted,
    isGameOver,
    score,
    unlockedWeapons.length,
    insectsSpawned,
    incrementSpawnCount,
    replaceFlies,
  ]);

  // Start / stop the spawn loop
  useEffect(() => {
    if (isStarted && !isGameOver) {
      spawnFly();
      if (environment === 'CHINA_SHOP' && pots.length === 0) {
        setPots([
          { id: 'p1', position: new Vector3(-2, 1.6, -4), isBroken: false },
          { id: 'p2', position: new Vector3(0, 1.6, -4), isBroken: false },
          { id: 'p3', position: new Vector3(2, 1.6, -4), isBroken: false },
          { id: 'p4', position: new Vector3(-2.5, 1.6, -4), isBroken: false },
          { id: 'p5', position: new Vector3(2.5, 1.6, -4), isBroken: false },
        ]);
      }
    } else {
      if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
    }
    return () => {
      if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStarted, isGameOver, environment]);

  // VRC.Quest.Functional.2: pause/resume the spawn scheduler with the pause store.
  // On pause → clear any pending spawn timer (nothing spawns while hidden).
  // On resume → if the game is live, restart the scheduler. spawnFly self-gates
  // on isPaused, so this is race-safe even if it fires mid-transition.
  useEffect(() => {
    const restartIfRunning = (paused: boolean) => {
      if (paused) {
        if (spawnTimerRef.current) {
          clearTimeout(spawnTimerRef.current);
          spawnTimerRef.current = null;
        }
      } else if (isStarted && !isGameOver) {
        if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
        spawnFly();
      }
    };
    return usePauseStore.subscribe((state, prev) => {
      if (state.isPaused !== prev.isPaused) restartIfRunning(state.isPaused);
    });
  }, [isStarted, isGameOver, spawnFly]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
    };
  }, []);

  const removeFly = useCallback(
    (id: string) => {
      replaceFlies(fliesRef.current.filter((f) => f.id !== id));
      flyTargetsRef.current.delete(id);
    },
    [replaceFlies],
    );

  const hitFly = useCallback(
    (id: string): FlyHitOutcome => {
      const result = resolveFlyHit(fliesRef.current, id, useGameStore.getState().unlockedWeapons);
    if (result.outcome.kind === 'ignored') return result.outcome;

    // Commit the fly transition before emitting rewards. A second controller or
    // pointer event in the same frame now observes the updated hit/death state.
    replaceFlies(result.flies);
    if (result.outcome.kind === 'damaged') return result.outcome;

    const { flyType, points, penalty, unlock } = result.outcome;
    notifyKillFlyId(id);
    if (penalty > 0) {
      emitGameEvent({ type: 'flyPenalty', flyType, penalty });
      applyPenalty(penalty, true);
    } else {
      emitGameEvent({ type: 'flyKill', flyType, points, isBoss: flyType === 'BOSS' });
      if (flyType === 'BOSS') emitGameEvent({ type: 'bossKill', points });
      incrementScore(points);
      if (unlock) {
        unlockWeapon(unlock);
        emitGameEvent({ type: 'weaponUnlock', weapon: unlock });
      }
    }

    return result.outcome;
    },
    [applyPenalty, incrementScore, replaceFlies, unlockWeapon],
  );

  const updateFlyPosition = useCallback((id: string, pos: Vector3) => {
    const target = flyTargetsRef.current.get(id);
    if (!target) return;
    target.position.copy(pos);
    target.positionReady = true;
  }, []);

  const getFlyInitialPosition = useCallback(
    (id: string) => flyTargetsRef.current.get(id)?.position,
    [],
  );

  const breakPot = useCallback(
    (id: string) => {
      setPots((prev) =>
        prev.map((p) => {
          if (p.id === id && !p.isBroken) {
            // --- Feel seam: a fragile item shattered ---
            emitGameEvent({ type: 'potBreak' });
            applyPenalty(200, true);
            incrementBrokenItems();
            return { ...p, isBroken: true };
          }
          return p;
        }),
      );
    },
    [applyPenalty, incrementBrokenItems],
  );

  // Derived views consumed by scene components
  const flyData = flies
    .filter((f) => !f.isDead)
    .map((f) => flyTargetsRef.current.get(f.id))
    .filter((target): target is FlyCollisionTarget => target !== undefined);

  const activePots = pots.filter((p) => !p.isBroken);

  return {
    flies,
    activePots,
    flyData,
    hitFly,
    removeFly,
    updateFlyPosition,
    getFlyInitialPosition,
    breakPot,
  };
}
