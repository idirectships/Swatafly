import { useFrame } from '@react-three/fiber';
import { useXRInputSourceStates } from '@react-three/xr';
import type { XRInputSourceState, XRControllerState } from '@pmndrs/xr';
import { useLayoutEffect, useRef } from 'react';
import { Vector3 } from 'three';
import { WeaponType } from '../hooks/useGameStore';
import { emitGameEvent } from '../hooks/gameEvents';
import { useHaptics } from '../hooks/useHaptics';
// VRC.Quest.Input.4: hide controllers + stop collision when session is blurred.
import { useXRFocusStore } from '../xr/useVRCLifecycle';

interface WeaponProps {
  type: WeaponType;
  flies: { id: string; position: Vector3; positionReady: boolean }[];
  pots?: { id: string; position: Vector3 }[];
  onHit: (id: string) => void;
  onHitPot?: (id: string) => void;
}

interface ControllerContacts {
  previous: Set<string>;
  current: Set<string>;
  worldPosition: Vector3;
  previousWorldPosition: Vector3;
  hasPreviousWorldPosition: boolean;
}

function invalidateContactHistory(contacts: Map<XRInputSourceState, ControllerContacts>): void {
  for (const contact of contacts.values()) {
    contact.previous.clear();
    contact.current.clear();
    contact.hasPreviousWorldPosition = false;
  }
}

declare global {
  interface Window {
    __e2eControllerWorldPoses?: Partial<Record<XRHandedness, { x: number; y: number; z: number }>>;
  }
}

const E2E_ENABLED =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e');

/** Narrow an XRInputSourceState to a controller with a visible Object3D. */
function asController(input: XRInputSourceState): XRControllerState | null {
  if (input.type === 'controller' && input.object != null) {
    return input as XRControllerState;
  }
  return null;
}

function segmentPointDistanceSquared(start: Vector3, end: Vector3, point: Vector3): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  if (lengthSquared === 0) return start.distanceToSquared(point);

  const projection =
    ((point.x - start.x) * dx + (point.y - start.y) * dy + (point.z - start.z) * dz) /
    lengthSquared;
  const t = Math.max(0, Math.min(1, projection));
  const closestX = start.x + dx * t;
  const closestY = start.y + dy * t;
  const closestZ = start.z + dz * t;
  const pointDx = point.x - closestX;
  const pointDy = point.y - closestY;
  const pointDz = point.z - closestZ;
  return pointDx * pointDx + pointDy * pointDy + pointDz * pointDz;
}

function sweptContact(
  contact: ControllerContacts,
  targetPosition: Vector3,
  radius: number,
): boolean {
  const radiusSquared = radius * radius;
  if (contact.worldPosition.distanceToSquared(targetPosition) < radiusSquared) return true;
  return (
    contact.hasPreviousWorldPosition &&
    segmentPointDistanceSquared(
      contact.previousWorldPosition,
      contact.worldPosition,
      targetPosition,
    ) < radiusSquared
  );
}

export function Weapon({ type, flies, pots = [], onHit, onHitPot }: WeaponProps) {
  const inputSources = useXRInputSourceStates();

  // VRC.Quest.Input.4: suppress collision + visuals when session loses input focus.
  const controllerVisible = useXRFocusStore((s) => s.controllerVisible);

  // Per-controller contact edges. Each target is hit once when contact begins;
  // sustained overlap cannot consume health every rendered frame. The two sets
  // swap roles after each frame so the hot loop reuses them without allocation.
  const contactRef = useRef<Map<XRInputSourceState, ControllerContacts>>(new Map());

  // WebXR can stop delivering frames while hidden. Invalidate the last visible
  // pose synchronously at the focus-store boundary, before any later visible
  // frame could sweep across motion that occurred behind the system overlay.
  useLayoutEffect(() => {
    const unsubscribe = useXRFocusStore.subscribe((state, previousState) => {
      if (previousState.controllerVisible && !state.controllerVisible) {
        invalidateContactHistory(contactRef.current);
      }
    });
    if (!useXRFocusStore.getState().controllerVisible) {
      invalidateContactHistory(contactRef.current);
    }
    return unsubscribe;
  }, []);

  // Tracks the most recent controller that fired a weaponSwing rising edge.
  // useHaptics reads this to know which controller to pulse on kill/swing events.
  const swingCtrlRef = useRef<XRControllerState | null>(null);

  // Mount haptic subscriptions for the lifetime of this component.
  useHaptics(inputSources, swingCtrlRef);

  // Collision logic for VR controllers — gated by VRC.Quest.Input.4 focus flag.
  useFrame(() => {
    // When the session is blurred (Universal Menu over the app), skip all
    // collision checks so stray motion during the system overlay can't score hits.
    if (!useXRFocusStore.getState().controllerVisible) {
      invalidateContactHistory(contactRef.current);
      return;
    }

    const contacts = contactRef.current;
    for (const source of contacts.keys()) {
      if (!inputSources.some((active) => active === source)) contacts.delete(source);
    }
    for (const raw of inputSources) {
      const ctrl = asController(raw);
      if (!ctrl || !ctrl.object) continue;

      let contact = contacts.get(raw);
      if (!contact) {
        contact = {
          previous: new Set(),
          current: new Set(),
          worldPosition: new Vector3(),
          previousWorldPosition: new Vector3(),
          hasPreviousWorldPosition: false,
        };
        contacts.set(raw, contact);
      }
      const controllerPos = ctrl.object.getWorldPosition(contact.worldPosition);
      contact.current.clear();
      let startedContact = false;

      if (E2E_ENABLED) {
        const handedness = ctrl.inputSource?.handedness;
        if (handedness === 'left' || handedness === 'right') {
          const poses = (window.__e2eControllerWorldPoses ??= {});
          poses[handedness] = {
            x: controllerPos.x,
            y: controllerPos.y,
            z: controllerPos.z,
          };
        }
      }

      // Sweep between rendered world poses so fast controller motion cannot
      // tunnel through a target when neither frame endpoint is inside it.
      for (const fly of flies) {
        if (!fly.positionReady) continue;
        const endpointContact = controllerPos.distanceToSquared(fly.position) < 0.6 * 0.6;
        if (sweptContact(contact, fly.position, 0.6)) {
          const key = `fly:${fly.id}`;
          if (endpointContact) contact.current.add(key);
          if (!contact.previous.has(key)) {
            startedContact = true;
            onHit(fly.id);
          }
        }
      }

      // Pots use the same swept world-space contact with their smaller radius.
      for (const pot of pots) {
        const endpointContact = controllerPos.distanceToSquared(pot.position) < 0.5 * 0.5;
        if (sweptContact(contact, pot.position, 0.5)) {
          const key = `pot:${pot.id}`;
          if (endpointContact) contact.current.add(key);
          if (!contact.previous.has(key) && onHitPot) {
            startedContact = true;
            onHitPot(pot.id);
          }
        }
      }

      // --- Feel seam: rising edge of contact = one swing. Reset when clear. ---
      if (startedContact && contact.previous.size === 0) {
        // Record which controller fired this swing so haptics can target it.
        swingCtrlRef.current = ctrl;
        emitGameEvent({ type: 'weaponSwing', weapon: type });
      }

      contact.previousWorldPosition.copy(controllerPos);
      contact.hasPreviousWorldPosition = true;

      const previous = contact.previous;
      contact.previous = contact.current;
      contact.current = previous;
    }
  });

  const getWeaponModel = () => {
    switch (type) {
      case 'SLIPPER':
        return (
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <boxGeometry args={[0.2, 0.4, 0.05]} />
            <meshStandardMaterial color="pink" />
          </mesh>
        );
      case 'FLY_SWATTER':
        return (
          <group>
            <mesh position={[0, 0.3, 0]}>
              <boxGeometry args={[0.2, 0.2, 0.01]} />
              <meshStandardMaterial color="blue" wireframe />
            </mesh>
            <mesh position={[0, 0.1, 0]}>
              <boxGeometry args={[0.02, 0.4, 0.02]} />
              <meshStandardMaterial color="gray" />
            </mesh>
          </group>
        );
      case 'BAGUETTE':
        return (
          <mesh rotation={[0, 0, 0]}>
            <capsuleGeometry args={[0.05, 0.6, 4, 8]} />
            <meshStandardMaterial color="#d4a373" />
          </mesh>
        );
      case 'FRYING_PAN':
        return (
          <group rotation={[Math.PI / 2, 0, 0]}>
            <mesh>
              <cylinderGeometry args={[0.2, 0.2, 0.05, 32]} />
              <meshStandardMaterial color="#333" />
            </mesh>
            <mesh position={[0, -0.3, 0]}>
              <boxGeometry args={[0.05, 0.4, 0.02]} />
              <meshStandardMaterial color="#222" />
            </mesh>
          </group>
        );
      case 'NEWSPAPER':
        return (
          <group rotation={[Math.PI / 2, 0, 0]}>
            <mesh position={[0, 0.2, 0]}>
              <cylinderGeometry args={[0.08, 0.08, 0.6, 16]} />
              <meshStandardMaterial color="#ecf0f1" />
            </mesh>
            {/* Rubber band */}
            <mesh position={[0, 0.1, 0]}>
              <cylinderGeometry args={[0.085, 0.085, 0.02, 16]} />
              <meshStandardMaterial color="#e74c3c" />
            </mesh>
          </group>
        );
      case 'ELECTRIC_RACKET':
        return (
          <group>
            <mesh position={[0, 0.3, 0]}>
              <cylinderGeometry args={[0.15, 0.15, 0.02, 32]} />
              <meshStandardMaterial color="#f1c40f" wireframe />
            </mesh>
            <mesh position={[0, 0.1, 0]}>
              <boxGeometry args={[0.03, 0.4, 0.03]} />
              <meshStandardMaterial color="#2c3e50" />
            </mesh>
          </group>
        );
      case 'MAGNIFYING_GLASS':
        return (
          <group>
            <mesh position={[0, 0.3, 0]}>
              <cylinderGeometry args={[0.15, 0.15, 0.02, 32]} />
              <meshStandardMaterial color="#bdc3c7" transparent opacity={0.6} />
            </mesh>
            <mesh position={[0, 0.25, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.15, 0.02, 16, 32]} />
              <meshStandardMaterial color="#7f8c8d" />
            </mesh>
            <mesh position={[0, 0.05, 0]}>
              <cylinderGeometry args={[0.02, 0.02, 0.3, 16]} />
              <meshStandardMaterial color="#8e44ad" />
            </mesh>
          </group>
        );
      case 'FREEZE_RAY':
        return (
          <group>
            <mesh position={[0, 0.2, 0.1]}>
              <boxGeometry args={[0.1, 0.1, 0.4]} />
              <meshStandardMaterial color="#3498db" />
            </mesh>
            <mesh position={[0, 0.05, 0]} rotation={[Math.PI / 8, 0, 0]}>
              <cylinderGeometry args={[0.03, 0.03, 0.2]} />
              <meshStandardMaterial color="#2980b9" />
            </mesh>
            {/* Beam */}
            <mesh position={[0, 0.2, -5]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.02, 0.1, 10]} />
              <meshStandardMaterial
                color="#00ffff"
                emissive="#00ffff"
                emissiveIntensity={2}
                transparent
                opacity={0.3}
              />
            </mesh>
          </group>
        );
      case 'GOLDEN_SWATTER':
        return (
          <group>
            <mesh position={[0, 0.4, 0]}>
              <boxGeometry args={[0.25, 0.25, 0.02]} />
              <meshStandardMaterial color="#f1c40f" metalness={1} roughness={0.2} wireframe />
            </mesh>
            <mesh position={[0, 0.15, 0]}>
              <cylinderGeometry args={[0.02, 0.02, 0.5]} />
              <meshStandardMaterial color="#f39c12" metalness={0.8} roughness={0.3} />
            </mesh>
          </group>
        );
      case 'LASER':
        return (
          <group>
            <mesh>
              <cylinderGeometry args={[0.02, 0.02, 0.2]} />
              <meshStandardMaterial color="black" />
            </mesh>
            <mesh position={[0, 5, 0]}>
              <cylinderGeometry args={[0.005, 0.005, 10]} />
              <meshStandardMaterial
                color="red"
                emissive="red"
                emissiveIntensity={5}
                transparent
                opacity={0.5}
              />
            </mesh>
          </group>
        );
      default:
        return null;
    }
  };

  // VRC.Quest.Input.4: hide weapon/controller visuals when the session is blurred.
  if (!controllerVisible) return null;

  return (
    <>
      {inputSources.map((raw, i) => {
        const ctrl = asController(raw);
        if (!ctrl || !ctrl.object) return null;
        return (
          <group key={i} position={ctrl.object.position} quaternion={ctrl.object.quaternion}>
            {getWeaponModel()}
          </group>
        );
      })}
    </>
  );
}
