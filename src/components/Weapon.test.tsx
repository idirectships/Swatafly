import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Object3D, Vector3 } from 'three';

let frame: (() => void) | null = null;
const controllerRig = new Object3D();
const controllerObject = new Object3D();
controllerRig.add(controllerObject);
const controller = {
  type: 'controller',
  object: controllerObject,
};

vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: () => void) => {
    frame = callback;
  },
}));

vi.mock('@react-three/xr', () => ({
  useXRInputSourceStates: () => [controller],
}));

vi.mock('../xr/useVRCLifecycle', () => ({
  useXRFocusStore: Object.assign(
    (select: (state: { controllerVisible: boolean }) => unknown) =>
      select({ controllerVisible: true }),
    {
      getState: () => ({ controllerVisible: true }),
      subscribe: () => () => undefined,
    },
  ),
}));

vi.mock('../hooks/useHaptics', () => ({ useHaptics: () => undefined }));
vi.mock('../hooks/gameEvents', () => ({ emitGameEvent: vi.fn() }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useEffect: (effect: () => void | (() => void)) => effect(),
    useLayoutEffect: (effect: () => void | (() => void)) => effect(),
    useRef: <T,>(initial: T) => ({ current: initial }),
  };
});

import { Weapon } from './Weapon';

describe('Weapon controller contact edges', () => {
  beforeEach(() => {
    frame = null;
    controllerRig.position.set(0, 0, 0);
    controllerObject.position.set(0, 0, 0);
    controllerRig.updateMatrixWorld(true);
  });

  it('uses the controller world pose and emits one hit per contact edge', () => {
    const onHit = vi.fn();

    controllerRig.position.set(10, 10, 10);
    controllerRig.updateMatrixWorld(true);
    Weapon({
      type: 'SLIPPER',
      flies: [{ id: 'tank-1', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    });
    expect(frame).not.toBeNull();

    frame!();
    expect(onHit).not.toHaveBeenCalled();

    controllerRig.position.set(0, 0, 0);
    controllerRig.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(1);

    frame!();
    expect(onHit).toHaveBeenCalledTimes(1);

    controllerRig.position.set(10, 10, 10);
    controllerRig.updateMatrixWorld(true);
    frame!();
    controllerRig.position.set(0, 0, 0);
    controllerRig.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(2);
  });

  it('does not collide with a fly before its real position is published', () => {
    const onHit = vi.fn();

    Weapon({
      type: 'SLIPPER',
      flies: [{ id: 'new-fly', position: new Vector3(0, 0, 0), positionReady: false }],
      onHit,
    });

    frame!();
    expect(onHit).not.toHaveBeenCalled();
  });
});
