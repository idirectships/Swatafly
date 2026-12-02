import { writeFile } from 'node:fs/promises';
import {
  captureXRSessions,
  collectIssues,
  isFaviconIssue,
  expect,
  seedPage,
  test,
  waitForXRReady,
  waitForControllerPose,
} from './helpers';

/**
 * Virtual WebXR suite — Meta Quest 3 emulation via iwer (Immersive Web
 * Emulation Runtime), installed directly in E2E mode so the wrapper's
 * incompatible decorative DevUI/Three.js renderer is not part of the proof.
 *
 * Drives the REAL iwer XRDevice (window.__xrStore.getState().emulator):
 * controller pose + trigger button, session visibility hidden/visible, and
 * session end. NO hardware proof — simulation-level evidence only.
 * Physical haptics remain a headset-only HOLD; IWER actuator pulse proves the
 * graceful fallback path only.
 */

async function waitForSeam(page: import('@playwright/test').Page) {
  await expect
    .poll(async () => page.evaluate(() => Boolean((window as any).__useGameStore)), {
      timeout: 15_000,
    })
    .toBe(true);
}

/** Prove the native XR listener and the game simulation are both live without
 * using the transient, killable fly-target registry as a readiness barrier. */
async function waitForLifecycleSimulationReady(page: import('@playwright/test').Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const lifecycle = (window as any).__e2eVRCLifecycle;
        const game = (window as any).__useGameStore.getState();
        return Boolean(
          lifecycle?.mounted &&
          lifecycle?.sessionBound &&
          lifecycle?.bindCount === 1 &&
          game.isStarted &&
          game.insectsSpawned > 0,
        );
      }),
    )
    .toBe(true);
}

/** Wait for the real Canvas XR manager, click the real DOM entry control once,
 * then prove the exact granted session becomes renderer-bound. */
async function enterVR(page: import('@playwright/test').Page) {
  const button = page.getByRole('button', { name: 'ENTER VR' });
  await page.waitForFunction(() => Boolean((window as any).__xrE2E?.managerReady), null, {
    timeout: 30_000,
    polling: 100,
  });
  await captureXRSessions(page);
  await button.click();
  try {
    await page.waitForFunction(
      () => {
        const sessions = (window as any).__xrSessions ?? [];
        const bound = (window as any).__xrStore.getState().session;
        return sessions.length === 1 && sessions[0] === bound;
      },
      null,
      { timeout: 60_000, polling: 100 },
    );
  } catch (error) {
    const state = await page.evaluate(() => ({
      manager: (window as any).__xrE2E,
      capture: (window as any).__xrSessionCapture,
      capturedSessions: ((window as any).__xrSessions ?? []).length,
      rendererBound: Boolean((window as any).__xrStore.getState().session),
    }));
    throw new Error(
      `ENTER VR did not bind its granted session: ${JSON.stringify(state)}; ${String(error)}`,
    );
  }
}

test.describe('virtual WebXR (iwer Quest 3 emulation)', () => {
  test('iwer injects a supported immersive-vr device and the store exposes the XRDevice', async ({
    page,
  }) => {
    const issues = collectIssues(page);
    await seedPage(page, { e2e: 'xr' });
    await waitForSeam(page);
    await waitForXRReady(page);
    const state = await page.evaluate(async () => {
      const emulator = (window as any).__xrStore?.getState()?.emulator;
      return {
        vr: await (navigator as any).xr.isSessionSupported('immersive-vr'),
        emulatorName: emulator?.name ?? null,
        hasControllers: Boolean(emulator?.controllers?.right),
        sessionModes: emulator?.supportedSessionModes ?? null,
      };
    });
    expect(state.vr).toBe(true);
    expect(state.emulatorName).toContain('Quest 3');
    expect(state.hasControllers).toBe(true);
    expect(state.sessionModes).toContain('immersive-vr');
    const real = issues.filter(
      (i) =>
        (i.type === 'error' || i.type === 'pageerror' || i.type === 'http') &&
        !isFaviconIssue(i),
    );
    expect(real, JSON.stringify(real, null, 2)).toEqual([]);
  });

  test('ENTER VR grants a session; synthetic controller pose + trigger drive real input events', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await seedPage(page, { e2e: 'xr' });
    await waitForSeam(page);
    await waitForXRReady(page);
    await page.evaluate(() => {
      (window as any).__xrStore.getState().emulator.controllers.right.connected = true;
    });
    await enterVR(page);
    const visibility = await page.evaluate(() => {
      const s: any = (window as any).__xrStore.getState().session;
      return s.visibilityState;
    });
    expect(visibility).toBe('visible');
    // iwer populates input sources on the first rendered frame.
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).__xrStore.getState().session.inputSources.length),
      )
      .toBeGreaterThan(0);

    // Drive the REAL iwer XRDevice: move the right controller, then press and
    // release its analog trigger (eventTrigger: 'select').
    const input = await page.evaluate(async () => {
      const device = (window as any).__xrStore.getState().emulator;
      const ctrl = device.controllers.right;
      const before = { x: ctrl.position.x, y: ctrl.position.y, z: ctrl.position.z };
      ctrl.position.set(0.4, 1.2, -0.3);
      const session: any = (window as any).__xrStore.getState().session;
      let selected = 0;
      session.addEventListener('select', () => {
        selected++;
      });
      ctrl.updateButtonValue('trigger', 1);
      await new Promise((r) => setTimeout(r, 300));
      ctrl.updateButtonValue('trigger', 0);
      await new Promise((r) => setTimeout(r, 300));
      const gp = session.inputSources[0]?.gamepad;
      return {
        poseBefore: before,
        poseAfter: { x: ctrl.position.x, y: ctrl.position.y, z: ctrl.position.z },
        selectEvents: selected,
        buttonValue: gp?.buttons?.[0]?.value,
        connected: device.controllers.right.connected,
      };
    });
    expect(input.poseAfter).not.toEqual(input.poseBefore);
    expect(input.selectEvents).toBeGreaterThanOrEqual(1);
    expect(input.connected).toBe(true);
  });

  test('a real XR controller collision kills through the score and combo transition', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await seedPage(page, { e2e: 'xr' });
    await waitForSeam(page);
    await waitForXRReady(page);

    // Start through the real player control before entering immersive mode;
    // once IWER presents, its XR canvas correctly owns pointer input.
    const startButton = page.getByRole('button', { name: /start game/i });
    await expect(startButton).toBeVisible();
    await startButton.click();
    await expect
      .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().isStarted))
      .toBe(true);

    await page.evaluate(() => {
      const controllers = (window as any).__xrStore.getState().emulator.controllers;
      controllers.left.connected = false;
      controllers.right.connected = true;
      controllers.right.position.set(100, 100, 100);
    });
    await enterVR(page);
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from((window as any).__xrStore.getState().session.inputSources).map(
            (source: any) => source.handedness,
          ),
        ),
      )
      .toEqual(['right']);
    await waitForLifecycleSimulationReady(page);

    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Object.values(((window as any).__e2eFlyTargets ?? {}) as Record<string, any>).some(
              (target: any) =>
                Number.isFinite(target.worldX) &&
                Number.isFinite(target.worldY) &&
                Number.isFinite(target.worldZ),
            ),
          ),
        { timeout: 20_000 },
      )
      .toBe(true);

    // An allocated pose at the origin is not evidence that the requested
    // controller move has reached the rendered XR frame.
    await page
      .waitForFunction(
        () => {
          const pose = (window as any).__e2eControllerWorldPoses?.right;
          return pose && Math.hypot(pose.x, pose.y, pose.z) > 10;
        },
        undefined,
        { timeout: process.env.CI ? 25_000 : 10_000 },
      )
      .catch(async (error) => {
        const diagnostic = await page.evaluate(() => {
          const state = (window as any).__xrStore.getState();
          const emuPos = state.emulator?.controllers?.right?.position;
          return {
            poses: (window as any).__e2eControllerWorldPoses,
            visibility: state.visibilityState,
            sessionVisibility: state.session?.visibilityState,
            sourceStates: state.inputSourceStates?.map((source: any) => ({
              type: source.type,
              handedness: source.inputSource?.handedness,
              position: source.object?.position?.toArray?.(),
              matrix: source.object?.matrixWorld?.elements,
              visible: source.object?.visible,
            })),
            emulatorPosition: emuPos ? [emuPos.x, emuPos.y, emuPos.z] : null,
          };
        });
        await testInfo.attach('far-controller-readiness.json', {
          body: JSON.stringify(diagnostic, null, 2),
          contentType: 'application/json',
        });
        throw error;
      });

    const farProof = await page.evaluate(async () => {
      const gameStore = (window as any).__useGameStore;
      const controller = (window as any).__xrStore.getState().emulator.controllers.right;
      controller.position.set(100, 100, 100);
      const before = gameStore.getState();
      for (let frame = 0; frame < 20; frame += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const after = gameStore.getState();
      return {
        before: { score: before.score, combo: before.combo },
        after: { score: after.score, combo: after.combo },
        worldPose: (window as any).__e2eControllerWorldPoses?.right ?? null,
      };
    });
    expect(farProof.after).toEqual(farProof.before);
    expect(farProof.worldPose).not.toBeNull();
    expect(
      Math.hypot(farProof.worldPose.x, farProof.worldPose.y, farProof.worldPose.z),
    ).toBeGreaterThan(10);

    const proof = await page.evaluate(async () => {
      const gameStore = (window as any).__useGameStore;
      const device = (window as any).__xrStore.getState().emulator;
      const controller = device.controllers.right;
      const initial = gameStore.getState();
      const expectedFarWorld = { ...(window as any).__e2eControllerWorldPoses.right };
      let scoreIncreaseTransitions = 0;
      let transition: null | {
        score: number;
        combo: number;
        sessionVisibility: string | null;
        sessionBound: boolean;
        controllerWorld: { x: number; y: number; z: number };
        targetWorld: { x: number; y: number; z: number };
        worldDistance: number;
      } = null;
      const unsubscribe = gameStore.subscribe((state: any, previousState: any) => {
        if (state.score > previousState.score) scoreIncreaseTransitions += 1;
        if (!transition && state.score > initial.score && state.combo > initial.combo) {
          const session = (window as any).__xrStore.getState().session;
          const controllerWorld = (window as any).__e2eControllerWorldPoses.right;
          const targets = Object.values(
            ((window as any).__e2eFlyTargets ?? {}) as Record<string, any>,
          ) as any[];
          const target = targets.reduce((closest: any, candidate: any) => {
            const candidateDistance = Math.hypot(
              controllerWorld.x - candidate.worldX,
              controllerWorld.y - candidate.worldY,
              controllerWorld.z - candidate.worldZ,
            );
            return !closest || candidateDistance < closest.distance
              ? { target: candidate, distance: candidateDistance }
              : closest;
          }, null);
          transition = {
            score: state.score,
            combo: state.combo,
            sessionVisibility: session?.visibilityState ?? null,
            sessionBound: Boolean(session),
            controllerWorld,
            targetWorld: {
              x: target.target.worldX,
              y: target.target.worldY,
              z: target.target.worldZ,
            },
            worldDistance: target.distance,
          };
          // End the deliberate contact in the same authoritative store
          // transition. The following frames then prove stability in empty
          // world space instead of allowing another fly to enter the radius.
          controller.position.set(100, 100, 100);
        }
      });

      // Enter and leave a real target in world space. Multi-hit flies receive
      // separate contact edges; no callback or score store is invoked directly.
      let selectedId: string | null = null;
      for (let attempt = 0; attempt < 100 && !transition; attempt += 1) {
        const targets = (window as any).__e2eFlyTargets ?? {};
        if (!selectedId || !targets[selectedId]) selectedId = Object.keys(targets)[0] ?? null;
        const target = selectedId ? targets[selectedId] : null;
        if (target) controller.position.set(target.worldX, target.worldY, target.worldZ);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (transition) break;
        controller.position.set(100, 100, 100);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }

      const scoreAtContact = gameStore.getState().score;
      const comboAtContact = gameStore.getState().combo;
      const scoreIncreaseTransitionsAtContact = scoreIncreaseTransitions;
      for (let frame = 0; frame < 5; frame += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const sustained = gameStore.getState();
      const worldPoseAfter = (window as any).__e2eControllerWorldPoses.right;
      unsubscribe();
      return {
        initial: { score: initial.score, combo: initial.combo },
        transition,
        sustained: {
          scoreAtContact,
          comboAtContact,
          scoreAfter: sustained.score,
          comboAfter: sustained.combo,
          scoreIncreaseTransitionsAtContact,
          scoreIncreaseTransitionsAfter: scoreIncreaseTransitions,
          controllerWorldAfter: worldPoseAfter,
          expectedFarWorld,
        },
      };
    });

    expect(
      proof.transition,
      'XR collision removed a fly without a score+combo transition',
    ).not.toBeNull();
    expect(proof.transition!.score).toBeGreaterThan(proof.initial.score);
    expect(proof.transition!.combo).toBeGreaterThan(proof.initial.combo);
    expect(proof.transition!.sessionBound).toBe(true);
    expect(proof.transition!.sessionVisibility).toBe('visible');
    expect(proof.transition!.worldDistance).toBeLessThan(0.6);
    expect(proof.sustained.scoreAfter).toBe(proof.sustained.scoreAtContact);
    expect(proof.sustained.scoreIncreaseTransitionsAtContact).toBeGreaterThan(0);
    expect(proof.sustained.scoreIncreaseTransitionsAfter).toBe(
      proof.sustained.scoreIncreaseTransitionsAtContact,
    );
    expect(
      Math.hypot(
        proof.sustained.controllerWorldAfter.x,
        proof.sustained.controllerWorldAfter.y,
        proof.sustained.controllerWorldAfter.z,
      ),
    ).toBeGreaterThan(10);
    expect(
      Math.hypot(
        proof.sustained.controllerWorldAfter.x - proof.sustained.expectedFarWorld.x,
        proof.sustained.controllerWorldAfter.y - proof.sustained.expectedFarWorld.y,
        proof.sustained.controllerWorldAfter.z - proof.sustained.expectedFarWorld.z,
      ),
    ).toBeLessThan(0.6);
    await testInfo.attach('xr-collision-score-combo', {
      body: Buffer.from(JSON.stringify(proof, null, 2)),
      contentType: 'application/json',
    });
  });

  test('a static collider sweep survives removal of a preceding scene sibling', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await seedPage(page, { e2e: 'xr' });
    await waitForSeam(page);
    await waitForXRReady(page);
    await page.getByRole('button', { name: 'CHINA SHOP' }).click();
    await page.getByRole('button', { name: /start game/i }).click();
    await expect
      .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().isStarted))
      .toBe(true);
    await page.evaluate(() => {
      const controllers = (window as any).__xrStore.getState().emulator.controllers;
      controllers.left.connected = true;
      controllers.right.connected = true;
      controllers.left.position.set(100, 100, 100);
      controllers.right.position.set(100, 100, 100);
    });
    await enterVR(page);
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from((window as any).__xrStore.getState().session.inputSources)
            .map((source: any) => source.handedness)
            .sort(),
        ),
      )
      .toEqual(['left', 'right']);
    await waitForLifecycleSimulationReady(page);
    await expect
      .poll(() =>
        page.evaluate(() =>
          ['left', 'right'].every((hand) =>
            Number.isFinite((window as any).__e2eControllerWorldPoses?.[hand]?.x),
          ),
        ),
      )
      .toBe(true);

    const proof = await page.evaluate(async () => {
      const game = (window as any).__useGameStore;
      const xr = (window as any).__xrStore;
      const controllers = xr.getState().emulator.controllers;
      const nextFrame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const frames = async (count: number) => {
        for (let frame = 0; frame < count; frame += 1) await nextFrame();
      };
      const pose = (hand: 'left' | 'right') => ({
        ...(window as any).__e2eControllerWorldPoses[hand],
      });
      const distance = (
        a: { x: number; y: number; z: number },
        b: { x: number; y: number; z: number },
      ) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

      const bases = {} as Record<'left' | 'right', { x: number; y: number; z: number }>;
      for (const hand of ['left', 'right'] as const) {
        controllers[hand].position.set(0, 0, 0);
        await frames(3);
        bases[hand] = pose(hand);
      }
      const setWorld = (hand: 'left' | 'right', desired: { x: number; y: number; z: number }) => {
        const base = bases[hand];
        controllers[hand].position.set(desired.x - base.x, desired.y - base.y, desired.z - base.z);
      };
      const moveWorld = async (
        hand: 'left' | 'right',
        desired: { x: number; y: number; z: number },
      ) => {
        setWorld(hand, desired);
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await nextFrame();
          const published = pose(hand);
          if (distance(published, desired) < 0.1) return published;
        }
        throw new Error(`controller pose was not published at ${JSON.stringify(desired)}`);
      };

      const target = { x: 0, y: 1.6, z: -4 };
      const start = { x: target.x, y: target.y - 1, z: target.z };
      await moveWorld('right', { x: 100, y: 100, z: 100 });
      await moveWorld('right', { x: 0, y: 100, z: 100 });
      await moveWorld('right', { x: 0, y: start.y, z: 100 });
      const startWorld = await moveWorld('right', start);

      // Remove p1 after right has published its start endpoint. The subsequent
      // right-hand jump must still sweep p2 after React commits the p1 removal.
      await moveWorld('left', { x: 100, y: 100, z: 100 });
      await moveWorld('left', { x: -2, y: 100, z: 100 });
      await moveWorld('left', { x: -2, y: 1.6, z: 100 });
      await moveWorld('left', { x: -2, y: 1.6, z: -4 });
      await frames(2);
      const readinessBrokenItems = game.getState().brokenItems;
      if (readinessBrokenItems !== 1) throw new Error('preceding pot did not break exactly once');

      const stateAtStart = xr
        .getState()
        .inputSourceStates.find((entry: any) => entry.inputSource?.handedness === 'right');
      const beforeSweep = game.getState().brokenItems;
      const end = { x: target.x, y: target.y + 1, z: target.z };
      const endWorld = await moveWorld('right', end);
      let sweepCommitFrames = 0;
      while (game.getState().brokenItems === beforeSweep && sweepCommitFrames < 30) {
        await nextFrame();
        sweepCommitFrames += 1;
      }
      const stateAtEnd = xr
        .getState()
        .inputSourceStates.find((entry: any) => entry.inputSource?.handedness === 'right');
      const afterSweep = game.getState().brokenItems;

      await moveWorld('right', { x: 100, y: 100, z: 100 });
      await moveWorld('right', { x: 2, y: 100, z: 100 });
      await moveWorld('right', { x: 2, y: 1.6, z: 100 });
      await moveWorld('right', { x: 2, y: 1.6, z: -4 });
      let directCommitFrames = 0;
      while (game.getState().brokenItems === afterSweep && directCommitFrames < 30) {
        await nextFrame();
        directCommitFrames += 1;
      }
      return {
        target,
        startWorld,
        endWorld,
        startDistance: distance(startWorld, target),
        endDistance: distance(endWorld, target),
        readinessBrokenItems,
        beforeSweep,
        afterSweep,
        sweepCommitFrames,
        afterPositiveControl: game.getState().brokenItems,
        directCommitFrames,
        stateWrapperStable: stateAtStart === stateAtEnd,
        nativeSourceStable: stateAtStart?.inputSource === stateAtEnd?.inputSource,
      };
    });

    expect(proof.readinessBrokenItems).toBe(1);
    expect(proof.startDistance).toBeGreaterThan(0.5);
    expect(proof.endDistance).toBeGreaterThan(0.5);
    expect(proof.stateWrapperStable).toBe(true);
    expect(proof.nativeSourceStable).toBe(true);
    expect(proof.afterPositiveControl).toBe(proof.afterSweep + 1);
    expect(proof.afterSweep, JSON.stringify(proof, null, 2)).toBe(proof.beforeSweep + 1);
  });

  test('device visibility hidden pauses the app; visible resumes it (VRC Functional.2)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await seedPage(page, { e2e: 'xr' });
    await waitForSeam(page);
    await waitForXRReady(page);

    const startButton = page.getByRole('button', { name: /start game/i });
    await expect(startButton).toBeVisible();
    await startButton.click();
    await expect
      .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().isStarted))
      .toBe(true);

    await page.evaluate(() => {
      const controllers = (window as any).__xrStore.getState().emulator.controllers;
      controllers.left.connected = false;
      controllers.right.connected = true;
      controllers.right.position.set(100, 100, 100);
    });
    await enterVR(page);
    await waitForLifecycleSimulationReady(page);

    // Register after the app's listener. The late observer proves the pause is
    // already bound inside the same native visibilitychange dispatch.
    const hiddenEvent = await page.evaluate(async () => {
      const device = (window as any).__xrStore.getState().emulator;
      const session: XRSession = (window as any).__xrStore.getState().session;
      const readGame = () => {
        const state = (window as any).__useGameStore.getState();
        return { score: state.score, combo: state.combo, health: state.health };
      };
      const before = readGame();
      const event = new Promise<Record<string, unknown>>((resolve, reject) => {
        const timeout = window.setTimeout(
          () => reject(new Error('native XR visibilitychange did not fire')),
          5_000,
        );
        session.addEventListener(
          'visibilitychange',
          () => {
            window.clearTimeout(timeout);
            const pause = (window as any).__usePauseStore.getState();
            resolve({
              sessionVisibility: session.visibilityState,
              storeVisibility: (window as any).__xrStore.getState().visibilityState,
              isPaused: pause.isPaused,
              pauseReason: pause.pauseReason,
              game: readGame(),
            });
          },
          { once: true },
        );
      });
      device.updateVisibilityState('hidden');
      return { before, event: await event };
    });

    expect(hiddenEvent.event).toMatchObject({
      sessionVisibility: 'hidden',
      storeVisibility: 'hidden',
      isPaused: true,
      pauseReason: 'visibility',
      game: hiddenEvent.before,
    });
    expect(await page.evaluate(() => (window as any).__e2eVRCLifecycle.bindCount)).toBe(1);

    const hiddenStability = await page.evaluate(async () => {
      const read = () => {
        const state = (window as any).__useGameStore.getState();
        return { score: state.score, combo: state.combo, health: state.health };
      };
      const before = read();
      await new Promise((resolve) => setTimeout(resolve, 500));
      return { before, after: read() };
    });
    expect(hiddenStability.after).toEqual(hiddenStability.before);

    await page.evaluate(() => {
      const device = (window as any).__xrStore.getState().emulator;
      device.updateVisibilityState('visible');
    });
    await expect
      .poll(() => page.evaluate(() => (window as any).__usePauseStore.getState().isPaused))
      .toBe(false);

    // A visibility round-trip must not dismiss an intentional manual pause.
    await page.evaluate(() => {
      const device = (window as any).__xrStore.getState().emulator;
      (window as any).__usePauseStore.getState().pause('manual');
      device.updateVisibilityState('hidden');
    });
    await expect
      .poll(() => page.evaluate(() => (window as any).__xrStore.getState().session.visibilityState))
      .toBe('hidden');
    await page.evaluate(() => {
      (window as any).__xrStore.getState().emulator.updateVisibilityState('visible');
    });
    await expect
      .poll(() => page.evaluate(() => (window as any).__xrStore.getState().session.visibilityState))
      .toBe('visible');
    expect(
      await page.evaluate(() => {
        const pause = (window as any).__usePauseStore.getState();
        return { isPaused: pause.isPaused, pauseReason: pause.pauseReason };
      }),
    ).toEqual({ isPaused: true, pauseReason: 'manual' });
  });

  test('hidden controller motion cannot become a visible-frame score or pot hit', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await seedPage(page, { e2e: 'xr', seed: 42 });
    await waitForSeam(page);
    await waitForXRReady(page);
    await page.getByRole('button', { name: 'CHINA SHOP' }).click();
    await page.getByRole('button', { name: /start game/i }).click();
    await expect
      .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().isStarted))
      .toBe(true);
    await page.evaluate(() => {
      const controllers = (window as any).__xrStore.getState().emulator.controllers;
      controllers.left.connected = false;
      controllers.right.connected = true;
      controllers.right.position.set(100, 100, 100);
    });
    await enterVR(page);
    await waitForLifecycleSimulationReady(page);
    try {
      await waitForControllerPose(page);
    } finally {
      const poseSamples = await page.evaluate(() => (window as any).__e2eControllerPoseReadiness ?? []);
      const diagnosticPath = testInfo.outputPath('initial-controller-pose-readiness.json');
      await writeFile(diagnosticPath, JSON.stringify(poseSamples, null, 2));
      await testInfo.attach('initial-controller-pose-readiness', {
        path: diagnosticPath,
        contentType: 'application/json',
      });
    }

    const setup = await page.evaluate(async () => {
      const game = (window as any).__useGameStore;
      const xr = (window as any).__xrStore;
      const device = xr.getState().emulator;
      const controller = device.controllers.right;
      const nextFrame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const frames = async (count: number) => {
        for (let frame = 0; frame < count; frame += 1) await nextFrame();
      };
      const pose = () => ({ ...(window as any).__e2eControllerWorldPoses.right });
      const distance = (
        a: { x: number; y: number; z: number },
        b: { x: number; y: number; z: number },
      ) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

      controller.position.set(0, 0, 0);
      await frames(3);
      const base = pose();
      const setWorld = (desired: { x: number; y: number; z: number }) => {
        controller.position.set(desired.x - base.x, desired.y - base.y, desired.z - base.z);
      };
      const moveWorld = async (desired: { x: number; y: number; z: number }) => {
        setWorld(desired);
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await nextFrame();
          if (distance(pose(), desired) < 0.1) return;
        }
        throw new Error(`controller pose was not published at ${JSON.stringify(desired)}`);
      };

      const pot = { x: 0, y: 1.6, z: -4 };
      const start = { x: pot.x, y: pot.y - 1, z: pot.z };
      const end = { x: pot.x, y: pot.y + 1, z: pot.z };
      await moveWorld(start);
      const before = game.getState();
      (window as any).__e2eHiddenSweepProof = {
        base,
        pot,
        start,
        end,
        before: { score: before.score, brokenItems: before.brokenItems },
      };
      return {
        startDistance: distance(start, pot),
        endDistance: distance(end, pot),
      };
    });

    await page.evaluate(() => {
      const device = (window as any).__xrStore.getState().emulator;
      device.updateVisibilityState('hidden');
    });
    await expect
      .poll(() => page.evaluate(() => (window as any).__xrStore.getState().session.visibilityState))
      .toBe('hidden');

    const hiddenState = await page.evaluate(() => {
      const xr = (window as any).__xrStore;
      const device = xr.getState().emulator;
      const controller = device.controllers.right;
      const proof = (window as any).__e2eHiddenSweepProof;
      const { base, end } = proof;
      // IWER suspends its XR frame loop while hidden. Move without giving the
      // collision loop a hidden frame on which it could lazily reset history.
      controller.position.set(end.x - base.x, end.y - base.y, end.z - base.z);
      const pause = (window as any).__usePauseStore.getState();
      return {
        sessionVisibility: xr.getState().session.visibilityState,
        isPaused: pause.isPaused,
        pauseReason: pause.pauseReason,
      };
    });
    expect(hiddenState).toEqual({
      sessionVisibility: 'hidden',
      isPaused: true,
      pauseReason: 'visibility',
    });

    await page.evaluate(() => {
      const device = (window as any).__xrStore.getState().emulator;
      device.updateVisibilityState('visible');
    });
    await expect
      .poll(() => page.evaluate(() => (window as any).__xrStore.getState().session.visibilityState))
      .toBe('visible');
    await expect
      .poll(() => page.evaluate(() => (window as any).__usePauseStore.getState().isPaused))
      .toBe(false);

    const proof = await page.evaluate(async () => {
      const game = (window as any).__useGameStore;
      const xr = (window as any).__xrStore;
      const controller = xr.getState().emulator.controllers.right;
      const setup = (window as any).__e2eHiddenSweepProof;
      const { base, before, end, pot } = setup;
      const nextFrame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const frames = async (count: number) => {
        for (let frame = 0; frame < count; frame += 1) await nextFrame();
      };
      const pose = () => ({ ...(window as any).__e2eControllerWorldPoses.right });
      const distance = (
        a: { x: number; y: number; z: number },
        b: { x: number; y: number; z: number },
      ) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      const setWorld = (desired: { x: number; y: number; z: number }) => {
        controller.position.set(desired.x - base.x, desired.y - base.y, desired.z - base.z);
      };
      const moveWorld = async (desired: { x: number; y: number; z: number }) => {
        setWorld(desired);
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await nextFrame();
          if (distance(pose(), desired) < 0.1) return;
        }
        throw new Error(`controller pose was not published at ${JSON.stringify(desired)}`);
      };

      await moveWorld(end);
      await frames(5);
      const afterRoundTrip = game.getState();

      // Positive control: direct visible contact still breaks the same pot.
      await moveWorld({ x: end.x, y: end.y, z: 100 });
      await moveWorld({ x: pot.x, y: pot.y, z: 100 });
      await moveWorld(pot);
      for (
        let attempt = 0;
        attempt < 30 && game.getState().brokenItems === before.brokenItems;
        attempt += 1
      ) {
        await nextFrame();
      }
      return {
        before,
        afterRoundTrip: {
          score: afterRoundTrip.score,
          brokenItems: afterRoundTrip.brokenItems,
        },
        afterPositiveControl: { brokenItems: game.getState().brokenItems },
        sessionVisibility: xr.getState().session.visibilityState,
      };
    });

    expect(setup.startDistance).toBeGreaterThan(0.5);
    expect(setup.endDistance).toBeGreaterThan(0.5);
    expect(proof.sessionVisibility).toBe('visible');
    expect(proof.afterRoundTrip).toEqual(proof.before);
    expect(proof.afterPositiveControl.brokenItems).toBe(proof.before.brokenItems + 1);
  });

  test('session end (doff) recovers cleanly; haptic actuators reported (physical pulse = HOLD)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const issues = collectIssues(page);
    await seedPage(page, { e2e: 'xr' });
    await waitForSeam(page);
    await waitForXRReady(page);
    await page.evaluate(() => {
      (window as any).__xrStore.getState().emulator.controllers.right.connected = true;
    });
    await enterVR(page);

    const haptic = await page.evaluate(async () => {
      const device = (window as any).__xrStore.getState().emulator;
      await new Promise((r) => setTimeout(r, 500));
      const src: any = device.inputSources?.[0];
      const actuators = src?.gamepad?.hapticActuators;
      const count = actuators?.length ?? 0;
      if (count === 0) return { count, pulse: 'no-actuator' };
      try {
        await actuators[0].pulse(0.5, 40);
        return { count, pulse: 'resolved' };
      } catch (e) {
        return { count, pulse: `threw:${String(e)}` };
      }
    });
    // Simulator evidence only: graceful fallback path. Physical vibration on
    // real Quest hardware is an explicit headset-only HOLD.
    expect(haptic.pulse).not.toContain('threw');
    expect(haptic.count).toBeGreaterThanOrEqual(0);

    // Session end through the real runtime; app must stay alive and interactive.
    const endResult = await page.evaluate(async () => {
      const s: any = (window as any).__xrStore.getState().session;
      let endEvents = 0;
      s.addEventListener('end', () => {
        endEvents++;
      });
      await s.end();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { endEvents };
    });
    expect(endResult.endEvents).toBe(1);
    await page.waitForTimeout(1000);
    expect(
      await page.evaluate(() => {
        const lifecycle = (window as any).__e2eVRCLifecycle;
        return {
          mounted: lifecycle.mounted,
          sessionBound: lifecycle.sessionBound,
          bindCount: lifecycle.bindCount,
          unbindCount: lifecycle.unbindCount,
        };
      }),
    ).toEqual({ mounted: true, sessionBound: false, bindCount: 1, unbindCount: 1 });
    expect(await page.evaluate(() => Boolean((window as any).__useGameStore.getState()))).toBe(
      true,
    );
    const fatal = issues.filter(
      (i) => i.type === 'pageerror' || (i.type === 'http' && !isFaviconIssue(i)),
    );
    expect(fatal, JSON.stringify(fatal, null, 2)).toEqual([]);
  });
});

test('delayed emulation install binds its session after Canvas initialization', async ({ page }) => {
  test.setTimeout(45_000);
  // Delay the runtime chunk so Canvas cannot win the IWER installation race.
  await page.route('**/assets/*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    await route.fallback();
  });
  await seedPage(page, { e2e: 'xr' });
  await waitForSeam(page);
  await waitForXRReady(page);
  await page.getByRole('button', { name: /start game/i }).click();
  await page.waitForFunction(
    () => Boolean((window as any).__xrE2E?.managerReady),
    null,
    { timeout: 30_000, polling: 100 },
  );
  await captureXRSessions(page);
  await page.getByRole('button', { name: 'ENTER VR' }).click();
  await expect
    .poll(() => page.evaluate(() => Boolean((window as any).__xrStore.getState().session)))
    .toBe(true);
});

// Synthetic transport control: readiness is real browser state; delayed host
// calls reproduce the sparse samples seen in the hosted failure trace.
test('controller pose polling observes late readiness despite host-call latency', async ({ page }) => {
  await page.evaluate(() => {
    setTimeout(() => {
      (window as any).__e2eControllerWorldPoses = { right: { x: 1, y: 2, z: 3 } };
    }, 8500);
  });
  const evaluate = page.evaluate.bind(page);
  const waitForFunction = page.waitForFunction.bind(page);
  page.evaluate = (async (...args: any[]) => {
    await new Promise(resolve => setTimeout(resolve, 2500));
    return (evaluate as any)(...args);
  }) as typeof page.evaluate;
  page.waitForFunction = (async (predicate: any, arg: any, options: any) => {
    const start = performance.now();
    await new Promise(resolve => setTimeout(resolve, 2500));
    return waitForFunction(predicate, arg, {
      ...options,
      timeout: Math.max(1, options.timeout - (performance.now() - start)),
    });
  }) as typeof page.waitForFunction;
  try {
    await waitForControllerPose(page);
  } finally {
    page.evaluate = evaluate;
    page.waitForFunction = waitForFunction;
  }
  const samples = await page.evaluate(() => (window as any).__e2eControllerPoseReadiness);
  expect(samples.length).toBeLessThanOrEqual(20);
  expect(samples[0].poseReady).toBe(false);
  expect(samples.at(-1).poseReady).toBe(true);
});

test('controller pose polling fails when the pose remains absent', async ({ page }) => {
  await expect(waitForControllerPose(page)).rejects.toThrow(/Timeout/);
  const samples = await page.evaluate(() => (window as any).__e2eControllerPoseReadiness);
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.length).toBeLessThanOrEqual(20);
  expect(samples.every((sample: any) => sample.poseReady === false)).toBe(true);
});
