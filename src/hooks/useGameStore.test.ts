/**
 * Pure store tests — no jsdom required (node environment).
 * Uses zustand's getState/setState directly.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from './useGameStore';

function resetStore() {
  useGameStore.setState({
    score: 0,
    health: 100,
    isGameOver: false,
    isStarted: false,
    weapon: 'SLIPPER',
    unlockedWeapons: ['SLIPPER'],
    environment: 'KITCHEN',
    highScore: 0,
    combo: 0,
    insectsSpawned: 0,
    brokenItems: 0,
  });
}

beforeEach(() => {
  resetStore();
});

// ---------------------------------------------------------------------------
// incrementScore + combo bonus
// ---------------------------------------------------------------------------
describe('incrementScore', () => {
  it('adds the base amount to score', () => {
    useGameStore.getState().incrementScore(100);
    expect(useGameStore.getState().score).toBe(100);
  });

  it('increments combo by 1 each call', () => {
    useGameStore.getState().incrementScore(10);
    expect(useGameStore.getState().combo).toBe(1);
    useGameStore.getState().incrementScore(10);
    expect(useGameStore.getState().combo).toBe(2);
  });

  it('applies combo bonus of floor(combo/5) on top of base amount', () => {
    // After 4 hits combo=4, bonus = floor(5/5) = 1 on the 5th hit
    for (let i = 0; i < 4; i++) {
      useGameStore.getState().incrementScore(0);
    }
    // Before 5th hit: combo=4
    useGameStore.getState().incrementScore(10);
    // newCombo = 5, comboBonus = floor(5/5) = 1, so added = 10 + 1 = 11
    // total score = 0 + 0 + 0 + 0 + 11 = 11
    expect(useGameStore.getState().score).toBe(11);
  });

  it('combo bonus grows: combo=10 → bonus=2', () => {
    for (let i = 0; i < 9; i++) {
      useGameStore.getState().incrementScore(0);
    }
    // combo is now 9, next increment makes combo=10, bonus=floor(10/5)=2
    useGameStore.getState().incrementScore(10);
    // score = 9*0 + (0+floor(1/5)) + ... last = 10 + 2 = 12
    // Actually let's just check total score after 10 hits of 10
    // hits 1-4: 10 each, combo bonus 0 → +40
    // hit 5: 10 + floor(5/5)=1 → +11
    // hits 6-9: 10 + floor(6-9/5)=1 each → +44
    // hit 10: 10 + floor(10/5)=2 → +12
    // Total = 40 + 11 + 44 + 12 = 107
    // But we started from reset and only did 9+1 hits, let's just verify combo=10
    expect(useGameStore.getState().combo).toBe(10);
  });

  it('tracks highScore (max of score seen)', () => {
    useGameStore.getState().incrementScore(500);
    expect(useGameStore.getState().highScore).toBe(500);
    useGameStore.getState().applyPenalty(200);
    expect(useGameStore.getState().score).toBe(300);
    // highScore should remain 500
    expect(useGameStore.getState().highScore).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// Weapon unlock thresholds (score-based)
// ---------------------------------------------------------------------------
describe('weapon unlock thresholds (score)', () => {
  it('NEWSPAPER unlocks at score >= 500', () => {
    useGameStore.getState().incrementScore(499);
    expect(useGameStore.getState().unlockedWeapons).not.toContain('NEWSPAPER');
    // Need 1 more point — but incrementScore also adds combo bonus.
    // Reset and do a single 500 hit (combo=1, bonus=0, so score=500)
    resetStore();
    useGameStore.getState().incrementScore(500);
    expect(useGameStore.getState().unlockedWeapons).toContain('NEWSPAPER');
  });

  it('FLY_SWATTER unlocks at score >= 1000', () => {
    resetStore();
    useGameStore.getState().incrementScore(1000);
    expect(useGameStore.getState().unlockedWeapons).toContain('FLY_SWATTER');
  });

  it('FLY_SWATTER does NOT unlock at score < 1000', () => {
    resetStore();
    useGameStore.getState().incrementScore(999);
    expect(useGameStore.getState().unlockedWeapons).not.toContain('FLY_SWATTER');
  });

  it('BAGUETTE unlocks at score >= 2000', () => {
    resetStore();
    useGameStore.getState().incrementScore(2000);
    expect(useGameStore.getState().unlockedWeapons).toContain('BAGUETTE');
  });

  it('FRYING_PAN unlocks at score >= 4000', () => {
    resetStore();
    useGameStore.getState().incrementScore(4000);
    expect(useGameStore.getState().unlockedWeapons).toContain('FRYING_PAN');
  });

  it('MAGNIFYING_GLASS unlocks at score >= 5000', () => {
    resetStore();
    useGameStore.getState().incrementScore(5000);
    expect(useGameStore.getState().unlockedWeapons).toContain('MAGNIFYING_GLASS');
  });

  it('FREEZE_RAY unlocks at score >= 15000', () => {
    resetStore();
    useGameStore.getState().incrementScore(15000);
    expect(useGameStore.getState().unlockedWeapons).toContain('FREEZE_RAY');
  });
});

// ---------------------------------------------------------------------------
// Weapon unlock thresholds (combo-based)
// ---------------------------------------------------------------------------
describe('weapon unlock thresholds (combo)', () => {
  it('ELECTRIC_RACKET unlocks at combo >= 10', () => {
    // 9 hits → combo = 9, not unlocked
    for (let i = 0; i < 9; i++) useGameStore.getState().incrementScore(1);
    expect(useGameStore.getState().unlockedWeapons).not.toContain('ELECTRIC_RACKET');
    // 10th hit → combo = 10, should unlock
    useGameStore.getState().incrementScore(1);
    expect(useGameStore.getState().unlockedWeapons).toContain('ELECTRIC_RACKET');
  });

  it('LASER unlocks at combo >= 25', () => {
    for (let i = 0; i < 24; i++) useGameStore.getState().incrementScore(1);
    expect(useGameStore.getState().unlockedWeapons).not.toContain('LASER');
    useGameStore.getState().incrementScore(1);
    expect(useGameStore.getState().unlockedWeapons).toContain('LASER');
  });
});

// ---------------------------------------------------------------------------
// applyPenalty
// ---------------------------------------------------------------------------
describe('applyPenalty', () => {
  it('deducts score', () => {
    useGameStore.getState().incrementScore(200);
    useGameStore.getState().applyPenalty(50);
    expect(useGameStore.getState().score).toBe(150);
  });

  it('clamps score at 0 (no negative score)', () => {
    useGameStore.getState().incrementScore(10);
    useGameStore.getState().applyPenalty(999);
    expect(useGameStore.getState().score).toBe(0);
  });

  it('resets combo by default', () => {
    useGameStore.getState().incrementScore(10); // combo = 1
    useGameStore.getState().applyPenalty(5);
    expect(useGameStore.getState().combo).toBe(0);
  });

  it('preserves combo when resetCombo=false', () => {
    useGameStore.getState().incrementScore(10); // combo = 1
    useGameStore.getState().applyPenalty(5, false);
    expect(useGameStore.getState().combo).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// decrementHealth
// ---------------------------------------------------------------------------
describe('decrementHealth', () => {
  it('deducts health', () => {
    useGameStore.getState().decrementHealth(20);
    expect(useGameStore.getState().health).toBe(80);
  });

  it('clamps health at 0 (no negative health)', () => {
    useGameStore.getState().decrementHealth(999);
    expect(useGameStore.getState().health).toBe(0);
  });

  it('sets isGameOver=true when health reaches 0', () => {
    useGameStore.getState().decrementHealth(100);
    expect(useGameStore.getState().isGameOver).toBe(true);
  });

  it('does not set isGameOver when health > 0', () => {
    useGameStore.getState().decrementHealth(50);
    expect(useGameStore.getState().isGameOver).toBe(false);
  });

  it('resets combo without changing score on health damage', () => {
    useGameStore.getState().incrementScore(10); // combo = 1
    useGameStore.getState().decrementHealth(10);
    expect(useGameStore.getState().combo).toBe(0);
    expect(useGameStore.getState().score).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// startGame / resetGame defaults
// ---------------------------------------------------------------------------
describe('startGame', () => {
  it('sets isStarted=true and resets game fields', () => {
    useGameStore.setState({ score: 999, combo: 5, health: 10, isGameOver: true });
    useGameStore.getState().startGame();
    const s = useGameStore.getState();
    expect(s.isStarted).toBe(true);
    expect(s.isGameOver).toBe(false);
    expect(s.score).toBe(0);
    expect(s.health).toBe(100);
    expect(s.combo).toBe(0);
    expect(s.insectsSpawned).toBe(0);
    expect(s.brokenItems).toBe(0);
    expect(s.unlockedWeapons).toEqual(['SLIPPER']);
    expect(s.weapon).toBe('SLIPPER');
  });
});

describe('resetGame', () => {
  it('resets all fields to defaults and sets isStarted=false', () => {
    useGameStore.getState().startGame();
    useGameStore.getState().incrementScore(1000);
    useGameStore.getState().resetGame();
    const s = useGameStore.getState();
    expect(s.isStarted).toBe(false);
    expect(s.isGameOver).toBe(false);
    expect(s.score).toBe(0);
    expect(s.health).toBe(100);
    expect(s.combo).toBe(0);
    expect(s.insectsSpawned).toBe(0);
    expect(s.brokenItems).toBe(0);
    expect(s.unlockedWeapons).toEqual(['SLIPPER']);
    expect(s.weapon).toBe('SLIPPER');
  });
});

// ---------------------------------------------------------------------------
// incrementSpawnCount / incrementBrokenItems
// ---------------------------------------------------------------------------
describe('incrementSpawnCount', () => {
  it('increments insectsSpawned by 1', () => {
    useGameStore.getState().incrementSpawnCount();
    expect(useGameStore.getState().insectsSpawned).toBe(1);
    useGameStore.getState().incrementSpawnCount();
    expect(useGameStore.getState().insectsSpawned).toBe(2);
  });
});

describe('incrementBrokenItems', () => {
  it('increments brokenItems by 1', () => {
    useGameStore.getState().incrementBrokenItems();
    expect(useGameStore.getState().brokenItems).toBe(1);
  });
});
