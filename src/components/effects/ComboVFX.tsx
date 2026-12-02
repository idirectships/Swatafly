/**
 * ComboVFX — DOM-layer combo escalation and HUD effects.
 *
 * Handles:
 *  1. Combo number pulse-scale: 1.0 → 1.25 → 1.0 over 120ms on each combo increment
 *  2. Tier-up glow color shift toward '#1DB954' → white → gold by tier
 *  3. Combo break shatter/fade: drop + fade over 200ms
 *  4. Weapon unlock toast: "WEAPON UNLOCKED: {name}" (3D menu already handles core;
 *     this adds a DOM toast + sparkle hint)
 *  5. Wave start / boss spawn banners
 *
 * Architecture: single DOM overlay div. We bypass React state for animations
 * and mutate DOM directly to avoid re-renders and allocation in hot paths.
 *
 * The combo number itself is already rendered in HUD.tsx. This component
 * wraps it with an animation class by directly targeting a CSS custom property
 * on a sibling element — zero HUD.tsx restructuring required.
 */

import { useEffect, useRef, useCallback } from 'react';
import { subscribeGameEvent } from '../../hooks/gameEvents';
import type { WeaponType } from '../../hooks/useGameStore';

// Tier color progression per spec: #1DB954 → white → gold
const TIER_COLORS = ['#1DB954', '#1DB954', '#ffffff', '#ffd700'];

// Weapon display names
function weaponLabel(w: WeaponType): string {
  return w.replace(/_/g, ' ');
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export function ComboVFX() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const comboPulseRef = useRef<HTMLDivElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const comboGlowRef = useRef<HTMLDivElement>(null);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shatterTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync glow/pulse anchor rect to HUD's left-side combo badge when mounted
  const syncComboAnchor = useCallback(() => {
    const glow = comboGlowRef.current;
    const pulse = comboPulseRef.current;
    if (!glow || !pulse) return;
    const badge = document.querySelector<HTMLElement>('[data-combo-el="true"]');
    if (!badge) return;
    const r = badge.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;

    glow.style.left = `${r.left - 8}px`;
    glow.style.top = `${r.top - 6}px`;
    glow.style.width = `${r.width + 16}px`;
    glow.style.height = `${r.height + 12}px`;

    pulse.style.left = `${r.left}px`;
    pulse.style.top = `${r.top}px`;
    pulse.style.width = `${r.width}px`;
    pulse.style.height = `${r.height}px`;
  }, []);

  // ---------------------------------------------------------------------------
  // Combo pulse — scale punch 1→1.25→1 in 120ms
  // ---------------------------------------------------------------------------
  const punchCombo = useCallback((tier: number) => {
    const el = comboPulseRef.current;
    const glow = comboGlowRef.current;
    if (!el) return;

    syncComboAnchor();
    const color = TIER_COLORS[Math.min(tier, TIER_COLORS.length - 1)];

    // Remove and re-add class to restart animation
    el.classList.remove('combo-punch');
    void el.offsetWidth; // force reflow
    el.classList.add('combo-punch');

    if (glow) {
      glow.style.boxShadow = `0 0 24px 8px ${color}`;
      glow.style.transition = 'none';
      void glow.offsetWidth;
      glow.style.transition = 'box-shadow 300ms ease-out';
      glow.style.boxShadow = '0 0 0px 0px transparent';
    }
  }, [syncComboAnchor]);

  // ---------------------------------------------------------------------------
  // Combo break — shatter/fade
  // ---------------------------------------------------------------------------
  const shatterCombo = useCallback(() => {
    const el = comboPulseRef.current;
    const glow = comboGlowRef.current;
    if (!el) return;

    syncComboAnchor();
    el.classList.remove('combo-punch');
    el.classList.add('combo-shatter');

    if (glow) {
      glow.style.transition = 'box-shadow 200ms ease-out';
      glow.style.boxShadow = '0 0 0px 0px transparent';
    }

    if (shatterTimer.current) clearTimeout(shatterTimer.current);
    shatterTimer.current = setTimeout(() => {
      el.classList.remove('combo-shatter');
    }, 250);
  }, [syncComboAnchor]);

  // ---------------------------------------------------------------------------
  // Weapon unlock toast
  // ---------------------------------------------------------------------------
  const showUnlockToast = useCallback((weapon: WeaponType) => {
    const el = toastRef.current;
    if (!el) return;

    if (toastTimer.current) clearTimeout(toastTimer.current);

    el.textContent = `WEAPON UNLOCKED: ${weaponLabel(weapon)}`;
    el.style.opacity = '1';
    el.style.transform = 'translateX(-50%) translateY(0)';
    el.style.transition = 'opacity 200ms ease-out, transform 200ms ease-out';

    toastTimer.current = setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(-50%) translateY(-12px)';
    }, 2200);
  }, []);

  // ---------------------------------------------------------------------------
  // Wave / boss banners
  // ---------------------------------------------------------------------------
  const showBanner = useCallback((text: string, color: string, duration: number) => {
    const el = bannerRef.current;
    if (!el) return;

    if (bannerTimer.current) clearTimeout(bannerTimer.current);

    el.textContent = text;
    el.style.color = color;
    el.style.opacity = '1';
    el.style.transform = 'translateX(-50%) scale(1)';
    el.style.transition = 'none';
    void el.offsetWidth;
    el.style.transition = `opacity ${duration}ms ease-out, transform ${duration}ms ease-out`;

    bannerTimer.current = setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(-50%) scale(1.15)';
    }, duration * 0.4);
  }, []);

  // ---------------------------------------------------------------------------
  // Unmount cleanup — cancel any pending timers to prevent post-unmount callbacks
  // ---------------------------------------------------------------------------
  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
      if (bannerTimer.current) clearTimeout(bannerTimer.current);
      if (shatterTimer.current) clearTimeout(shatterTimer.current);
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Event subscriptions
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const unsubs: (() => void)[] = [];

    unsubs.push(subscribeGameEvent('combo', (ev) => {
      if (ev.type !== 'combo') return;
      punchCombo(ev.tier);
    }));

    unsubs.push(subscribeGameEvent('comboBreak', () => {
      shatterCombo();
    }));

    unsubs.push(subscribeGameEvent('weaponUnlock', (ev) => {
      if (ev.type !== 'weaponUnlock') return;
      showUnlockToast(ev.weapon);
    }));

    unsubs.push(subscribeGameEvent('waveStart', (ev) => {
      if (ev.type !== 'waveStart') return;
      const waveNum = ev.wave + 1; // 1-indexed for display
      showBanner(`WAVE ${waveNum}`, '#ffffff', 600);
    }));

    unsubs.push(subscribeGameEvent('bossSpawn', () => {
      showBanner('⚠ BOSS', '#e74c3c', 1000);
    }));

    unsubs.push(subscribeGameEvent('bossKill', () => {
      showBanner('BOSS DEFEATED', '#ffd700', 1200);
    }));

    unsubs.push(subscribeGameEvent('gameOver', () => {
      showBanner('GAME OVER', '#e74c3c', 2000);
    }));

    return () => unsubs.forEach(u => u());
  }, [punchCombo, shatterCombo, showUnlockToast, showBanner]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  return (
    <div
      ref={wrapperRef}
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 31,
        overflow: 'hidden',
      }}
    >
      {/* Invisible anchor that applies glow around the HUD combo area.
          Aligned to HUD.tsx's left-side stats panel (top-24 left-6) and synced
          to [data-combo-el] on trigger. */}
      <div
        ref={comboGlowRef}
        style={{
          position: 'absolute',
          top: 108,
          left: 160,
          width: 112,
          height: 76,
          borderRadius: 24,
          pointerEvents: 'none',
        }}
      />

      {/* Combo punch target — aligned with HUD.tsx's left-side combo badge */}
      <div
        ref={comboPulseRef}
        style={{
          position: 'absolute',
          top: 112,
          left: 164,
          width: 104,
          height: 68,
          borderRadius: 16,
          pointerEvents: 'none',
          transformOrigin: 'center',
        }}
      />

      {/* Weapon unlock toast */}
      <div
        ref={toastRef}
        style={{
          position: 'absolute',
          bottom: 160,
          left: '50%',
          transform: 'translateX(-50%) translateY(-12px)',
          opacity: 0,
          backgroundColor: 'rgba(0,0,0,0.8)',
          color: '#ffd700',
          padding: '10px 24px',
          borderRadius: 40,
          fontWeight: 900,
          fontSize: 11,
          letterSpacing: '0.2em',
          textTransform: 'uppercase',
          whiteSpace: 'nowrap',
          border: '1px solid rgba(255,215,0,0.3)',
          backdropFilter: 'blur(8px)',
          boxShadow: '0 0 20px rgba(255,215,0,0.2)',
        }}
      />

      {/* Wave / boss banner */}
      <div
        ref={bannerRef}
        style={{
          position: 'absolute',
          top: '38%',
          left: '50%',
          transform: 'translateX(-50%) scale(1)',
          opacity: 0,
          fontWeight: 900,
          fontSize: 28,
          letterSpacing: '0.25em',
          textTransform: 'uppercase',
          textShadow: '0 0 20px currentColor, 0 0 40px currentColor',
          whiteSpace: 'nowrap',
        }}
      />

      {/* CSS animation keyframes */}
      <style>{`
        @keyframes combo-punch-anim {
          0%   { transform: scale(1); }
          35%  { transform: scale(1.25); }
          100% { transform: scale(1); }
        }
        @keyframes combo-shatter-anim {
          0%   { transform: scale(1) translateY(0); opacity: 1; }
          60%  { transform: scale(0.9) translateY(6px); opacity: 0.4; }
          100% { transform: scale(0.85) translateY(10px); opacity: 0; }
        }
        .combo-punch {
          animation: combo-punch-anim 120ms ease-out forwards;
        }
        .combo-shatter {
          animation: combo-shatter-anim 200ms ease-in forwards;
        }
      `}</style>
    </div>
  );
}
