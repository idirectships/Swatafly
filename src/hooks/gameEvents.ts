/**
 * gameEvents — minimal typed event bus (the M1 "feel" seam).
 *
 * WHY THIS EXISTS
 * ---------------
 * Game state lives in the Zustand store (useGameStore) and gameplay reactions
 * happen as state mutations + callback invocations. That is the right shape for
 * RULES, but it gives the audio / haptics / VFX layers nowhere clean to hook —
 * they would otherwise have to diff store snapshots (which loses *what* happened,
 * e.g. which fly type was killed) or patch every component.
 *
 * This module is a tiny, allocation-light, synchronous pub/sub bus. Gameplay
 * code calls `emitGameEvent(...)` at the exact moment a thing happens; the
 * feel layers `subscribeGameEvent(...)` and react. The bus carries NO game
 * rules — it only announces facts. Removing all subscribers changes nothing
 * about gameplay.
 *
 * PERFORMANCE CONTRACT (Quest @ 72 FPS)
 * -------------------------------------
 * - `emit` does zero allocation beyond the event object the caller passes.
 * - Listeners are stored in a Set per type; iteration is over a snapshot-free
 *   Set (listeners must not add/remove during their own dispatch).
 * - Handlers MUST be cheap and fire-and-forget. Do NOT do per-frame emits from
 *   useFrame for continuous states — emit only on discrete transitions
 *   (a kill, a combo tier change, a wave start). Continuous "swing" feedback,
 *   if added, should be rate-limited by the emitter, not the bus.
 */

import type { FlyType, WeaponType } from './useGameStore';

/** Discrete, feel-relevant moments. Add new members here as the game grows. */
export type GameEvent =
  /** A fly was struck and killed (non-penalty). `points` is the score awarded. */
  | { type: 'flyKill'; flyType: FlyType; points: number; isBoss: boolean }
  /** A penalty fly (BUTTERFLY) was struck — bad hit. */
  | { type: 'flyPenalty'; flyType: FlyType; penalty: number }
  /** Combo counter advanced to `combo`. `tier` is the milestone band (see comboTier). */
  | { type: 'combo'; combo: number; tier: number }
  /** Combo was reset to 0. `reason` distinguishes the cause for differentiated feel. */
  | { type: 'comboBreak'; reason: 'damage' | 'penalty' }
  /** Player took health damage. `amount` lost, `health` remaining after. */
  | { type: 'healthLoss'; amount: number; health: number }
  /** A new weapon became available. */
  | { type: 'weaponUnlock'; weapon: WeaponType }
  /** Active weapon changed (HUD / controller switch). */
  | { type: 'weaponSwitch'; weapon: WeaponType }
  /**
   * A weapon "swing"/contact occurred (controller-vs-fly collision frame).
   * NOTE: collision is detected continuously in useFrame; the EMITTER is
   * responsible for de-duping so this fires once per swing, not per frame.
   */
  | { type: 'weaponSwing'; weapon: WeaponType }
  /** A new wave began. `wave` is 0-indexed (wave 0 = first 10 insects). */
  | { type: 'waveStart'; wave: number }
  /** A BOSS fly spawned. */
  | { type: 'bossSpawn' }
  /** A BOSS fly was killed. */
  | { type: 'bossKill'; points: number }
  /** A breakable item (CHINA_SHOP pot) shattered. */
  | { type: 'potBreak' }
  /** Run ended (health hit 0). `score` is the final score. */
  | { type: 'gameOver'; score: number }
  /** A run started. */
  | { type: 'gameStart' };

export type GameEventType = GameEvent['type'];

type Handler = (event: GameEvent) => void;

/** Per-type listener registry. Lazily created. */
const listeners = new Map<GameEventType, Set<Handler>>();
/** Listeners that want every event (e.g. a debug logger). */
const wildcard = new Set<Handler>();

/**
 * Subscribe to a single event type. Returns an unsubscribe function.
 * Pass '*' to receive every event.
 */
export function subscribeGameEvent(
  type: GameEventType | '*',
  handler: Handler
): () => void {
  if (type === '*') {
    wildcard.add(handler);
    return () => wildcard.delete(handler);
  }
  let set = listeners.get(type);
  if (!set) {
    set = new Set();
    listeners.set(type, set);
  }
  set.add(handler);
  return () => set!.delete(handler);
}

/**
 * Emit an event synchronously. Handlers are called in registration order.
 * A throwing handler is isolated so one bad listener cannot break gameplay
 * or sibling feel layers.
 */
export function emitGameEvent(event: GameEvent): void {
  const set = listeners.get(event.type);
  if (set) {
    for (const handler of set) {
      try {
        handler(event);
      } catch (err) {
        // Feel is non-critical: never let an audio/haptic/vfx error reach gameplay.
        console.error('[gameEvents] handler error', event.type, err);
      }
    }
  }
  if (wildcard.size) {
    for (const handler of wildcard) {
      try {
        handler(event);
      } catch (err) {
        console.error('[gameEvents] wildcard handler error', event.type, err);
      }
    }
  }
}

/** Remove ALL listeners. Test/teardown helper — not used in gameplay. */
export function clearGameEventListeners(): void {
  listeners.clear();
  wildcard.clear();
}

/**
 * Map a raw combo count to a milestone tier so the feel layers can escalate
 * pitch / intensity / VFX without re-deriving thresholds. Mirrors the unlock
 * milestones in useGameStore (combo 10 → racket, combo 25 → laser).
 *   0: combo  1-4   (warming up)
 *   1: combo  5-9   (first combo bonus kicks in at 5)
 *   2: combo 10-24  (ELECTRIC_RACKET tier)
 *   3: combo 25+    (LASER tier — max)
 */
export function comboTier(combo: number): number {
  if (combo >= 25) return 3;
  if (combo >= 10) return 2;
  if (combo >= 5) return 1;
  return 0;
}
