import type { FlyType, WeaponType } from './useGameStore';

export interface FlyData {
  id: string;
  type: FlyType;
  isDead: boolean;
  hitsRemaining: number;
}

export type FlyHitOutcome =
  | { kind: 'ignored'; reason: 'missing' | 'already-dead' }
  | { kind: 'damaged'; flyId: string; flyType: FlyType; hitsRemaining: number }
  | {
      kind: 'killed';
      flyId: string;
      flyType: FlyType;
      points: number;
      penalty: number;
      unlock: WeaponType | null;
    };

export interface FlyHitResult {
  flies: FlyData[];
  outcome: FlyHitOutcome;
}

const FLY_HIT_POINTS: Record<FlyType, number> = {
  NORMAL: 1,
  SPEEDY: 1,
  TANK: 3,
  GIANT: 5,
  BOSS: 15,
  BUTTERFLY: 1,
  WASP: 2,
};

const FLY_SCORE: Record<FlyType, number> = {
  NORMAL: 10,
  SPEEDY: 30,
  TANK: 50,
  GIANT: 100,
  BOSS: 500,
  BUTTERFLY: 0,
  WASP: 40,
};

export function createFly(id: string, type: FlyType): FlyData {
  return {
    id,
    type,
    isDead: false,
    hitsRemaining: FLY_HIT_POINTS[type],
  };
}

/**
 * Apply exactly one hit to exactly one live fly.
 *
 * This function changes no game store and emits no effects. Callers can commit
 * the returned fly list first, then apply the returned outcome once. Keeping
 * this transition pure prevents React updater replays from awarding duplicate
 * score or unlocks.
 */
export function resolveFlyHit(
  flies: FlyData[],
  flyId: string,
  unlockedWeapons: readonly WeaponType[] = [],
): FlyHitResult {
  const index = flies.findIndex((fly) => fly.id === flyId);
  if (index < 0) {
    return { flies, outcome: { kind: 'ignored', reason: 'missing' } };
  }

  const fly = flies[index];
  if (fly.isDead) {
    return { flies, outcome: { kind: 'ignored', reason: 'already-dead' } };
  }

  const hitsRemaining = Math.max(0, fly.hitsRemaining - 1);
  const nextFly: FlyData = {
    ...fly,
    isDead: hitsRemaining === 0,
    hitsRemaining,
  };
  const nextFlies = flies.slice();
  nextFlies[index] = nextFly;

  if (hitsRemaining > 0) {
    return {
      flies: nextFlies,
      outcome: {
        kind: 'damaged',
        flyId,
        flyType: fly.type,
        hitsRemaining,
      },
    };
  }

  return {
    flies: nextFlies,
    outcome: {
      kind: 'killed',
      flyId,
      flyType: fly.type,
      points: FLY_SCORE[fly.type],
      penalty: fly.type === 'BUTTERFLY' ? 100 : 0,
      unlock:
        fly.type === 'BOSS' && !unlockedWeapons.includes('GOLDEN_SWATTER')
          ? 'GOLDEN_SWATTER'
          : null,
    },
  };
}
