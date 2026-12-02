import { create } from 'zustand';
import { emitGameEvent, comboTier } from './gameEvents';

export type WeaponType = 'SLIPPER' | 'NEWSPAPER' | 'FLY_SWATTER' | 'BAGUETTE' | 'ELECTRIC_RACKET' | 'FRYING_PAN' | 'MAGNIFYING_GLASS' | 'LASER' | 'FREEZE_RAY' | 'GOLDEN_SWATTER';
export type EnvironmentType = 'KITCHEN' | 'PICNIC' | 'SPACE' | 'CHINA_SHOP' | 'PASSTHROUGH';
export type FlyType = 'NORMAL' | 'SPEEDY' | 'TANK' | 'GIANT' | 'BOSS' | 'BUTTERFLY' | 'WASP';

interface GameState {
  score: number;
  health: number;
  isGameOver: boolean;
  isStarted: boolean;
  weapon: WeaponType;
  unlockedWeapons: WeaponType[];
  environment: EnvironmentType;
  highScore: number;
  combo: number;
  insectsSpawned: number;
  brokenItems: number;
  
  incrementScore: (amount: number) => void;
  applyPenalty: (amount: number, resetCombo?: boolean) => void;
  decrementHealth: (amount: number) => void;
  setWeapon: (weapon: WeaponType) => void;
  setEnvironment: (env: EnvironmentType) => void;
  resetCombo: () => void;
  startGame: () => void;
  resetGame: () => void;
  unlockWeapon: (weapon: WeaponType) => void;
  incrementSpawnCount: () => void;
  incrementBrokenItems: () => void;
}

export const useGameStore = create<GameState>((set) => ({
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

  incrementScore: (amount) => set((state) => {
    const newCombo = state.combo + 1;
    const comboBonus = Math.floor(newCombo / 5);
    const finalAmount = amount + comboBonus;
    const newScore = state.score + finalAmount;
    
    // Hybrid auto-unlock logic
    const newUnlocked = [...state.unlockedWeapons];
    if (newScore >= 500 && !newUnlocked.includes('NEWSPAPER')) newUnlocked.push('NEWSPAPER');
    if (newScore >= 1000 && !newUnlocked.includes('FLY_SWATTER')) newUnlocked.push('FLY_SWATTER');
    if (newScore >= 2000 && !newUnlocked.includes('BAGUETTE')) newUnlocked.push('BAGUETTE');
    if (newCombo >= 10 && !newUnlocked.includes('ELECTRIC_RACKET')) newUnlocked.push('ELECTRIC_RACKET');
    if (newScore >= 4000 && !newUnlocked.includes('FRYING_PAN')) newUnlocked.push('FRYING_PAN');
    if (newScore >= 5000 && !newUnlocked.includes('MAGNIFYING_GLASS')) newUnlocked.push('MAGNIFYING_GLASS');
    if (newCombo >= 25 && !newUnlocked.includes('LASER')) newUnlocked.push('LASER'); // Flamethrower equivalent
    if (newScore >= 15000 && !newUnlocked.includes('FREEZE_RAY')) newUnlocked.push('FREEZE_RAY');
    // Golden Swatter unlocked via Boss kill (handled externally)

    // --- Feel seam: announce combo advance + any newly unlocked weapons ---
    emitGameEvent({ type: 'combo', combo: newCombo, tier: comboTier(newCombo) });
    if (newUnlocked.length > state.unlockedWeapons.length) {
      for (const w of newUnlocked) {
        if (!state.unlockedWeapons.includes(w)) {
          emitGameEvent({ type: 'weaponUnlock', weapon: w });
        }
      }
    }

    return {
      score: newScore,
      combo: newCombo,
      unlockedWeapons: newUnlocked,
      highScore: Math.max(state.highScore, newScore)
    };
  }),

  applyPenalty: (amount, resetCombo = true) => set((state) => {
    const newScore = Math.max(0, state.score - amount);
    // --- Feel seam: a penalty that clears an active combo is a combo break ---
    if (resetCombo && state.combo > 0) {
      emitGameEvent({ type: 'comboBreak', reason: 'penalty' });
    }
    return {
      score: newScore,
      combo: resetCombo ? 0 : state.combo
    };
  }),

  decrementHealth: (amount) => set((state) => {
    const newHealth = Math.max(0, state.health - amount);
    // --- Feel seam: health loss, combo break (if any), and game over ---
    emitGameEvent({ type: 'healthLoss', amount, health: newHealth });
    if (state.combo > 0) {
      emitGameEvent({ type: 'comboBreak', reason: 'damage' });
    }
    if (newHealth <= 0 && !state.isGameOver) {
      emitGameEvent({ type: 'gameOver', score: state.score });
    }
    return {
      health: newHealth,
      combo: 0,
      isGameOver: newHealth <= 0
    };
  }),

  setWeapon: (weapon) => {
    emitGameEvent({ type: 'weaponSwitch', weapon });
    set({ weapon });
  },
  setEnvironment: (environment) => set({ environment }),
  resetCombo: () => set({ combo: 0 }),
  unlockWeapon: (weapon) => set((state) => ({ 
    unlockedWeapons: state.unlockedWeapons.includes(weapon) ? state.unlockedWeapons : [...state.unlockedWeapons, weapon] 
  })),
  
  startGame: () => {
    emitGameEvent({ type: 'gameStart' });
    set({ isStarted: true, isGameOver: false, score: 0, health: 100, combo: 0, insectsSpawned: 0, brokenItems: 0, unlockedWeapons: ['SLIPPER'], weapon: 'SLIPPER' });
  },
  
  resetGame: () => set({ 
    score: 0, 
    health: 100, 
    isGameOver: false, 
    isStarted: false,
    weapon: 'SLIPPER',
    unlockedWeapons: ['SLIPPER'],
    combo: 0,
    insectsSpawned: 0,
    brokenItems: 0
  }),

  incrementSpawnCount: () => set((state) => ({ insectsSpawned: state.insectsSpawned + 1 })),
  incrementBrokenItems: () => set((state) => ({ brokenItems: state.brokenItems + 1 })),
}));
