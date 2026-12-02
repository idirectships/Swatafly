/**
 * useVFX — central VFX coordinator hook.
 *
 * Responsibilities:
 *  1. Track the current combo tier from game events (no Zustand subscription —
 *     we want to react to tier CHANGES rather than polling, to avoid render overhead).
 *  2. Wire flyKill / flyPenalty / bossKill / potBreak events to burst spawns
 *     by looking up the fly's last-known world position from a position registry.
 *  3. Expose `registerFlyPosition` so Fly.tsx can report its world position each frame.
 *
 * Why a position registry instead of passing position through events?
 *  The event bus is a one-way "fact" bus (no position in the event payload).
 *  The VFX layer maintains a simple id→Vector3 map; Fly.tsx calls
 *  `registerFlyPosition(id, pos)` each frame (already calling onUpdatePosition
 *  for the game loop — VFX just taps the same data). The registry is separate
 *  from the game-loop's flyPositionsRef so VFX can be removed without coupling.
 *
 * Performance: the registry uses a Map<string, {x,y,z}> with plain object
 * values — no Vector3 allocation per update, just field writes.
 */

import { useEffect, useRef, useCallback } from 'react';
import { subscribeGameEvent } from '../../hooks/gameEvents';
import { spawnKillBurst, spawnColorBurst } from './KillParticles';

// ---------------------------------------------------------------------------
// Module-level position registry — shared across all Fly instances
// ---------------------------------------------------------------------------
interface Pos3 { x: number; y: number; z: number }

const _flyPositions = new Map<string, Pos3>();

/**
 * Called by Fly.tsx each frame to keep position fresh.
 * Uses plain object with field mutations to avoid per-frame allocation.
 */
export function registerFlyPosition(id: string, x: number, y: number, z: number): void {
  let rec = _flyPositions.get(id);
  if (!rec) {
    rec = { x, y, z };
    _flyPositions.set(id, rec);
  } else {
    rec.x = x; rec.y = y; rec.z = z;
  }
}

/** Remove fly from registry on kill/remove. */
export function unregisterFlyPosition(id: string): void {
  _flyPositions.delete(id);
}

/** Look up last-known position (fallback to world origin if unknown). */
function lookupPos(id: string): Pos3 {
  return _flyPositions.get(id) ?? { x: 0, y: 1.5, z: -2 };
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------
export function useVFX() {
  // Track combo tier without Zustand — subscribe to 'combo' events
  const tierRef = useRef(0);
  const lastFlyIdRef = useRef<string>('');

  // We also need the flyId that was just killed to look up its position.
  // flyKill events don't carry an id (the bus carries facts about FlyType, not
  // the entity id). We intercept via a thin bridge: Fly.tsx will call
  // `setKillFlyId(id)` just before emitting flyKill so we can correlate.
  // This is implemented via a module-level setter below.

  useEffect(() => {
    const unsubs: (() => void)[] = [];

    unsubs.push(subscribeGameEvent('combo', (ev) => {
      if (ev.type !== 'combo') return;
      tierRef.current = ev.tier;
    }));

    unsubs.push(subscribeGameEvent('comboBreak', () => {
      tierRef.current = 0;
    }));

    unsubs.push(subscribeGameEvent('flyKill', (ev) => {
      if (ev.type !== 'flyKill') return;
      const id = lastFlyIdRef.current;
      const pos = lookupPos(id);
      spawnKillBurst(pos.x, pos.y, pos.z, ev.flyType, tierRef.current);
    }));

    unsubs.push(subscribeGameEvent('flyPenalty', () => {
      const id = lastFlyIdRef.current;
      const pos = lookupPos(id);
      // Blue puff for butterfly penalty
      spawnColorBurst(pos.x, pos.y, pos.z, '#3498db', 8, 2.0, 0.20, 0.03);
    }));

    unsubs.push(subscribeGameEvent('bossKill', (ev) => {
      if (ev.type !== 'bossKill') return;
      const id = lastFlyIdRef.current;
      const pos = lookupPos(id);
      // Golden shockwave ring burst on top of the normal BOSS burst (already
      // spawned by flyKill above). Add a golden secondary ring.
      spawnColorBurst(pos.x, pos.y, pos.z, '#ffd700', 24, 4.5, 0.5, 0.05);
    }));

    unsubs.push(subscribeGameEvent('potBreak', () => {
      // Pot position not tracked — spawn at a fixed table-height position
      // (good enough for the white shard burst cue)
      spawnColorBurst(0, 1.6, -4, '#dfe6e9', 18, 2.8, 0.5, 0.04);
    }));

    return () => unsubs.forEach(u => u());
  }, []);

  /**
   * Called by Fly.tsx immediately before emitting flyKill/flyPenalty so that
   * the position registry lookup finds the correct fly.
   */
  const setKillFlyId = useCallback((id: string) => {
    lastFlyIdRef.current = id;
  }, []);

  return { setKillFlyId };
}

// ---------------------------------------------------------------------------
// Exported module-level setter for synchronous pre-event correlation
// (used by Fly.tsx before emitGameEvent)
// ---------------------------------------------------------------------------
let _globalSetKillId: ((id: string) => void) | null = null;

export function _bindKillIdSetter(fn: (id: string) => void) {
  _globalSetKillId = fn;
}

export function notifyKillFlyId(id: string) {
  _globalSetKillId?.(id);
}
