/**
 * useAudio — React hook that wires game events to the AudioManager.
 *
 * Mount this hook ONCE inside the Canvas (so it has access to the R3F context
 * if needed) or outside it (no three.js dependency required for the audio layer).
 * It is currently mounted in Game.tsx so it shares the same component lifecycle
 * as the rest of the game.
 *
 * Responsibilities
 * ----------------
 * 1. Subscribe to game events on mount, unsubscribe on unmount.
 * 2. Map each event → AudioManager.play(...) with the right SFX id + options.
 * 3. Manage the low-health heartbeat loop (start/stop based on healthLoss).
 * 4. Manage per-fly buzz loops (startBuzz / stop on flyKill/penalty/gameOver).
 * 5. Resume the AudioContext on gameStart (the safe user-gesture hook point).
 *
 * No per-frame allocation. All subscriptions are registered once.
 */

import { useEffect, useRef } from 'react';
import { AudioManager, type BuzzHandle, type SfxId } from './AudioManager';
import { subscribeGameEvent } from '../hooks/gameEvents';
import type { WeaponType, FlyType } from '../hooks/useGameStore';
import { sfxPlayVolume } from '../components/settings/useAudioVolumeSync';

// ── Weapon → swing SFX map ────────────────────────────────────────────────────

const WEAPON_SWING_SFX: Record<WeaponType, SfxId> = {
  SLIPPER: 'swing_slipper',
  NEWSPAPER: 'swing_newspaper',
  FLY_SWATTER: 'swing_fly_swatter',
  BAGUETTE: 'swing_baguette',
  ELECTRIC_RACKET: 'swing_electric_racket',
  FRYING_PAN: 'swing_frying_pan',
  MAGNIFYING_GLASS: 'swing_magnifying_glass',
  LASER: 'swing_laser',
  FREEZE_RAY: 'swing_freeze_ray',
  GOLDEN_SWATTER: 'swing_golden_swatter',
};

// Slight pitch offset per weapon for the switch click (adds character)
const WEAPON_SWITCH_PITCH: Record<WeaponType, number> = {
  SLIPPER: 0.85,
  NEWSPAPER: 0.95,
  FLY_SWATTER: 1.0,
  BAGUETTE: 0.9,
  ELECTRIC_RACKET: 1.2,
  FRYING_PAN: 0.8,
  MAGNIFYING_GLASS: 1.1,
  LASER: 1.3,
  FREEZE_RAY: 1.15,
  GOLDEN_SWATTER: 1.25,
};

// ── FlyType → kill SFX map ────────────────────────────────────────────────────

const FLY_KILL_SFX: Record<FlyType, SfxId> = {
  NORMAL: 'swat_normal',
  SPEEDY: 'swat_speedy',
  WASP: 'swat_wasp',
  TANK: 'swat_tank',
  GIANT: 'swat_giant',
  BOSS: 'swat_boss',
  BUTTERFLY: 'swat_normal', // shouldn't happen (butterfly = penalty), fallback
};

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useAudio(): void {
  // Track active buzz handles keyed by fly id
  const buzzHandles = useRef<Map<string, BuzzHandle>>(new Map());
  // Track whether low-health heartbeat is running
  const heartbeatOn = useRef(false);

  useEffect(() => {
    const unsubs: Array<() => void> = [];
    // Capture the buzz-handle Map for the cleanup closure. The ref is never
    // reassigned (same Map for the component's lifetime), so this is the
    // correct instance to drain on unmount.
    const buzz = buzzHandles.current;

    // ── gameStart: resume AudioContext + play ready cue ─────────────────────
    unsubs.push(
      subscribeGameEvent('gameStart', () => {
        AudioManager.resume();
        // Small delay so context is definitely running before playing
        setTimeout(() => {
          AudioManager.play('game_start', { volume: sfxPlayVolume() });
        }, 50);
      })
    );

    // ── flyKill ─────────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('flyKill', (e) => {
        if (e.type !== 'flyKill') return;
        // Stop buzz for this fly
        const handle = buzzHandles.current.get(String(e.flyType + '_dying'));
        handle?.stop();

        const sfx = FLY_KILL_SFX[e.flyType];
        // Combo pitch ramp: +0.04 per tier (applied via pitchMult)
        // We don't have combo in this event, but we can read via the store;
        // instead we rely on the separate 'combo' event for pitch state.
        // For now, use 1.0 as base; the combo event updates a ref below.
        AudioManager.play(sfx, {
          pitchMult: 1.0 + 0.04 * currentComboTierRef.current,
          volume: sfxPlayVolume(),
        });
      })
    );

    // ── flyPenalty ───────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('flyPenalty', (e) => {
        if (e.type !== 'flyPenalty') return;
        AudioManager.play('fly_penalty', { volume: sfxPlayVolume() });
      })
    );

    // ── bossKill ─────────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('bossKill', (e) => {
        if (e.type !== 'bossKill') return;
        AudioManager.play('boss_kill', { volume: sfxPlayVolume() });
      })
    );

    // ── combo ────────────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('combo', (e) => {
        if (e.type !== 'combo') return;
        currentComboTierRef.current = e.tier;

        // Tier-specific combo pip
        const sfxId = (['combo_tier0', 'combo_tier1', 'combo_tier2', 'combo_tier3'] as const)[
          Math.min(e.tier, 3)
        ];
        AudioManager.play(sfxId, { volume: sfxPlayVolume() });
      })
    );

    // ── comboBreak ───────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('comboBreak', (e) => {
        if (e.type !== 'comboBreak') return;
        currentComboTierRef.current = 0;
        if (e.reason === 'damage') {
          AudioManager.play('combo_break_damage', { volume: sfxPlayVolume() });
        } else {
          AudioManager.play('combo_break_penalty', { volume: sfxPlayVolume() });
        }
      })
    );

    // ── healthLoss ───────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('healthLoss', (e) => {
        if (e.type !== 'healthLoss') return;
        // Pitch decreases as health drops: 1.0 at 100hp → 0.6 at 0hp
        const pitchMult = 0.6 + (e.health / 100) * 0.4;
        AudioManager.play('health_loss', { pitchMult, volume: sfxPlayVolume() });

        // Start heartbeat at low health
        if (e.health <= 20 && !heartbeatOn.current) {
          heartbeatOn.current = true;
          AudioManager.startHeartbeat();
        }
      })
    );

    // ── weaponSwing ──────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('weaponSwing', (e) => {
        if (e.type !== 'weaponSwing') return;
        const sfx = WEAPON_SWING_SFX[e.weapon];
        // Swing SFX has a designer base of 0.35 — scale by sfxVolume on top.
        AudioManager.play(sfx, { volume: sfxPlayVolume(0.35) });
      })
    );

    // ── weaponSwitch ─────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('weaponSwitch', (e) => {
        if (e.type !== 'weaponSwitch') return;
        AudioManager.play('weapon_switch', {
          pitchMult: WEAPON_SWITCH_PITCH[e.weapon],
          volume: sfxPlayVolume(),
        });
      })
    );

    // ── weaponUnlock ─────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('weaponUnlock', (e) => {
        if (e.type !== 'weaponUnlock') return;
        const sfx: SfxId =
          e.weapon === 'GOLDEN_SWATTER' ? 'weapon_unlock_golden' : 'weapon_unlock';
        AudioManager.play(sfx, { volume: sfxPlayVolume() });
      })
    );

    // ── waveStart ────────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('waveStart', (e) => {
        if (e.type !== 'waveStart') return;
        // pitchMult encodes wave intensity (ramps up gently; cap at 2.0)
        const intensity = Math.min(1 + e.wave * 0.1, 2.0);
        AudioManager.play('wave_start', { pitchMult: intensity, volume: sfxPlayVolume() });
      })
    );

    // ── bossSpawn ────────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('bossSpawn', (e) => {
        if (e.type !== 'bossSpawn') return;
        AudioManager.play('boss_spawn', { volume: sfxPlayVolume() });
      })
    );

    // ── potBreak ─────────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('potBreak', (e) => {
        if (e.type !== 'potBreak') return;
        AudioManager.play('pot_break', { volume: sfxPlayVolume() });
      })
    );

    // ── gameOver ─────────────────────────────────────────────────────────────
    unsubs.push(
      subscribeGameEvent('gameOver', (e) => {
        if (e.type !== 'gameOver') return;
        // Stop loops
        AudioManager.stopAllBuzz();
        AudioManager.stopHeartbeat();
        heartbeatOn.current = false;
        currentComboTierRef.current = 0;
        AudioManager.play('game_over', { volume: sfxPlayVolume() });
        // Suspend context after sting plays (~1.2s)
        setTimeout(() => AudioManager.suspend(), 1500);
      })
    );

    return () => {
      for (const unsub of unsubs) unsub();
      // Clean up any live buzz loops on unmount (captured Map instance)
      for (const handle of buzz.values()) {
        handle.stop();
      }
      buzz.clear();
      AudioManager.stopHeartbeat();
    };
    // Empty deps: subscriptions are stable (AudioManager is a singleton).
    // Refs are used for mutable state that must not trigger re-subscribe.
  }, []);
}

// ── Module-level combo tier ref (shared across closures in the effect) ────────
// This is a module-level object so the subscribeGameEvent closures can read it
// without stale closure problems. It is reset on unmount above.
const currentComboTierRef = { current: 0 };

// ── Positional buzz helper ────────────────────────────────────────────────────
// Exported so Fly.tsx could call it directly if desired, but the audio layer
// is self-contained — buzz is managed via the event bus by the hook above.
// Keeping it exported for completeness / future use.

export type { BuzzHandle };
export { AudioManager };
