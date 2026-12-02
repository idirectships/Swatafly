import { useMemo, useEffect } from 'react';
import { useGameStore } from '../hooks/useGameStore';
import * as THREE from 'three';

/*
 * Static, intentional set dressing per venue.
 *  - No useFrame, no animated scenery (VR comfort, 72-FPS contract).
 *  - Decor added for polish does not cast shadows.
 *  - CHINA_SHOP pot positions (y 1.6, z -4, x ±2.5/±2/0) stay clear of new props.
 */

const NAVY = '#0d1220';
const GREEN = '#1DB954';
const YELLOW = '#facc15';

// PICNIC trees: a deterministic ring around the play space so no trunk ever
// lands on the blanket or in the swing zone, and the layout is stable per load.
const TREE_RING: { pos: [number, number, number]; scale: number }[] = Array.from(
  { length: 10 },
  (_, i) => {
    const angle = (i / 10) * Math.PI * 2 + 0.3;
    const radius = 11 + (i % 3) * 3;
    return {
      pos: [Math.cos(angle) * radius, 0, Math.sin(angle) * radius] as [number, number, number],
      scale: 0.85 + (i % 4) * 0.12,
    };
  },
);

// KITCHEN table leg footprint.
const TABLE_LEGS: [number, number][] = [
  [1.5, 1.5],
  [-1.5, 1.5],
  [1.5, -1.5],
  [-1.5, -1.5],
];

// PICNIC gingham stripe offsets.
const GINGHAM_OFFSETS = [-1.2, 0, 1.2];

// CHINA_SHOP back-wall display plates (above the pot line).
const WALL_PLATES_X = [-3, -1.5, 0, 1.5, 3];

export function Environment() {
  const environment = useGameStore(state => state.environment);

  // Memoize SPACE star geometry — one Points draw call. Stars sit on a far shell
  // (r 25–45) so none render near the player's head in VR.
  const starGeometry = useMemo(() => {
    const count = 400;
    const positions = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      v.multiplyScalar(25 + Math.random() * 20);
      positions[i * 3] = v.x;
      positions[i * 3 + 1] = v.y;
      positions[i * 3 + 2] = v.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geo;
  }, []);

  // Dispose star geometry GPU buffer when the component unmounts or environment changes.
  useEffect(() => {
    return () => {
      starGeometry.dispose();
    };
  }, [starGeometry]);

  switch (environment) {
    case 'KITCHEN':
      return (
        <group>
          {/* Table */}
          <mesh position={[0, 0.4, 0]} receiveShadow castShadow>
            <boxGeometry args={[4, 0.1, 4]} />
            <meshStandardMaterial color="#8b4513" roughness={0.6} />
          </mesh>
          {TABLE_LEGS.map(([x, z]) => (
            <mesh key={`${x},${z}`} position={[x, 0.2, z]} castShadow>
              <boxGeometry args={[0.1, 0.4, 0.1]} />
              <meshStandardMaterial color="#5d2e0c" />
            </mesh>
          ))}

          {/* Table setting */}
          <mesh position={[0.5, 0.46, 0.5]} receiveShadow>
            <cylinderGeometry args={[0.25, 0.22, 0.02, 24]} />
            <meshStandardMaterial color="#f7f7f2" roughness={0.3} />
          </mesh>
          {/* Apple — seated cleanly on the plate (plate top y=0.47, apple r=0.15 -> y=0.61) */}
          <group position={[0.5, 0.61, 0.5]}>
            <mesh castShadow>
              <sphereGeometry args={[0.15, 16, 16]} />
              <meshStandardMaterial color="#d62828" roughness={0.32} />
            </mesh>
            {/* Stem */}
            <mesh position={[0, 0.16, 0]} rotation={[0.15, 0, -0.1]}>
              <cylinderGeometry args={[0.012, 0.016, 0.06, 8]} />
              <meshStandardMaterial color="#5d3a1a" roughness={0.9} />
            </mesh>
            {/* Leaf */}
            <mesh position={[0.04, 0.17, 0.01]} rotation={[0.3, 0.2, -0.55]} scale={[1.4, 0.25, 0.8]}>
              <sphereGeometry args={[0.035, 8, 8]} />
              <meshStandardMaterial color="#2e8b3c" roughness={0.75} />
            </mesh>
          </group>
          {/* Cheese */}
          <mesh position={[-0.5, 0.5, -0.2]} castShadow>
            <boxGeometry args={[0.3, 0.1, 0.2]} />
            <meshStandardMaterial color="#f4d03f" />
          </mesh>
          {/* Mug */}
          <mesh position={[-0.9, 0.53, 0.4]}>
            <cylinderGeometry args={[0.08, 0.07, 0.16, 16]} />
            <meshStandardMaterial color={GREEN} roughness={0.4} />
          </mesh>

          {/* Rug under the table: green border around a navy field */}
          <mesh position={[0, 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[5.4, 5.4]} />
            <meshStandardMaterial color={GREEN} roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[5, 5]} />
            <meshStandardMaterial color={NAVY} roughness={0.95} envMapIntensity={0.2} />
          </mesh>

          {/* Walls */}
          <mesh position={[0, 2.5, -5]} receiveShadow>
            <planeGeometry args={[10, 5]} />
            <meshStandardMaterial color="#fdf5e6" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[-5, 2.5, 0]} rotation={[0, Math.PI / 2, 0]} receiveShadow>
            <planeGeometry args={[10, 5]} />
            <meshStandardMaterial color="#fdf5e6" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[5, 2.5, 0]} rotation={[0, -Math.PI / 2, 0]} receiveShadow>
            <planeGeometry args={[10, 5]} />
            <meshStandardMaterial color="#fdf5e6" roughness={0.95} envMapIntensity={0.2} />
          </mesh>

          {/* Back counter, worktop, backsplash */}
          <mesh position={[0, 0.45, -4.7]}>
            <boxGeometry args={[8, 0.9, 0.6]} />
            <meshStandardMaterial color="#26314d" />
          </mesh>
          <mesh position={[0, 0.93, -4.65]}>
            <boxGeometry args={[8.1, 0.06, 0.7]} />
            <meshStandardMaterial color="#ece6d8" roughness={0.3} />
          </mesh>
          <mesh position={[0, 1.26, -4.99]}>
            <planeGeometry args={[8, 0.6]} />
            <meshStandardMaterial color="#9cc9b4" />
          </mesh>

          {/* Window over the counter */}
          <mesh position={[0, 2.6, -4.985]}>
            <planeGeometry args={[2.4, 1.6]} />
            <meshStandardMaterial color="#ffffff" />
          </mesh>
          <mesh position={[0, 2.6, -4.975]}>
            <planeGeometry args={[2.2, 1.4]} />
            <meshBasicMaterial color="#bfe3ff" />
          </mesh>
          <mesh position={[0, 2.6, -4.965]}>
            <boxGeometry args={[0.05, 1.4, 0.01]} />
            <meshStandardMaterial color="#ffffff" />
          </mesh>

          {/* Wall clock — the one yellow accent in the room */}
          <mesh position={[-4.96, 3.1, -1]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.35, 0.35, 0.05, 24]} />
            <meshStandardMaterial color={YELLOW} />
          </mesh>

          {/* Floor */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[10, 10]} />
            <meshStandardMaterial color="#d9d4c7" roughness={0.85} envMapIntensity={0.25} />
          </mesh>
        </group>
      );
    case 'PICNIC':
      return (
        <group>
          {/* Grass */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[100, 100]} />
            <meshStandardMaterial color="#3a6f2f" roughness={0.95} envMapIntensity={0.2} />
          </mesh>

          {/* Blanket — gingham from two static stripe layers (replaces wireframe) */}
          <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[4, 4]} />
            <meshStandardMaterial color="white" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          {GINGHAM_OFFSETS.map((o) => (
            <mesh key={`h${o}`} position={[0, 0.011, o]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[4, 0.5]} />
              <meshStandardMaterial color="#d62828" transparent opacity={0.55} roughness={0.95} envMapIntensity={0.2} />
            </mesh>
          ))}
          {GINGHAM_OFFSETS.map((o) => (
            <mesh key={`v${o}`} position={[o, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.5, 4]} />
              <meshStandardMaterial color="#d62828" transparent opacity={0.55} roughness={0.95} envMapIntensity={0.2} />
            </mesh>
          ))}

          {/* Basket */}
          <mesh position={[1.3, 0.15, -1]} castShadow>
            <boxGeometry args={[0.5, 0.3, 0.35]} />
            <meshStandardMaterial color="#b07a3c" roughness={0.8} />
          </mesh>
          <mesh position={[1.3, 0.3, -1]}>
            <torusGeometry args={[0.2, 0.025, 8, 16, Math.PI]} />
            <meshStandardMaterial color="#8a5a2b" />
          </mesh>

          {/* Distant hills */}
          <mesh position={[-22, -6, -34]}>
            <sphereGeometry args={[12, 16, 8]} />
            <meshStandardMaterial color="#2f6128" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[18, -7, -38]}>
            <sphereGeometry args={[14, 16, 8]} />
            <meshStandardMaterial color="#356b2c" roughness={0.95} envMapIntensity={0.2} />
          </mesh>

          {/* Trees — stylized two-tier cones on a deterministic ring */}
          {TREE_RING.map(({ pos, scale }, i) => (
            <group key={i} position={pos} scale={scale}>
              <mesh position={[0, 1, 0]}>
                <cylinderGeometry args={[0.2, 0.3, 2, 8]} />
                <meshStandardMaterial color="#4a2c2a" />
              </mesh>
              <mesh position={[0, 2.6, 0]}>
                <coneGeometry args={[1.2, 2.2, 7]} />
                <meshStandardMaterial color="#1f4a1c" flatShading />
              </mesh>
              <mesh position={[0, 3.5, 0]}>
                <coneGeometry args={[0.85, 1.6, 7]} />
                <meshStandardMaterial color="#2c6a2a" flatShading />
              </mesh>
            </group>
          ))}
        </group>
      );
    case 'SPACE':
      return (
        <group>
          <mesh>
            <sphereGeometry args={[50, 32, 32]} />
            <meshBasicMaterial color="#05070f" side={THREE.BackSide} />
          </mesh>
          {/* Stars — single Points draw call */}
          <points geometry={starGeometry}>
            <pointsMaterial color="white" size={0.12} sizeAttenuation />
          </points>

          {/* Ringed planet + moon (static) */}
          <mesh position={[-18, 8, -35]}>
            <sphereGeometry args={[6, 32, 32]} />
            <meshStandardMaterial color="#2b4c8c" roughness={0.9} />
          </mesh>
          <mesh position={[-18, 8, -35]} rotation={[Math.PI / 2.4, 0.2, 0]}>
            <ringGeometry args={[8, 11, 64]} />
            <meshBasicMaterial color={YELLOW} transparent opacity={0.3} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[16, 12, -30]}>
            <sphereGeometry args={[1.5, 16, 16]} />
            <meshStandardMaterial color="#9aa3b5" roughness={1} />
          </mesh>

          {/* Floating Platform with guide rings */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <circleGeometry args={[5, 48]} />
            <meshStandardMaterial color="#1b2238" metalness={0.8} roughness={0.25} />
          </mesh>
          <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[4.85, 5, 64]} />
            <meshBasicMaterial color={GREEN} />
          </mesh>
          <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[2.4, 2.45, 64]} />
            <meshBasicMaterial color={GREEN} transparent opacity={0.4} />
          </mesh>
        </group>
      );
    case 'CHINA_SHOP':
      return (
        <group>
          {/* Floor + runner carpet */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[15, 15]} />
            <meshStandardMaterial color="#5b2a6e" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[2, 10]} />
            <meshStandardMaterial color="#b8324a" roughness={0.95} envMapIntensity={0.2} />
          </mesh>

          {/* Walls + wainscot */}
          <mesh position={[0, 2.5, -5]} receiveShadow>
            <planeGeometry args={[15, 5]} />
            <meshStandardMaterial color="#f3e9dc" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[0, 0.55, -4.99]} receiveShadow>
            <planeGeometry args={[15, 1.1]} />
            <meshStandardMaterial color="#6b3d7a" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[-7.5, 2.5, 2.5]} rotation={[0, Math.PI / 2, 0]} receiveShadow>
            <planeGeometry args={[15, 5]} />
            <meshStandardMaterial color="#f3e9dc" roughness={0.95} envMapIntensity={0.2} />
          </mesh>
          <mesh position={[7.5, 2.5, 2.5]} rotation={[0, -Math.PI / 2, 0]} receiveShadow>
            <planeGeometry args={[15, 5]} />
            <meshStandardMaterial color="#f3e9dc" roughness={0.95} envMapIntensity={0.2} />
          </mesh>

          {/* Display plates on the back wall (above the pot line) */}
          {WALL_PLATES_X.map((x) => (
            <group key={x} position={[x, 3.2, -4.98]}>
              <mesh>
                <circleGeometry args={[0.28, 24]} />
                <meshStandardMaterial color="#ffffff" roughness={0.2} />
              </mesh>
              <mesh position={[0, 0, 0.002]}>
                <ringGeometry args={[0.18, 0.22, 24]} />
                <meshStandardMaterial color={x === 0 ? YELLOW : '#3a6ea5'} />
              </mesh>
            </group>
          ))}

          {/* Shelves */}
          {[-2, 0, 2].map((x) => (
            <group key={x} position={[x, 0, -4]}>
              <mesh position={[0, 1.45, 0]} castShadow receiveShadow>
                <boxGeometry args={[1.5, 0.1, 1]} />
                <meshStandardMaterial color="#e67e22" />
              </mesh>
              {/* Lower shelf with static china (below the pot line) */}
              <mesh position={[0, 0.75, 0]} receiveShadow>
                <boxGeometry args={[1.5, 0.08, 1]} />
                <meshStandardMaterial color="#e67e22" />
              </mesh>
              <mesh position={[-0.4, 0.965, 0]}>
                <cylinderGeometry args={[0.1, 0.14, 0.35, 12]} />
                <meshStandardMaterial color="#3a6ea5" roughness={0.2} />
              </mesh>
              <mesh position={[0.3, 0.97, -0.2]} rotation={[Math.PI / 2 - 0.2, 0, 0]}>
                <cylinderGeometry args={[0.18, 0.18, 0.02, 20]} />
                <meshStandardMaterial color="#f5f5f5" roughness={0.2} />
              </mesh>
              {/* Shelf legs */}
              <mesh position={[-0.7, 0.7, 0.4]} castShadow>
                <boxGeometry args={[0.1, 1.4, 0.1]} />
                <meshStandardMaterial color="#d35400" />
              </mesh>
              <mesh position={[0.7, 0.7, 0.4]} castShadow>
                <boxGeometry args={[0.1, 1.4, 0.1]} />
                <meshStandardMaterial color="#d35400" />
              </mesh>
            </group>
          ))}
        </group>
      );
    case 'PASSTHROUGH':
      return null; // Empty environment for MR
    default:
      return null;
  }
}
