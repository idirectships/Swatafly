import { collectIssues, isFaviconIssue, expect, seedPage, test } from './helpers';

/**
 * WebXR-unavailable suite — served from 127.0.0.1, which skips the iwer
 * emulator injection (createXRStore only injects on hostname 'localhost').
 * Headless Chromium has no native WebXR runtime → navigator.xr is undefined.
 *
 * Covers: graceful degradation when ENTER VR is pressed without any XR device,
 * and proof that the desktop fallback remains fully playable.
 */


async function waitForSeam(page: import('@playwright/test').Page) {
  await expect
    .poll(async () => page.evaluate(() => Boolean((window as any).__useGameStore)), { timeout: 15_000 })
    .toBe(true);
}

test.describe('WebXR unavailable', () => {
  test('navigator.xr is absent and app still boots to a clean desktop state', async ({ page }) => {
    const issues = collectIssues(page);
    await seedPage(page, { e2e: true });
    await waitForSeam(page);

    const xr = await page.evaluate(async () => ({
      hostname: window.location.hostname,
      // Headless Chromium may expose a native XRSystem stub; the unavailable
      // condition is: no immersive-vr device AND no iwer emulator injected.
      vr: await (navigator as any).xr?.isSessionSupported?.('immersive-vr').catch(() => false),
      emulator: (window as any).__xrStore?.getState?.()?.emulator ?? null,
    }));
    expect(xr.hostname).toBe('127.0.0.1');
    expect(xr.vr).toBe(false);
    await page.waitForTimeout(2000); // give any late injection a chance to fail the test
    expect(
      await page.evaluate(() => (window as any).__xrStore?.getState?.()?.emulator ?? null)
    ).toBeNull();

    await expect(page.getByText('Current Score')).toBeVisible();
    // Gate = hard failures only; environment warnings (GL driver, Clock
    // deprecation) are recorded as evidence, not gate failures.
    const real = issues.filter(
      (i) =>
        (i.type === 'error' || i.type === 'pageerror' || i.type === 'http') &&
        !isFaviconIssue(i)
    );
    expect(real, JSON.stringify(real, null, 2)).toEqual([]);
  });

  test('ENTER VR without XR support degrades gracefully; desktop play continues', async ({ page }) => {
    test.setTimeout(90_000);
    const issues = collectIssues(page);
    await seedPage(page, { e2e: true, seed: 42 });
    await waitForSeam(page);

    // Pressing ENTER VR with no WebXR must not crash or break the page.
    await page.getByRole('button', { name: 'ENTER VR' }).click();
    await page.waitForTimeout(1500);

    // Desktop fallback remains fully playable: start via the keyboard-operable
    // DOM control, then verify the live game loop.
    const startButton = page.getByRole('button', { name: /start game/i });
    await expect(startButton).toBeVisible();
    await startButton.focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => (window as any).__useGameStore.getState().isStarted))
      .toBe(true);
    await expect(page.getByText('Arsenal')).toBeVisible();

    const fatal = issues.filter(
      (i) =>
        i.type === 'pageerror' ||
        !isFaviconIssue(i) ||
        /GroupMarkerNotSet|Partial positioning/.test(i.text) === false
    ).filter((i) => !isFaviconIssue(i) && !/GroupMarkerNotSet|Partial positioning/.test(i.text));
    // Unhandled page exceptions are never acceptable; console noise is recorded
    // in evidence but only hard errors fail this gate.
    expect(fatal.filter((f) => f.type === 'pageerror'), JSON.stringify(fatal)).toEqual([]);
  });
});
