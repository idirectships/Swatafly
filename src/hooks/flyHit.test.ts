import { describe, expect, it } from 'vitest';
import { createFly, resolveFlyHit } from './flyHit';

describe('resolveFlyHit', () => {
  it('kills a normal fly in one hit and returns its score reward', () => {
    const fly = createFly('normal-1', 'NORMAL');

    const result = resolveFlyHit([fly], fly.id);

    expect(result.outcome).toEqual({
      kind: 'killed',
      flyId: fly.id,
      flyType: 'NORMAL',
      points: 10,
      penalty: 0,
      unlock: null,
    });
    expect(result.flies[0]).toMatchObject({ isDead: true, hitsRemaining: 0 });
  });

  it('does not score a tank until the third hit', () => {
    const first = resolveFlyHit([createFly('tank-1', 'TANK')], 'tank-1');
    const second = resolveFlyHit(first.flies, 'tank-1');
    const third = resolveFlyHit(second.flies, 'tank-1');

    expect(first.outcome).toEqual({
      kind: 'damaged',
      flyId: 'tank-1',
      flyType: 'TANK',
      hitsRemaining: 2,
    });
    expect(second.outcome).toEqual({
      kind: 'damaged',
      flyId: 'tank-1',
      flyType: 'TANK',
      hitsRemaining: 1,
    });
    expect(third.outcome).toMatchObject({ kind: 'killed', points: 50 });
  });

  it('unlocks the Golden Swatter only when the boss is defeated', () => {
    let flies = [createFly('boss-1', 'BOSS')];

    for (let hit = 1; hit < 15; hit += 1) {
      const result = resolveFlyHit(flies, 'boss-1');
      expect(result.outcome.kind).toBe('damaged');
      flies = result.flies;
    }

    const final = resolveFlyHit(flies, 'boss-1');
    expect(final.outcome).toMatchObject({
      kind: 'killed',
      points: 500,
      unlock: 'GOLDEN_SWATTER',
    });
  });

  it('does not request another Golden Swatter unlock after it is already unlocked', () => {
    let flies = [createFly('boss-repeat', 'BOSS')];

    for (let hit = 1; hit < 15; hit += 1) {
      flies = resolveFlyHit(flies, 'boss-repeat', ['GOLDEN_SWATTER']).flies;
    }

    const final = resolveFlyHit(flies, 'boss-repeat', ['GOLDEN_SWATTER']);
    expect(final.outcome).toMatchObject({
      kind: 'killed',
      points: 500,
      unlock: null,
    });
  });

  it('returns the butterfly penalty without a score reward', () => {
    const result = resolveFlyHit([createFly('butterfly-1', 'BUTTERFLY')], 'butterfly-1');

    expect(result.outcome).toMatchObject({
      kind: 'killed',
      points: 0,
      penalty: 100,
      unlock: null,
    });
  });

  it('does nothing for an unknown or already-dead fly', () => {
    const alive = createFly('normal-1', 'NORMAL');
    const original = [alive];
    const missing = resolveFlyHit(original, 'missing');
    const killed = resolveFlyHit(original, alive.id);
    const duplicate = resolveFlyHit(killed.flies, alive.id);

    expect(missing.outcome).toEqual({ kind: 'ignored', reason: 'missing' });
    expect(missing.flies).toBe(original);
    expect(duplicate.outcome).toEqual({ kind: 'ignored', reason: 'already-dead' });
    expect(duplicate.flies).toBe(killed.flies);
  });
});
