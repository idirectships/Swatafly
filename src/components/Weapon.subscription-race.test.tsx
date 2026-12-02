import { beforeEach, expect, it, vi } from 'vitest';
import { Object3D, Vector3 } from 'three';

let frame: (() => void) | null = null;
let pendingEffect: (() => void | (() => void)) | null = null;
let layoutEffect: (() => void | (() => void)) | null = null;
let layoutCleanup: (() => void) | undefined;
let controllerVisible = true;
type FocusState = { controllerVisible: boolean };
const focusListeners = new Set<(state: FocusState, previousState: FocusState) => void>();
const controllerObject = new Object3D();
const controller = { type: 'controller', object: controllerObject };
const refs: Array<{ current: unknown }> = [];
let refCursor = 0;

vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: () => void) => {
    frame = callback;
  },
}));

vi.mock('@react-three/xr', () => ({ useXRInputSourceStates: () => [controller] }));

vi.mock('../xr/useVRCLifecycle', () => ({
  useXRFocusStore: Object.assign(
    (select: (state: FocusState) => unknown) => select({ controllerVisible }),
    {
      getState: () => ({ controllerVisible }),
      subscribe: (listener: (state: FocusState, previousState: FocusState) => void) => {
        focusListeners.add(listener);
        return () => focusListeners.delete(listener);
      },
    },
  ),
}));

vi.mock('../hooks/useHaptics', () => ({ useHaptics: () => undefined }));
vi.mock('../hooks/gameEvents', () => ({ emitGameEvent: vi.fn() }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useEffect: (effect: () => void | (() => void)) => {
      pendingEffect = effect;
    },
    useLayoutEffect: (effect: () => void | (() => void)) => {
      layoutEffect = effect;
      const cleanup = effect();
      layoutCleanup = typeof cleanup === 'function' ? cleanup : undefined;
    },
    useRef: <T,>(initial: T) => {
      const index = refCursor++;
      if (!refs[index]) refs[index] = { current: initial };
      return refs[index] as { current: T };
    },
  };
});

import { Weapon } from './Weapon';

function renderWeapon(props: Parameters<typeof Weapon>[0]) {
  refCursor = 0;
  Weapon(props);
}

function setControllerVisible(visible: boolean) {
  const previousState = { controllerVisible };
  controllerVisible = visible;
  const state = { controllerVisible };
  for (const listener of focusListeners) listener(state, previousState);
}

beforeEach(() => {
  frame = null;
  pendingEffect = null;
  layoutEffect = null;
  layoutCleanup = undefined;
  controllerVisible = true;
  focusListeners.clear();
  refs.splice(0);
  refCursor = 0;
  controllerObject.position.set(0, 0, 0);
  controllerObject.updateMatrixWorld(true);
});

it('does not retain a visible pose when focus hides before the passive subscription attaches', () => {
  const onHit = vi.fn();
  const props = {
    type: 'SLIPPER' as const,
    flies: [{ id: 'subscription-race', position: new Vector3(0, 0, 0), positionReady: true }],
    onHit,
  };

  controllerObject.position.set(-2, 0, 0);
  controllerObject.updateMatrixWorld(true);
  renderWeapon(props);
  frame!();

  setControllerVisible(false);
  pendingEffect?.();
  controllerObject.position.set(2, 0, 0);
  controllerObject.updateMatrixWorld(true);
  setControllerVisible(true);
  renderWeapon(props);
  frame!();

  expect(onHit).not.toHaveBeenCalled();
});

it('reconciles focus when the layout subscription reconnects while already hidden', () => {
  const onHit = vi.fn();
  const props = {
    type: 'SLIPPER' as const,
    flies: [{ id: 'layout-reconnect', position: new Vector3(0, 0, 0), positionReady: true }],
    onHit,
  };

  controllerObject.position.set(-2, 0, 0);
  controllerObject.updateMatrixWorld(true);
  renderWeapon(props);
  frame!();

  layoutCleanup?.();
  setControllerVisible(false);
  controllerObject.position.set(2, 0, 0);
  controllerObject.updateMatrixWorld(true);
  const cleanup = layoutEffect?.();
  layoutCleanup = typeof cleanup === 'function' ? cleanup : undefined;

  setControllerVisible(true);
  renderWeapon(props);
  frame!();

  expect(onHit).not.toHaveBeenCalled();
});
