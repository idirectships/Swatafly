import { useEffect, useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  Vector3,
  Mesh,
  SphereGeometry,
  BoxGeometry,
  ConeGeometry,
  MeshStandardMaterial,
} from 'three';
import { useGameStore, FlyType } from '../hooks/useGameStore';
import { usePauseStore } from '../hooks/usePauseStore';
import { registerFlyPosition, unregisterFlyPosition } from './effects/useVFX';
import { getVisualTimeScale } from './effects/SlowMo';

interface FlyProps {
  id: string;
  type: FlyType;
  isDead: boolean;
  onHit: (id: string) => unknown;
  onRemove: (id: string) => void;
  speedMultiplier: number;
  initialPosition: Vector3;
  onUpdatePosition: (id: string, pos: Vector3) => void;
}

type E2EFlyTarget = {
  x: number;
  y: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  visible: boolean;
};

declare global {
  interface Window {
    __e2eFlyTargets?: Record<string, E2EFlyTarget>;
  }
}

const E2E_ENABLED =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e');

// ---------------------------------------------------------------------------
// Shared geometry pool — created once, never disposed (module-level singletons)
// Each FlyType gets its own set so args match exactly.
// ---------------------------------------------------------------------------

type FlyGeoSet = {
  body: SphereGeometry;
  wingBox: BoxGeometry;
  waspStinger?: ConeGeometry;
};

const geoCache = new Map<FlyType, FlyGeoSet>();

function getGeoSet(type: FlyType, size: number): FlyGeoSet {
  if (geoCache.has(type)) return geoCache.get(type)!;

  const body = new SphereGeometry(size, 8, 8);
  const wingBox = new BoxGeometry(
    type === 'BUTTERFLY' ? size * 3 : size * 1.5,
    0.02,
    type === 'BUTTERFLY' ? size * 2 : size,
  );
  const waspStinger = type === 'WASP' ? new ConeGeometry(size * 0.5, size * 1.5, 8) : undefined;

  const set: FlyGeoSet = { body, wingBox, waspStinger };
  geoCache.set(type, set);
  return set;
}

// ---------------------------------------------------------------------------
// Shared material pool — keyed by stable string key
// ---------------------------------------------------------------------------

type FlyMatSet = {
  body: MeshStandardMaterial;
  wing: MeshStandardMaterial;
  stinger?: MeshStandardMaterial;
};

const matCache = new Map<string, FlyMatSet>();

function getMatSet(type: FlyType, color: string): FlyMatSet {
  const key = `${type}:${color}`;
  if (matCache.has(key)) return matCache.get(key)!;

  const wingColor = type === 'BUTTERFLY' ? '#e74c3c' : 'white';
  const body = new MeshStandardMaterial({ color });
  const wing = new MeshStandardMaterial({ color: wingColor, transparent: true, opacity: 0.7 });
  const stinger = type === 'WASP' ? new MeshStandardMaterial({ color: 'black' }) : undefined;

  const set: FlyMatSet = { body, wing, stinger };
  matCache.set(key, set);
  return set;
}

// ---------------------------------------------------------------------------
// Frame step — extracted as a PURE, testable function so the VRC.Functional.2
// loop-halt is provable without an r3f mount (the node test runner has no
// jsdom/WebGL). It contains the full per-frame simulation: pause gate → death
// fall → movement → buzz-jitter → position reporting → damage. The pause gate
// reads usePauseStore ONCE (a plain property read, no allocation) and returns
// early BEFORE any movement or damage. Returning early here is exactly what
// freezes the sim while the headset is off.
// ---------------------------------------------------------------------------

export interface FlyStepDeps {
  meshRef: { current: Mesh | null };
  delta: number;
  elapsedTime: number;
  isDead: boolean;
  type: FlyType;
  id: string;
  speed: number;
  speedMultiplier: number;
  _dir: Vector3;
  velocity: Vector3;
  target: Vector3;
  decrementHealth: (damage: number) => void;
  onUpdatePosition: (id: string, pos: Vector3) => void;
  onRemove: (id: string) => void;
}

/**
 * Advance one fly by one frame. Returns false (a no-op frame) when paused.
 * Exported so tests can prove that NO movement and NO damage occur while
 * usePauseStore.isPaused is true — the observable VRC.Functional.2 behavior.
 */
export function stepFly(deps: FlyStepDeps): boolean {
  const mesh = deps.meshRef.current;
  if (!mesh) return false;

  // VRC.Quest.Functional.2: freeze the simulation when paused (headset removed
  // / session hidden-or-blurred / tab hidden). Read isPaused ONCE per frame and
  // early-return BEFORE any movement, buzz-jitter, position reporting, or damage.
  // Without this gate an already-spawned fly keeps advancing, reaches the player,
  // and calls decrementHealth() while the headset is off — the exact behavior
  // Functional.2 forbids. The death-fall animation is also simulation, so it
  // pauses too.
  if (usePauseStore.getState().isPaused) return false;

  if (deps.isDead) {
    mesh.position.y -= deps.delta * 5;
    mesh.rotation.x += deps.delta * 10;
    if (mesh.position.y < -1) {
      unregisterFlyPosition(deps.id);
      deps.onRemove(deps.id);
    }
    return true;
  }

  // Move towards player — reuse _dir, no new Vector3()
  deps._dir.copy(deps.target).sub(mesh.position).normalize();
  deps.velocity.copy(deps._dir).multiplyScalar(deps.delta * deps.speed * deps.speedMultiplier);
  mesh.position.add(deps.velocity);

  // Add some "buzzing" jitter
  mesh.position.x += Math.sin(deps.elapsedTime * 15 + deps.id.length) * 0.03;
  mesh.position.y += Math.cos(deps.elapsedTime * 12 + deps.id.length) * 0.03;

  // Report position to parent
  deps.onUpdatePosition(deps.id, mesh.position);
  // VFX registry: update fly world position for burst-at-position
  registerFlyPosition(deps.id, mesh.position.x, mesh.position.y, mesh.position.z);

  // Check if reached player
  if (mesh.position.distanceTo(deps.target) < 0.8) {
    if (deps.type !== 'BUTTERFLY') {
      const damage =
        deps.type === 'BOSS' ? 25 : deps.type === 'WASP' ? 20 : deps.type === 'TANK' ? 10 : 5;
      deps.decrementHealth(damage);
    }
    // Clean up VFX position registry on the direct-remove path (no death animation).
    unregisterFlyPosition(deps.id);
    deps.onRemove(deps.id);
  }

  // Look at player
  mesh.lookAt(deps.target);
  return true;
}

export function Fly({
  id,
  type,
  isDead,
  onHit,
  onRemove,
  speedMultiplier,
  initialPosition,
  onUpdatePosition,
}: FlyProps) {
  const meshRef = useRef<Mesh>(null);

  const config = useMemo(() => {
    switch (type) {
      case 'SPEEDY':
        return { color: '#ff4444', size: 0.07, speed: 2.5 };
      case 'TANK':
        return { color: '#44ff44', size: 0.18, speed: 0.8 };
      case 'GIANT':
        return { color: '#9b59b6', size: 0.4, speed: 0.5 };
      case 'BOSS':
        return { color: '#e67e22', size: 0.8, speed: 0.3 };
      case 'WASP':
        return { color: '#f1c40f', size: 0.12, speed: 2.2 };
      case 'BUTTERFLY':
        return { color: '#3498db', size: 0.15, speed: 1.0 };
      default:
        return { color: '#222222', size: 0.1, speed: 1.5 };
    }
  }, [type]);

  // Retrieve shared geo / mat sets — no allocation per fly instance
  const geoSet = useMemo(() => getGeoSet(type, config.size), [type, config.size]);
  const matSet = useMemo(() => getMatSet(type, config.color), [type, config.color]);

  // Reuse a single Vector3 for the direction calc — no per-frame allocation
  const _dir = useMemo(() => new Vector3(), []);
  const velocity = useMemo(() => new Vector3(), []);
  const target = useMemo(() => new Vector3(0, 1.5, 0), []);
  const projectedPosition = useMemo(() => new Vector3(), []);
  const decrementHealth = useGameStore((state) => state.decrementHealth);

  // Wing offset is stable per-type, so compute once
  const wingOffset = config.size;

  // Wing geometry args for the *other* side (same geometry, mirrored via position)
  // Both wings share the same geometry instance — no extra geometry created.

  // Hoist the stepFly deps object so useFrame mutates its fields rather than
  // allocating a new object literal every frame (GC churn on Quest @ 72 FPS).
  // The ref is initialised once with stable references; only delta/elapsedTime/
  // isDead/speedMultiplier are mutated each frame — all others are constants for
  // the lifetime of this fly instance.
  const stepDepsRef = useRef<FlyStepDeps>({
    meshRef,
    delta: 0,
    elapsedTime: 0,
    isDead,
    type,
    id,
    speed: config.speed,
    speedMultiplier,
    _dir,
    velocity,
    target,
    decrementHealth,
    onUpdatePosition,
    onRemove,
  });

  useFrame((state, delta) => {
    // Mutate only the fields that change frame-to-frame — no new object created.
    const deps = stepDepsRef.current;
    deps.delta = delta * getVisualTimeScale();
    deps.elapsedTime = state.clock.elapsedTime;
    deps.isDead = isDead;
    deps.speedMultiplier = speedMultiplier;
    stepFly(deps);

    // Browser E2E seam: expose the projected centre of the real raycastable
    // Three.js mesh. Tests still perform an actual pointer click; this only
    // replaces a flaky guessed screen grid with deterministic coordinates.
    if (E2E_ENABLED && meshRef.current && !isDead) {
      meshRef.current.getWorldPosition(projectedPosition);
      const worldX = projectedPosition.x;
      const worldY = projectedPosition.y;
      const worldZ = projectedPosition.z;
      projectedPosition.project(state.camera);
      const targets = (window.__e2eFlyTargets ??= {});
      targets[id] = {
        x: ((projectedPosition.x + 1) / 2) * state.size.width,
        y: ((1 - projectedPosition.y) / 2) * state.size.height,
        worldX,
        worldY,
        worldZ,
        visible:
          projectedPosition.z >= -1 &&
          projectedPosition.z <= 1 &&
          projectedPosition.x >= -1 &&
          projectedPosition.x <= 1 &&
          projectedPosition.y >= -1 &&
          projectedPosition.y <= 1,
      };
    } else if (E2E_ENABLED) {
      delete window.__e2eFlyTargets?.[id];
    }
  });

  useEffect(
    () => () => {
      if (E2E_ENABLED) delete window.__e2eFlyTargets?.[id];
    },
    [id],
  );

  const handleHit = () => {
    if (isDead) return;
    onHit(id);
  };

  return (
    <mesh
      ref={meshRef}
      position={initialPosition}
      geometry={geoSet.body}
      material={matSet.body}
      onPointerDown={handleHit}
    >
      {/* Right wing */}
      <mesh
        position={[wingOffset, 0, 0]}
        rotation={[0, 0, Math.PI / 4]}
        geometry={geoSet.wingBox}
        material={matSet.wing}
      />
      {/* Left wing — same geometry/material instance, mirrored position */}
      <mesh
        position={[-wingOffset, 0, 0]}
        rotation={[0, 0, -Math.PI / 4]}
        geometry={geoSet.wingBox}
        material={matSet.wing}
      />

      {/* Wasp stinger */}
      {type === 'WASP' && geoSet.waspStinger && matSet.stinger && (
        <mesh
          position={[0, 0, -config.size]}
          geometry={geoSet.waspStinger}
          material={matSet.stinger}
        />
      )}
    </mesh>
  );
}
