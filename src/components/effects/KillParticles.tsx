/**
 * KillParticles — pooled instanced kill-burst effect.
 *
 * Architecture:
 *  - One fixed-size pool of particle "slots" (MAX_BURSTS * PARTICLES_PER_BURST).
 *    Slots cycle round-robin; an old burst is silently overwritten when all slots
 *    are occupied, keeping the pool bounded.
 *  - A single <instancedMesh> renders all active particles — one draw call,
 *    zero per-frame allocation.
 *  - Burst records are plain structs in a flat array (no React state) so updates
 *    don't trigger re-renders; the useFrame loop mutates instance matrices directly.
 *
 * Performance contract (Quest @ 72 FPS):
 *  - No `new Vector3 / new Matrix4 / new Color` inside useFrame — all scratch
 *    objects are pre-allocated at module level.
 *  - `instancedMesh.instanceMatrix.needsUpdate = true` is set only once per frame
 *    when any particle moved.
 *  - Particle count per burst is capped; visibility is toggled via scale (0 = hidden).
 */

import { useRef, useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  InstancedMesh,
  SphereGeometry,
  MeshBasicMaterial,
  Matrix4,
  Vector3,
  Color,
  Object3D,
} from 'three';
import { getVisualTimeScale } from './SlowMo';
import type { FlyType } from '../../hooks/useGameStore';

// ---------------------------------------------------------------------------
// Pool constants
// ---------------------------------------------------------------------------
const MAX_BURSTS = 8;               // concurrent bursts
const PER_BURST_BOSS = 32;          // boss gets a bigger burst
const MAX_PARTICLES_PER_BURST = PER_BURST_BOSS; // max per slot
const TOTAL_SLOTS = MAX_BURSTS * MAX_PARTICLES_PER_BURST;

// ---------------------------------------------------------------------------
// Per-fly-type burst config
// ---------------------------------------------------------------------------
interface BurstConfig {
  count: number;
  color: string;
  size: number;         // base radius
  speed: number;        // outward speed (units/s)
  life: number;         // total lifetime (s)
}

const FLY_BURST: Record<FlyType, BurstConfig> = {
  NORMAL:    { count: 10, color: '#a3e635', size: 0.03, speed: 2.5, life: 0.25 },
  SPEEDY:    { count: 8,  color: '#ff4444', size: 0.025, speed: 3.5, life: 0.20 },
  WASP:      { count: 12, color: '#f1c40f', size: 0.035, speed: 3.0, life: 0.30 },
  TANK:      { count: 14, color: '#44ff44', size: 0.045, speed: 2.0, life: 0.35 },
  GIANT:     { count: 20, color: '#9b59b6', size: 0.06,  speed: 2.2, life: 0.40 },
  BOSS:      { count: 30, color: '#e67e22', size: 0.07,  speed: 3.8, life: 0.55 },
  BUTTERFLY: { count: 8,  color: '#3498db', size: 0.03,  speed: 2.0, life: 0.20 },
};

// ---------------------------------------------------------------------------
// Burst / particle state (plain structs — no React state)
// ---------------------------------------------------------------------------
interface ParticleState {
  active: boolean;
  /** True once the slot's hide-matrix has been written after deactivation,
   *  so we don't re-write hidden slots every frame (72-FPS headroom). */
  hidden: boolean;
  // world position
  px: number; py: number; pz: number;
  // velocity
  vx: number; vy: number; vz: number;
  // age
  age: number;
  life: number;
  size: number;
  colorR: number; colorG: number; colorB: number;
}

// Pre-allocate particle array at module level — never reallocated
const particles: ParticleState[] = Array.from({ length: TOTAL_SLOTS }, () => ({
  active: false,
  hidden: false,
  px: 0, py: 0, pz: 0,
  vx: 0, vy: 0, vz: 0,
  age: 0, life: 1, size: 0.04,
  colorR: 1, colorG: 1, colorB: 1,
}));

// Round-robin burst cursor
let burstCursor = 0;

// Scratch objects — allocated once
const _mat = new Matrix4();
const _pos = new Vector3();
const _color = new Color();
const _dummy = new Object3D();

// ---------------------------------------------------------------------------
// Spawn a burst at world position
// ---------------------------------------------------------------------------
function spawnBurst(
  x: number,
  y: number,
  z: number,
  cfg: BurstConfig,
  comboTierBoost: number
) {
  // Speed and size scale slightly with combo tier
  const speedMult = 1 + comboTierBoost * 0.15;
  const sizeMult = 1 + comboTierBoost * 0.1;

  _color.set(cfg.color);
  const base = burstCursor * MAX_PARTICLES_PER_BURST;

  for (let i = 0; i < cfg.count && i < MAX_PARTICLES_PER_BURST; i++) {
    const p = particles[base + i];
    p.active = true;
    p.hidden = false;
    p.px = x; p.py = y; p.pz = z;
    p.age = 0;
    p.life = cfg.life;
    p.size = cfg.size * sizeMult;
    p.colorR = _color.r; p.colorG = _color.g; p.colorB = _color.b;

    // Random unit sphere direction
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const spd = (0.5 + Math.random() * 0.5) * cfg.speed * speedMult;
    p.vx = Math.sin(phi) * Math.cos(theta) * spd;
    p.vy = Math.sin(phi) * Math.sin(theta) * spd;
    p.vz = Math.cos(phi) * spd;
  }

  // Deactivate unused tail slots (when count < MAX_PARTICLES_PER_BURST).
  // Reusing a slot that previously held a longer burst: force a one-time
  // hide-matrix write by clearing `hidden`.
  for (let i = cfg.count; i < MAX_PARTICLES_PER_BURST; i++) {
    const p = particles[base + i];
    if (p.active || !p.hidden) {
      p.active = false;
      p.hidden = false;
    }
  }

  burstCursor = (burstCursor + 1) % MAX_BURSTS;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
interface Props {
  /** Current combo tier (0-3) — drives size / speed boost */
  comboTier: number;
}

export function KillParticles({ comboTier }: Props) {
  const meshRef = useRef<InstancedMesh>(null);

  // comboTier accessible in spawned callbacks without stale closure —
  // store in a ref that's always current
  const tierRef = useRef(comboTier);
  useEffect(() => { tierRef.current = comboTier; }, [comboTier]);

  // Geometry + material — allocated once, disposed on unmount.
  // Note: do NOT set vertexColors: true on a geometry without a vertex `color`
  // attribute; Three.js automatically enables USE_INSTANCING_COLOR when
  // mesh.setColorAt() populates instanceColor. toneMapped: false keeps arcade
  // impact sparks crisp and bright under ACESFilmicToneMapping.
  const geo = useMemo(() => new SphereGeometry(1, 4, 4), []);   // unit sphere, scaled via matrix
  const mat = useMemo(() => new MeshBasicMaterial({ toneMapped: false }), []);

  // Dispose GPU resources when this component unmounts (long-session hygiene).
  useEffect(() => {
    return () => {
      geo.dispose();
      mat.dispose();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const scaledDelta = delta * getVisualTimeScale();

    let matrixDirty = false;
    let colorDirty = false;

    for (let i = 0; i < TOTAL_SLOTS; i++) {
      const p = particles[i];

      if (!p.active) {
        // Write the zero-scale hide matrix exactly once after deactivation,
        // then leave the (already hidden) slot untouched on subsequent frames.
        if (!p.hidden) {
          _dummy.position.set(0, 0, 0);
          _dummy.scale.setScalar(0);
          _dummy.updateMatrix();
          mesh.setMatrixAt(i, _dummy.matrix);
          p.hidden = true;
          matrixDirty = true;
        }
        continue;
      }

      p.age += scaledDelta;
      if (p.age >= p.life) {
        // Lifetime expired — deactivate and hide once.
        p.active = false;
        _dummy.position.set(0, 0, 0);
        _dummy.scale.setScalar(0);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
        p.hidden = true;
        matrixDirty = true;
        continue;
      }

      // Integrate position (light gravity)
      p.vx *= 0.96;
      p.vy = p.vy * 0.96 - scaledDelta * 3.5; // gravity pull
      p.vz *= 0.96;
      p.px += p.vx * scaledDelta;
      p.py += p.vy * scaledDelta;
      p.pz += p.vz * scaledDelta;

      // Fade out over lifetime
      const t = 1 - p.age / p.life;
      const scale = p.size * t;

      _pos.set(p.px, p.py, p.pz);
      _mat.makeScale(scale, scale, scale);
      _mat.setPosition(_pos);
      mesh.setMatrixAt(i, _mat);
      matrixDirty = true;

      // Per-instance color via InstancedMesh.instanceColor
      mesh.setColorAt(i, _color.setRGB(p.colorR * t, p.colorG * t, p.colorB * t));
      colorDirty = true;
    }

    // Only flag GPU re-uploads when something actually changed this frame.
    if (matrixDirty) mesh.instanceMatrix.needsUpdate = true;
    if (colorDirty && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[geo, mat, TOTAL_SLOTS]}
      frustumCulled={false}
    />
  );
}

// ---------------------------------------------------------------------------
// Exported imperative API — called from useVFX.ts
// ---------------------------------------------------------------------------

/** Spawn a kill burst at world position (x, y, z). */
export function spawnKillBurst(
  x: number,
  y: number,
  z: number,
  flyType: FlyType,
  tier: number
) {
  spawnBurst(x, y, z, FLY_BURST[flyType], tier);
}

/** Spawn a generic burst (for special events like potBreak). */
export function spawnColorBurst(
  x: number,
  y: number,
  z: number,
  color: string,
  count: number,
  speed: number,
  life: number,
  size: number
) {
  spawnBurst(x, y, z, { count, color, size, speed, life }, 0);
}
