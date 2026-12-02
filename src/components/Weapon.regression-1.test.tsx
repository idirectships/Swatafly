// Regression: ISSUE-001 — high-velocity controllers tunneled through fly targets
// Found by /qa on 2026-08-25
// Report: .gstack/qa-reports/qa-report-swatafly-vr-physics-2026-08-25.md
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Object3D, Vector3 } from 'three';

let frame: (() => void) | null = null;
const controllerObject = new Object3D();
const controller = { type: 'controller', object: controllerObject };
const leftControllerObject = new Object3D();
const leftController = { type: 'controller', object: leftControllerObject };
const inputSources = [controller];
let controllerVisible = true;
type FocusState = { controllerVisible: boolean };
const focusListeners = new Set<(state: FocusState, previousState: FocusState) => void>();
const refs: Array<{ current: unknown }> = [];
let refCursor = 0;

vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: () => void) => {
    frame = callback;
  },
}));

vi.mock('@react-three/xr', () => ({
  useXRInputSourceStates: () => inputSources,
}));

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
    useEffect: (effect: () => void | (() => void)) => effect(),
    useLayoutEffect: (effect: () => void | (() => void)) => effect(),
    useRef: <T,>(initial: T) => {
      const index = refCursor++;
      if (!refs[index]) refs[index] = { current: initial };
      return refs[index] as { current: T };
    },
  };
});

import { Weapon } from './Weapon';
import { emitGameEvent } from '../hooks/gameEvents';

function renderWeapon(props: Parameters<typeof Weapon>[0]) {
  refCursor = 0;
  return Weapon(props);
}

function setControllerVisible(visible: boolean) {
  const previousState = { controllerVisible };
  controllerVisible = visible;
  const state = { controllerVisible };
  for (const listener of focusListeners) listener(state, previousState);
}

describe('Weapon swept world-space collision regression', () => {
  beforeEach(() => {
    frame = null;
    refs.splice(0);
    focusListeners.clear();
    refCursor = 0;
    vi.mocked(emitGameEvent).mockClear();
    controllerVisible = true;
    inputSources.splice(0, inputSources.length, controller);
    controllerObject.position.set(0, 0, 0);
    leftControllerObject.position.set(0, 0, 0);
    controllerObject.updateMatrixWorld(true);
    leftControllerObject.updateMatrixWorld(true);
  });

  it('hits once when a controller crosses a fly between rendered endpoints', () => {
    const onHit = vi.fn();
    controllerObject.position.set(-2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon({
      type: 'SLIPPER',
      flies: [{ id: 'speedy-1', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    });

    frame!();
    expect(onHit).not.toHaveBeenCalled();

    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(1);

    frame!();
    expect(onHit).toHaveBeenCalledTimes(1);
  });

  it('preserves the strict 0.6 fly-radius boundary', () => {
    const onHit = vi.fn();
    controllerObject.position.set(0.6, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon({
      type: 'SLIPPER',
      flies: [{ id: 'boundary-1', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    });

    frame!();
    expect(onHit).not.toHaveBeenCalled();

    controllerObject.position.set(0.599, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(1);
  });

  it('does not fabricate a sweep from the origin on the first sample', () => {
    const onHit = vi.fn();
    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon({
      type: 'SLIPPER',
      flies: [{ id: 'origin-1', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    });

    frame!();
    expect(onHit).not.toHaveBeenCalled();
  });

  it('evaluates left and right controller sweeps independently', () => {
    const onHit = vi.fn();
    inputSources.splice(0, inputSources.length, leftController, controller);
    leftControllerObject.position.set(-2, 0, 0);
    controllerObject.position.set(-2, 0, 0);
    leftControllerObject.updateMatrixWorld(true);
    controllerObject.updateMatrixWorld(true);
    renderWeapon({
      type: 'SLIPPER',
      flies: [{ id: 'two-hands', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    });

    frame!();
    leftControllerObject.position.set(2, 0, 0);
    leftControllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(1);

    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(2);
  });

  it('hits each simultaneous target once along the same swept path', () => {
    const onHit = vi.fn();
    controllerObject.position.set(-2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon({
      type: 'SLIPPER',
      flies: [
        { id: 'multi-left', position: new Vector3(-0.5, 0, 0), positionReady: true },
        { id: 'multi-right', position: new Vector3(0.5, 0, 0), positionReady: true },
      ],
      onHit,
    });

    frame!();
    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit.mock.calls).toEqual([['multi-left'], ['multi-right']]);

    frame!();
    expect(onHit).toHaveBeenCalledTimes(2);
  });

  it('clears a despawned contact and allows the same id to re-enter later', () => {
    const onHit = vi.fn();
    const flies = [{ id: 'returning', position: new Vector3(0, 0, 0), positionReady: true }];
    controllerObject.position.set(-2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon({ type: 'SLIPPER', flies, onHit });

    frame!();
    controllerObject.position.set(0, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(1);

    flies.splice(0, 1);
    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    flies.push({ id: 'returning', position: new Vector3(0, 0, 0), positionReady: true });
    controllerObject.position.set(0, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit).toHaveBeenCalledTimes(2);
  });

  it('sweeps static pots and preserves a parallel strict-boundary miss', () => {
    const onHitPot = vi.fn();
    controllerObject.position.set(0, -1, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon({
      type: 'SLIPPER',
      flies: [],
      pots: [{ id: 'pot-1', position: new Vector3(0, 0, 0) }],
      onHit: vi.fn(),
      onHitPot,
    });

    frame!();
    controllerObject.position.set(0, 1, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHitPot).toHaveBeenCalledOnce();

    controllerObject.position.set(2, 1, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    controllerObject.position.set(2, -1, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    controllerObject.position.set(0.5, -1, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    controllerObject.position.set(0.5, 1, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHitPot).toHaveBeenCalledOnce();
  });

  it('does not bridge controller motion while focus is hidden', () => {
    const onHit = vi.fn();
    const props = {
      type: 'SLIPPER' as const,
      flies: [{ id: 'focus-target', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    };
    controllerObject.position.set(-2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon(props);
    frame!();

    controllerVisible = false;
    renderWeapon(props);
    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();
    expect(onHit).not.toHaveBeenCalled();

    controllerVisible = true;
    renderWeapon(props);
    frame!();
    expect(onHit).not.toHaveBeenCalled();
  });

  it('invalidates sweep history when focus hides without another rendered frame', () => {
    const onHit = vi.fn();
    const props = {
      type: 'SLIPPER' as const,
      flies: [{ id: 'no-hidden-frame', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    };
    controllerObject.position.set(-2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon(props);
    frame!();

    setControllerVisible(false);
    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    setControllerVisible(true);
    renderWeapon(props);
    frame!();

    expect(onHit).not.toHaveBeenCalled();
  });

  it('rejects one trailing frame after focus hides before hidden motion resumes', () => {
    const onHit = vi.fn();
    const onHitPot = vi.fn();
    const props = {
      type: 'SLIPPER' as const,
      flies: [{ id: 'trailing-frame-fly', position: new Vector3(0, 0, 0), positionReady: true }],
      pots: [{ id: 'trailing-frame-pot', position: new Vector3(0, 0, 0) }],
      onHit,
      onHitPot,
    };
    controllerObject.position.set(-2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon(props);
    frame!();

    setControllerVisible(false);
    frame!();
    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    setControllerVisible(true);
    renderWeapon(props);
    frame!();

    expect(onHit).not.toHaveBeenCalled();
    expect(onHitPot).not.toHaveBeenCalled();
    expect(emitGameEvent).not.toHaveBeenCalled();

    controllerObject.position.set(0, 0, 0);
    controllerObject.updateMatrixWorld(true);
    frame!();

    expect(onHit).toHaveBeenCalledOnce();
    expect(onHitPot).toHaveBeenCalledOnce();
    expect(emitGameEvent).toHaveBeenCalledWith({ type: 'weaponSwing', weapon: 'SLIPPER' });
  });

  it('does not bridge controller motion across disconnect and reconnect', () => {
    const onHit = vi.fn();
    const props = {
      type: 'SLIPPER' as const,
      flies: [{ id: 'reconnect-target', position: new Vector3(0, 0, 0), positionReady: true }],
      onHit,
    };
    controllerObject.position.set(-2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    renderWeapon(props);
    frame!();

    inputSources.splice(0);
    renderWeapon(props);
    frame!();
    controllerObject.position.set(2, 0, 0);
    controllerObject.updateMatrixWorld(true);
    inputSources.push(controller);
    renderWeapon(props);
    frame!();
    expect(onHit).not.toHaveBeenCalled();
  });
});
