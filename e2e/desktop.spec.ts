import {
  analyzeTutorialPixels,
  assertTutorialPixels,
  collectIssues,
  isFaviconIssue,
  createTutorialAdversary,
  expect,
  seedPage,
  test,
  waitForComposedFrame,
} from './helpers';

/**
 * Desktop fallback suite — no headset required.
 * Covers: <4s load, HUD render, start via 3D menu click, click-to-swat,
 * score/combo/health flow, weapon + environment controls, pause/resume on
 * blur/visibility, settings persistence (comfort), reduced-motion, keyboard
 * perf toggle, console/network cleanliness.
 */

// The 3D START button (world ~(0,1.51,-2)) projects to ~this point with the
// default camera (0,1.6,3) fov 70 targeting origin at 1280x720.
const START_CLICK = { x: 640, y: 100 };

async function waitForSeam(page: import('@playwright/test').Page) {
  await expect
    .poll(async () => page.evaluate(() => Boolean((window as any).__useGameStore)), { timeout: 15_000 })
    .toBe(true);
}


/** Click the 3D START button until the game starts (font parse + first
 *  raycastable frame take a moment; a single early click lands on nothing). */
async function clickStart(page: import('@playwright/test').Page) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await page.mouse.click(START_CLICK.x, START_CLICK.y);
    if (await page.evaluate(() => (window as any).__useGameStore.getState().isStarted)) return;
    await page.waitForTimeout(500);
  }
  throw new Error('3D START button never registered a hit');
}

test.describe('desktop fallback', () => {
  test('loads in under 4 seconds with clean console/network', async ({ page }, testInfo) => {
    const issues = collectIssues(page);
    const runnerStartedAt = Date.now();
    await seedPage(page, { e2e: true });
    await page.waitForSelector('canvas');
    // Prove scheduling pressure after the browser is ready cannot inflate the
    // load measurement. Hosted runners can pause Playwright independently of
    // the page, so Date.now() around Playwright awaits is not an app metric.
    await waitForSeam(page);
    await page.waitForTimeout(4100);
    const runnerElapsedMs = Date.now() - runnerStartedAt;
    const appReadyMs = await page.evaluate(() => {
      const mark = performance.getEntriesByName('swatafly:app-ready', 'mark')[0];
      return mark?.startTime ?? null;
    });
    expect(runnerElapsedMs).toBeGreaterThanOrEqual(4000);
    expect(appReadyMs, 'the browser must publish its committed app-ready milestone').not.toBeNull();
    expect(appReadyMs!).toBeLessThan(4000);

    // Filter known-benign noise before asserting cleanliness.
    // Gate = hard failures only (errors / page exceptions / HTTP >= 400).
    // Warnings (Three.js multi-instance notice, GL driver perf notes, Clock
    // deprecation) are environment noise and are recorded in evidence instead.
    const real = issues.filter(
      (i) =>
        (i.type === 'error' || i.type === 'pageerror' || i.type === 'http') &&
        !isFaviconIssue(i)
    );
    expect(real, JSON.stringify(real, null, 2)).toEqual([]);

    const screenshotPath = testInfo.outputPath('desktop-public-beta.png');
    await page.screenshot({ path: screenshotPath, fullPage: true });
    await testInfo.attach('desktop-public-beta', {
      path: screenshotPath,
      contentType: 'image/png',
    });
  });

  // TDD RED gate for the dead Google-Fonts URL baked into the 3D text
  // components (Game3DMenu / SettingsPanel3D / PerfOverlay3D / TutorialOverlay).
  // The pinned v12 woff URL returns HTTP 404 → "Failure loading font" console
  // error and unrenderable 3D menu text. Must pass with zero font failures.
  test('3D menu fonts load cleanly (no font fetch failures)', async ({ page }) => {
    const issues = collectIssues(page);
    await seedPage(page, { e2e: true });
    await waitForSeam(page);
    // Give troika time to attempt the font fetch.
    await page.waitForTimeout(4000);
    const fontErrors = issues.filter((i) => /Failure loading font|fonts\.gstatic\.com/.test(i.text));
    expect(fontErrors, JSON.stringify(fontErrors, null, 2)).toEqual([]);
  });

  test('first-run tutorial is accessible, keyboard-skippable, and persists completion', async ({ page }) => {
    await page.goto('/?e2e');
    await waitForSeam(page);

    await expect(page.getByRole('heading', { name: 'How to play' })).toBeVisible();
    await expect(page.getByText(/Point your controller or hand at a fly/i)).toBeVisible();
    await expect(page.getByText(/Pull the trigger or swing through the fly/i)).toBeVisible();
    await expect(page.getByText(/Hit flies in a row for bonus points/i)).toBeVisible();
    await expect(page.getByText(/Thumbstick left\/right/i)).toBeVisible();

    const skipAndStart = page.getByRole('button', { name: 'Skip tutorial and start game' });
    await expect(skipAndStart).toBeVisible();
    await expect(page.getByRole('button', { name: /^start game$/i })).toHaveCount(0);

    await skipAndStart.focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().isStarted))
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => (window as any).__useSettingsStore.getState().tutorialPending))
      .toBe(false);
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem('swatafly.settings.v1') ?? '{}').tutorialPending)
    ).toBe(false);

    await page.reload();
    await waitForSeam(page);
    await expect(page.getByRole('heading', { name: 'How to play' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^start game$/i })).toBeVisible();
  });

  test('first-run tutorial renders every step and rejects corrupted composites', async ({ page }, testInfo) => {
    // Hosted Linux measured about 174 seconds for four real WebGL compositions,
    // PNG decodes, per-region metrics, and four adversarial images. Keep that
    // exhaustive visual phase in its own bounded 240-second test so it cannot
    // consume the separate keyboard/store/reload proof's 60-second budget.
    test.setTimeout(240_000);
    await page.goto('/?e2e');
    await waitForSeam(page);

    const expectedTitles = ['Aim', 'Swat', 'Combo', 'Navigate'];

    // Explicit RED control: internal readiness and positive Canvas bounds are
    // insufficient when the composed Canvas is fully transparent. The same
    // external pixel gate used below for every normal step must reject it.
    const blankStyle = await page.addStyleTag({ content: 'canvas { opacity: 0 !important; }' });
    await expect
      .poll(() => page.evaluate(() => Boolean((window as any).__tutorial3D?.ready)))
      .toBe(true);
    await waitForComposedFrame(page);
    const blankPath = testInfo.outputPath('first-run-tutorial-blank-negative.png');
    const blankScreenshot = await page.screenshot({ path: blankPath, fullPage: true });
    const blankMetrics = analyzeTutorialPixels(blankScreenshot, 0);
    expect(() => assertTutorialPixels(blankMetrics, 0)).toThrow(/tutorial-specific pixels invalid/);
    await testInfo.attach('first-run-tutorial-blank-negative', {
      path: blankPath,
      contentType: 'image/png',
    });
    await testInfo.attach('first-run-tutorial-blank-negative-metrics', {
      body: Buffer.from(JSON.stringify(blankMetrics, null, 2)),
      contentType: 'application/json',
    });
    await blankStyle.evaluate((style) => (style as HTMLElement).remove());
    await waitForComposedFrame(page);

    for (let stepIndex = 0; stepIndex < expectedTitles.length; stepIndex += 1) {
      await expect
        .poll(() =>
          page.evaluate(() => {
            const proof = (window as any).__tutorial3D;
            return proof
              ? {
                  ready: proof.ready,
                  stepIndex: proof.stepIndex,
                  title: proof.title,
                  keys: Object.keys(proof.bounds).sort(),
                }
              : null;
          })
        )
        .toEqual({
          ready: true,
          stepIndex,
          title: expectedTitles[stepIndex],
          keys: (stepIndex === 2
            ? ['body', 'header', 'indicator', 'next', 'penalty', 'skip', 'title']
            : ['body', 'header', 'indicator', 'next', 'skip', 'title']),
        });

      const proof = await page.evaluate(() => (window as any).__tutorial3D);
      expect(proof.canvas.width).toBeGreaterThan(0);
      expect(proof.canvas.height).toBeGreaterThan(0);

      const { header, title, body, penalty, indicator, next, skip } = proof.bounds as Record<
        string,
        [number, number, number, number]
      >;
      const visibleBounds = [header, title, body, indicator, next, skip];
      if (stepIndex === 2) visibleBounds.push(penalty);
      for (const bounds of visibleBounds) {
        expect(bounds[2] - bounds[0]).toBeGreaterThan(0.01);
        expect(bounds[3] - bounds[1]).toBeGreaterThan(0.01);
        expect(bounds[0]).toBeGreaterThanOrEqual(-0.74);
        expect(bounds[2]).toBeLessThanOrEqual(0.74);
        expect(bounds[1]).toBeGreaterThanOrEqual(-0.59);
        expect(bounds[3]).toBeLessThanOrEqual(0.59);
      }
      expect(header[1]).toBeGreaterThan(title[3] + 0.01);
      expect(title[1]).toBeGreaterThan(body[3] + 0.01);
      if (stepIndex === 2) {
        expect(body[1]).toBeGreaterThan(penalty[3] + 0.01);
        expect(penalty[1]).toBeGreaterThan(indicator[3] + 0.01);
      } else {
        expect(body[1]).toBeGreaterThan(indicator[3] + 0.01);
      }
      expect(indicator[1]).toBeGreaterThan(Math.max(next[3], skip[3]) + 0.01);
      expect(skip[2]).toBeLessThan(next[0] - 0.01);

      await waitForComposedFrame(page);
      const screenshotPath = testInfo.outputPath(`first-run-tutorial-step-${stepIndex + 1}.png`);
      const screenshot = await page.screenshot({ path: screenshotPath, fullPage: true });
      const pixelMetrics = analyzeTutorialPixels(screenshot, stepIndex);
      expect(() => assertTutorialPixels(pixelMetrics, stepIndex)).not.toThrow();
      await testInfo.attach(`first-run-tutorial-step-${stepIndex + 1}`, {
        path: screenshotPath,
        contentType: 'image/png',
      });
      await testInfo.attach(`first-run-tutorial-step-${stepIndex + 1}-metrics`, {
        body: Buffer.from(JSON.stringify(pixelMetrics, null, 2)),
        contentType: 'application/json',
      });

      if (stepIndex === 0) {
        for (const adversaryType of ['missing-interior', 'flattened', 'collision'] as const) {
          const adversary = createTutorialAdversary(screenshot, adversaryType);
          const adversaryMetrics = analyzeTutorialPixels(adversary, stepIndex);
          expect(() => assertTutorialPixels(adversaryMetrics, stepIndex)).toThrow(
            /tutorial-specific pixels invalid/,
          );
          await testInfo.attach(`first-run-tutorial-${adversaryType}-negative`, {
            body: adversary,
            contentType: 'image/png',
          });
          await testInfo.attach(`first-run-tutorial-${adversaryType}-negative-metrics`, {
            body: Buffer.from(JSON.stringify(adversaryMetrics, null, 2)),
            contentType: 'application/json',
          });
        }
      }

      if (stepIndex < expectedTitles.length - 1) {
        await page.evaluate(() => (window as any).__tutorial3D.advance());
      }
    }

  });


  // RED-first gate: a visible DOM Start control, keyboard-operable (Enter/Space)
  // with accessible role/name, invoking the same startGame path as the 3D canvas.
  for (const key of ['Enter', ' ']) {
    test(`DOM Start control is keyboard operable (${key.trim() === '' ? 'Space' : key})`, async ({ page }) => {
      await seedPage(page, { e2e: true });
      await waitForSeam(page);
      const startButton = page.getByRole('button', { name: /start game/i });
      await expect(startButton).toBeVisible();
      await startButton.focus();
      await page.keyboard.press(key);
      await expect
        .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().isStarted))
        .toBe(true);
    });
  }

  test('HUD renders and environment selector switches venue', async ({ page }) => {
    await seedPage(page, { e2e: true });
    await waitForSeam(page);
    await expect(page.getByText('Current Score')).toBeVisible();
    await expect(page.getByRole('button', { name: 'ENTER VR' })).toBeVisible();

    // Environment selector (pre-game only)
    await page.getByRole('button', { name: 'PICNIC' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).__useGameStore.getState().environment)
      )
      .toBe('PICNIC');
    await page.getByRole('button', { name: 'CHINA SHOP' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).__useGameStore.getState().environment)
      )
      .toBe('CHINA_SHOP');
  });

  test('start / pause / resume via window focus events', async ({ page }) => {
    await seedPage(page, { e2e: true });
    await waitForSeam(page);

    // Start via the 3D menu button (canvas raycast click).
    await clickStart(page);
    await expect(page.getByText('Arsenal')).toBeVisible();

    // Window blur → VRC pause; focus → auto-resume.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect
      .poll(() => page.evaluate(() => (window as any).__usePauseStore.getState().isPaused))
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => (window as any).__usePauseStore.getState().pauseReason))
      .toBe('blur');

    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect
      .poll(() => page.evaluate(() => (window as any).__usePauseStore.getState().isPaused))
      .toBe(false);

    // Tab hidden → visibility pause; visible again → resume.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect
      .poll(() => page.evaluate(() => (window as any).__usePauseStore.getState().isPaused))
      .toBe(true);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect
      .poll(() => page.evaluate(() => (window as any).__usePauseStore.getState().isPaused))
      .toBe(false);
  });

  test('click-to-swat scores points and builds combo (seeded)', async ({ page }) => {
    test.setTimeout(120_000);
    await seedPage(page, { e2e: true, seed: 42 });
    await waitForSeam(page);
    await clickStart(page);

    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Object.values(
              ((window as any).__e2eFlyTargets ?? {}) as Record<
                string,
                { x: number; y: number; visible: boolean }
              >
            ).some((target) => target.visible)
          ),
        { timeout: 20_000 }
      )
      .toBe(true);

    // Capture the exact Zustand transition produced by a real pointer swat.
    // A different fly may validly damage the player and reset combo before a
    // slow hosted runner regains control, so sampling only after the click is
    // not proof of whether the swat built combo.
    await page.evaluate(() => {
      const proofWindow = window as any;
      proofWindow.__e2eSwatProof = null;
      proofWindow.__e2eSwatUnsubscribe?.();
      const store = proofWindow.__useGameStore;
      const initialScore = store.getState().score;
      proofWindow.__e2eSwatUnsubscribe = store.subscribe((state: any) => {
        if (
          proofWindow.__e2eSwatProof === null &&
          state.score > initialScore &&
          state.combo >= 1
        ) {
          proofWindow.__e2eSwatProof = {
            score: state.score,
            combo: state.combo,
            health: state.health,
          };
        }
      });
    });

    // Keep coordinate sampling and the real Canvas pointer event in one browser
    // task. On a software-rendered hosted runner a cross-process mouse command
    // can arrive several frames after its projected fly coordinate was sampled.
    // This still exercises R3F's real pointer/raycast handler; it never invokes
    // Fly.handleHit or the game store directly.
    const maxVisibleTargetAttempts = 8;
    for (let attempt = 0; attempt < maxVisibleTargetAttempts; attempt += 1) {
      // Await a current target before spending a gesture attempt. The first
      // visible insect may disappear or carry a penalty instead of a score.
      await page.waitForFunction(
        () =>
          Object.values((window as any).__e2eFlyTargets ?? {}).some(
            (target: any) => target.visible,
          ),
        undefined,
        { timeout: 20_000 },
      );
      const result = await page.evaluate(() => {
        const target = Object.values(
          ((window as any).__e2eFlyTargets ?? {}) as Record<
            string,
            { x: number; y: number; visible: boolean }
          >
        ).find((candidate) => candidate.visible);
        const canvas = document.querySelector('canvas');
        if (!target || !canvas) return { dispatched: false, proof: null };
        canvas.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            button: 0,
            buttons: 1,
            clientX: target.x,
            clientY: target.y,
          })
        );
        return { dispatched: true, proof: (window as any).__e2eSwatProof };
      });
      if (result.proof) break;
      // Retry only after proving that the previous browser task had no score+
      // combo transition. A stale/unmounted target is therefore bounded, never
      // a blind timing loop.
      await page.waitForTimeout(result.dispatched ? 50 : 250);
    }
    const swatProof = await page.evaluate(() => {
      (window as any).__e2eSwatUnsubscribe?.();
      return (window as any).__e2eSwatProof;
    });
    expect(swatProof, 'no real pointer swat produced a score+combo transition').not.toBeNull();
    expect(swatProof.score).toBeGreaterThan(0);
    expect(swatProof.combo).toBeGreaterThanOrEqual(1);
  });

  test('untouched flies reach the player and cost health (seeded)', async ({ page }) => {
    test.setTimeout(90_000);
    await seedPage(page, { e2e: true, seed: 7 });
    await waitForSeam(page);
    await clickStart(page);
    // Do NOT swat — damage must arrive on its own.
    await expect
      .poll(
        () => page.evaluate(() => (window as any).__useGameStore.getState().health),
        { timeout: 70_000 }
      )
      .toBeLessThan(100);
  });

  test('weapon switch via arsenal HUD updates store', async ({ page }) => {
    await seedPage(page, { e2e: true });
    await waitForSeam(page);
    await clickStart(page);
    await expect(page.getByRole('button', { name: 'SLIPPER', exact: false })).toBeVisible();
    await page.getByRole('button', { name: /^SLIPPER$/ }).click();
    await expect
      .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().weapon))
      .toBe('SLIPPER');
  });

  test('comfort settings persist across reload', async ({ page }) => {
    await seedPage(page, { e2e: true });
    await waitForSeam(page);
    await page.getByRole('button', { name: /SETTINGS/ }).first().click();
    const cbRow = page
      .locator('div')
      .filter({ has: page.getByText('Colorblind Mode') })
      .filter({ has: page.getByRole('button', { name: 'On' }) })
      .last();
    await cbRow.getByRole('button', { name: 'On' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).__useSettingsStore.getState().colorblindMode)
      )
      .toBe(true);
    const persisted = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('swatafly.settings.v1')!)
    );
    expect(persisted.colorblindMode).toBe(true);

    await page.reload();
    await waitForSeam(page);
    const afterReload = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('swatafly.settings.v1')!)
    );
    expect(afterReload.colorblindMode).toBe(true);
    expect(
      (await page.evaluate(() => (window as any).__useSettingsStore.getState().colorblindMode))
    ).toBe(true);
  });

  test('reduced motion suppresses combo pulse animation', async ({ page }) => {
    await page.addInitScript(({ settingsKey }: { settingsKey: string }) => {
      localStorage.setItem(settingsKey, JSON.stringify({ tutorialPending: false, reduceFlashing: true }));
    }, { settingsKey: 'swatafly.settings.v1' });
    await page.goto('/?e2e');
    await waitForSeam(page);
    // Drive a combo > 1 through the seam so the combo counter renders.
    await page.evaluate(() => {
      const st = (window as any).__useGameStore.getState();
      st.startGame();
      st.incrementScore(10);
      st.incrementScore(10);
    });
    await expect(page.getByText(/^x2$/)).toBeVisible();
    const pulsing = await page.evaluate(() => {
      const el = [...document.querySelectorAll('div')].find((d) => d.textContent === 'x2');
      return el?.className.includes('animate-pulse') ?? false;
    });
    expect(pulsing).toBe(false);
  });


  // RED-first gate: OS-level prefers-reduced-motion must suppress the combo
  // pulse on first run (no persisted settings), in addition to the in-app
  // reduceFlashing setting.
  test('OS prefers-reduced-motion suppresses combo pulse by default', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(({ settingsKey }: { settingsKey: string }) => {
      localStorage.removeItem(settingsKey); // force first-run defaults
    }, { settingsKey: 'swatafly.settings.v1' });
    await page.goto('/?e2e');
    await waitForSeam(page);
    const initial = await page.evaluate(
      () => (window as any).__useSettingsStore.getState().reduceFlashing
    );
    expect(initial, 'reduceFlashing should default true under prefers-reduced-motion').toBe(true);
    await page.evaluate(() => {
      const st = (window as any).__useGameStore.getState();
      st.startGame();
      st.incrementScore(10);
      st.incrementScore(10);
    });
    await expect(page.getByText(/^x2$/)).toBeVisible();
    const pulsing = await page.evaluate(() => {
      const el = [...document.querySelectorAll('div')].find((d) => d.textContent === 'x2');
      return el?.className.includes('animate-pulse') ?? false;
    });
    expect(pulsing).toBe(false);
  });

  test('keyboard P toggles the perf overlay', async ({ page }) => {
    await seedPage(page, { e2e: true });
    await waitForSeam(page);
    await page.keyboard.press('p');
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).__useSettingsStore.getState().showPerfStats)
      )
      .toBe(true);
    await expect(page.getByText(/FPS/i).first()).toBeVisible();
    await page.keyboard.press('p');
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).__useSettingsStore.getState().showPerfStats)
      )
      .toBe(false);
  });
});
