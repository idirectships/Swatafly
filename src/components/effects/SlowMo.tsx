/**
 * SlowMo — visual time-scale controller for boss slow-motion effect.
 *
 * Approach:
 *  - We expose a module-level `visualTimeScale` that the particle/animation
 *    systems can read to scale their `delta` values.
 *  - The game-logic loop (score, spawn timer, health) is NOT affected — we
 *    only scale visual deltas. This preserves score/state correctness.
 *  - The component subscribes to `bossKill` and `gameOver` events, then
 *    animates `visualTimeScale` down to 0.4 and back to 1.0 using `useFrame`
 *    so the easing happens naturally with the render loop (no setInterval).
 *
 * Usage from any animation consumer:
 *   import { getVisualTimeScale } from './effects/SlowMo';
 *   // inside useFrame: const scaledDelta = delta * getVisualTimeScale();
 *
 * The component itself renders nothing — it only drives the time scale state.
 */

import { useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { subscribeGameEvent } from '../../hooks/gameEvents';

// Module-level time scale — readable by other systems without props
let _visualTimeScale = 1.0;
/** Returns the current visual time scale (1.0 = normal, < 1 = slow-mo). */
export function getVisualTimeScale(): number { return _visualTimeScale; }

// ---------------------------------------------------------------------------
// Slow-mo state machine
// ---------------------------------------------------------------------------
type SlowMoPhase = 'idle' | 'ramping-down' | 'holding' | 'ramping-up';

interface SlowMoState {
  phase: SlowMoPhase;
  elapsed: number;
  targetScale: number;
  /** How long to hold at peak slow-mo (s) */
  holdDuration: number;
  /** How fast to ease down (units/s) */
  rampDownRate: number;
  /** How fast to ease back up (units/s) */
  rampUpRate: number;
}

const state: SlowMoState = {
  phase: 'idle',
  elapsed: 0,
  targetScale: 0.4,
  holdDuration: 0.25,
  rampDownRate: 8.0,  // reaches 0.4 from 1.0 in ~0.075s
  rampUpRate: 2.5,    // returns to 1.0 in ~0.24s
};

function triggerBossSlowMo() {
  state.phase = 'ramping-down';
  state.elapsed = 0;
  state.targetScale = 0.4;
  state.holdDuration = 0.25;
}

function triggerGameOverSlowMo() {
  // Slower, longer ramp for game-over
  state.phase = 'ramping-down';
  state.elapsed = 0;
  state.targetScale = 0.25;
  state.holdDuration = 1.2;
  state.rampDownRate = 4.0;
  state.rampUpRate = 1.5;
}

// ---------------------------------------------------------------------------
// Component — mounts inside the Canvas (has access to useFrame)
// ---------------------------------------------------------------------------
export function SlowMo() {
  const stateRef = useRef(state);

  useEffect(() => {
    const unsubs = [
      subscribeGameEvent('bossKill', () => triggerBossSlowMo()),
      subscribeGameEvent('gameOver', () => triggerGameOverSlowMo()),
      subscribeGameEvent('gameStart', () => {
        _visualTimeScale = 1.0;
        state.phase = 'idle';
        // Reset game-over ramp rates
        state.rampDownRate = 8.0;
        state.rampUpRate = 2.5;
      }),
    ];
    return () => unsubs.forEach(u => u());
  }, []);

  useFrame((_, delta) => {
    const s = stateRef.current;

    switch (s.phase) {
      case 'idle':
        // Snap back to 1.0 if somehow drifted
        _visualTimeScale = 1.0;
        break;

      case 'ramping-down': {
        const step = s.rampDownRate * delta;
        _visualTimeScale = Math.max(s.targetScale, _visualTimeScale - step);
        if (_visualTimeScale <= s.targetScale + 0.001) {
          _visualTimeScale = s.targetScale;
          s.phase = 'holding';
          s.elapsed = 0;
        }
        break;
      }

      case 'holding': {
        s.elapsed += delta;
        if (s.elapsed >= s.holdDuration) {
          s.phase = 'ramping-up';
        }
        break;
      }

      case 'ramping-up': {
        const step = s.rampUpRate * delta;
        _visualTimeScale = Math.min(1.0, _visualTimeScale + step);
        if (_visualTimeScale >= 1.0 - 0.001) {
          _visualTimeScale = 1.0;
          s.phase = 'idle';
          // Reset to boss defaults so next boss kill uses normal boss timing
          s.rampDownRate = 8.0;
          s.rampUpRate = 2.5;
        }
        break;
      }
    }
  });

  return null;
}
