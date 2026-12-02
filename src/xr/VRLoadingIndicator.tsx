/**
 * VRLoadingIndicator — minimal head-tracked 3D scene shown while heavy
 * assets initialise after the XR session starts.
 *
 * VRC.Quest.Performance.3 REQUIREMENT
 * ------------------------------------
 * Head-tracked graphics must be visible within 4 seconds of launch.
 * This component satisfies that requirement: it renders immediately after
 * the XR session begins (the "head-tracked clock" starts) with zero network
 * requests and zero heavy asset loads.
 *
 * WHAT IT RENDERS
 * ---------------
 *  • A flat grey ground plane (establishes spatial orientation).
 *  • A soft ambient light + directional fill light.
 *  • An animated loading ring (torus) that slowly rotates.
 *  • A second inner ring phased 90° for a "breathing" pulse feel.
 *
 * WHY NO TEXT
 * -----------
 * drei <Text> fetches an SDF font atlas over the network, adding 100–400 ms
 * of network latency before the glyph appears. Using raw geometry avoids that
 * cost entirely. The two concentric animated rings are a universally-recognised
 * loading affordance.
 *
 * 72-FPS CONTRACT
 * ---------------
 * useFrame only writes rotation values to already-allocated Euler fields — no
 * allocation inside the frame loop.  All geometry and material instances are
 * created once (module-level constants or useMemo) and never recreated.
 *
 * BEHAVIOR-PRESERVATION
 * ---------------------
 * This component is purely cosmetic.  It renders during the brief window
 * between XR session start and heavy-asset readiness; once heavy content is
 * ready the parent unmounts this component.  No game state is read or written.
 */

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group } from 'three';

// ── Loading ring animated component ──────────────────────────────────────────

function LoadingRing() {
  const outerRef = useRef<Group>(null);
  const innerRef = useRef<Group>(null);

  useFrame((_, delta) => {
    if (outerRef.current) {
      // Slow outer ring: ~6 s / revolution
      outerRef.current.rotation.z += delta * 1.05;
    }
    if (innerRef.current) {
      // Counter-rotate inner ring: ~9 s / revolution, opposite direction
      innerRef.current.rotation.z -= delta * 0.7;
    }
  });

  return (
    <group position={[0, 1.5, -1.8]}>
      {/* Outer ring */}
      <group ref={outerRef}>
        <mesh>
          {/* torus(radius, tubeRadius, radialSegments, tubularSegments, arc) */}
          {/* arc = 5 rad ≈ 286° gives a "C" shape that makes rotation visible */}
          <torusGeometry args={[0.22, 0.018, 10, 32, 5]} />
          <meshBasicMaterial color="#1DB954" />
        </mesh>
      </group>

      {/* Inner ring — phased 90° at start */}
      <group ref={innerRef} rotation={[0, 0, Math.PI / 2]}>
        <mesh>
          <torusGeometry args={[0.14, 0.012, 10, 32, 4]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.35} />
        </mesh>
      </group>
    </group>
  );
}

// ── Ground plane — establishes spatial grounding ─────────────────────────────

function GroundPlane() {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[20, 20]} />
      <meshStandardMaterial color="#1a1a1a" roughness={0.9} metalness={0.05} />
    </mesh>
  );
}

// ── Root component ─────────────────────────────────────────────────────────────

/**
 * Drop inside <XR> in Game.tsx, visible only while heavy assets load.
 * Renders a minimal head-tracked scene: ground + loading ring.
 */
export function VRLoadingIndicator() {
  return (
    <>
      {/* Minimal scene lighting — keeps the ground and ring visible */}
      <ambientLight intensity={0.4} />
      <directionalLight position={[2, 4, 2]} intensity={0.6} />

      <GroundPlane />
      <LoadingRing />
    </>
  );
}
