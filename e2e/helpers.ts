import { Page, test as base } from '@playwright/test';
import { PNG } from 'pngjs';

/**
 * Shared E2E helpers for Swatafly.
 *
 * Determinism strategy:
 *  - localStorage settings are pre-seeded (tutorial dismissed) before app code runs.
 *  - Math.random is replaced with a seeded mulberry32 PRNG so fly spawn
 *    positions/types are reproducible run-to-run.
 */

export const SETTINGS_KEY = 'swatafly.settings.v1';

export interface ConsoleIssue {
  type: string;
  text: string;
  url?: string;
}

type TutorialRegionName =
  | 'header'
  | 'title'
  | 'body'
  | 'penalty'
  | 'indicator'
  | 'skip'
  | 'next'
  | 'titleBodyGap'
  | 'buttonGap';

type CanonicalRect = readonly [x: number, y: number, width: number, height: number];

export interface TutorialRegionMetrics {
  rect: { x: number; y: number; width: number; height: number };
  brightPixelRatio: number;
  edgeDensity: number;
  luminanceRange: number;
}

export interface TutorialPixelMetrics {
  image: { width: number; height: number };
  stepIndex: number;
  regions: Record<TutorialRegionName, TutorialRegionMetrics>;
}

const CANONICAL_VIEWPORT = { width: 1280, height: 720 } as const;

/**
 * Tutorial-only regions at the canonical Playwright viewport. Every measured
 * pixel is inside the 3D panel; no surrounding room/scene pixel can satisfy a
 * content threshold. Gap regions prove the title/body and buttons did not
 * visually collide after composition.
 */
const TUTORIAL_REGIONS: Record<TutorialRegionName, CanonicalRect> = {
  header: [600, 16, 80, 15],
  title: [590, 32, 100, 23],
  body: [570, 59, 140, 42],
  penalty: [585, 96, 110, 18],
  indicator: [600, 112, 80, 20],
  skip: [585, 135, 48, 20],
  next: [638, 135, 58, 20],
  titleBodyGap: [570, 54, 140, 5],
  buttonGap: [633, 135, 5, 20],
};

function scaleRect(image: { width: number; height: number }, [x, y, width, height]: CanonicalRect) {
  return {
    x: Math.floor((x / CANONICAL_VIEWPORT.width) * image.width),
    y: Math.floor((y / CANONICAL_VIEWPORT.height) * image.height),
    width: Math.max(1, Math.floor((width / CANONICAL_VIEWPORT.width) * image.width)),
    height: Math.max(1, Math.floor((height / CANONICAL_VIEWPORT.height) * image.height)),
  };
}

function regionMetrics(png: PNG, spec: CanonicalRect): TutorialRegionMetrics {
  const rect = scaleRect(png, spec);
  const luminance = new Float64Array(rect.width * rect.height);
  let minLuminance = 255;
  let maxLuminance = 0;
  let bright = 0;

  for (let y = 0; y < rect.height; y += 1) {
    for (let x = 0; x < rect.width; x += 1) {
      const source = ((rect.y + y) * png.width + rect.x + x) * 4;
      const value =
        0.2126 * png.data[source] + 0.7152 * png.data[source + 1] + 0.0722 * png.data[source + 2];
      luminance[y * rect.width + x] = value;
      minLuminance = Math.min(minLuminance, value);
      maxLuminance = Math.max(maxLuminance, value);
      if (value >= 35) bright += 1;
    }
  }

  let edges = 0;
  let comparisons = 0;
  for (let y = 0; y < rect.height; y += 1) {
    for (let x = 0; x < rect.width; x += 1) {
      const value = luminance[y * rect.width + x];
      if (x > 0) {
        comparisons += 1;
        if (Math.abs(value - luminance[y * rect.width + x - 1]) >= 12) edges += 1;
      }
      if (y > 0) {
        comparisons += 1;
        if (Math.abs(value - luminance[(y - 1) * rect.width + x]) >= 12) edges += 1;
      }
    }
  }

  return {
    rect,
    brightPixelRatio: bright / luminance.length,
    edgeDensity: comparisons ? edges / comparisons : 0,
    luminanceRange: maxLuminance - minLuminance,
  };
}

/** Inspect tutorial-specific pixels in a composed Playwright screenshot. */
export function analyzeTutorialPixels(screenshot: Buffer, stepIndex: number): TutorialPixelMetrics {
  const png = PNG.sync.read(screenshot);
  return {
    image: { width: png.width, height: png.height },
    stepIndex,
    regions: Object.fromEntries(
      Object.entries(TUTORIAL_REGIONS).map(([name, spec]) => [name, regionMetrics(png, spec)]),
    ) as Record<TutorialRegionName, TutorialRegionMetrics>,
  };
}

/** Fail closed when required content is absent or separation gaps contain pixels. */
export function assertTutorialPixels(metrics: TutorialPixelMetrics, stepIndex: number): void {
  const failures: string[] = [];
  const requireContent = (
    name: TutorialRegionName,
    minBright: number,
    minEdges: number,
    minRange: number,
  ) => {
    const value = metrics.regions[name];
    if (value.brightPixelRatio < minBright)
      failures.push(`${name}.bright=${value.brightPixelRatio}`);
    if (value.edgeDensity < minEdges) failures.push(`${name}.edges=${value.edgeDensity}`);
    if (value.luminanceRange < minRange) failures.push(`${name}.range=${value.luminanceRange}`);
  };
  const requireGap = (name: TutorialRegionName) => {
    const value = metrics.regions[name];
    if (value.brightPixelRatio > 0.015) failures.push(`${name}.bright=${value.brightPixelRatio}`);
    if (value.edgeDensity > 0.02) failures.push(`${name}.edges=${value.edgeDensity}`);
    if (value.luminanceRange > 40) failures.push(`${name}.range=${value.luminanceRange}`);
  };

  requireContent('header', 0.08, 0.1, 80);
  requireContent('title', 0.03, 0.04, 100);
  requireContent('body', 0.07, 0.08, 120);
  requireContent('indicator', 0.04, 0.04, 100);
  requireContent('skip', 0.08, 0.08, 120);
  requireContent('next', 0.08, 0.08, 120);
  if (stepIndex === 2) requireContent('penalty', 0.08, 0.07, 120);
  requireGap('titleBodyGap');
  requireGap('buttonGap');

  if (metrics.stepIndex !== stepIndex) failures.push(`stepIndex=${metrics.stepIndex}`);
  if (failures.length) {
    throw new Error(`tutorial-specific pixels invalid: ${failures.join(', ')}`);
  }
}

function fillRect(png: PNG, spec: CanonicalRect, color: readonly number[]) {
  const rect = scaleRect(png, spec);
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const index = (y * png.width + x) * 4;
      png.data[index] = color[0];
      png.data[index + 1] = color[1];
      png.data[index + 2] = color[2];
      png.data[index + 3] = color[3];
    }
  }
}

function copyRect(
  png: PNG,
  sourceData: Buffer,
  sourceSpec: CanonicalRect,
  targetSpec: CanonicalRect,
) {
  const source = scaleRect(png, sourceSpec);
  const target = scaleRect(png, targetSpec);
  const width = Math.min(source.width, target.width);
  const height = Math.min(source.height, target.height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceIndex = ((source.y + y) * png.width + source.x + x) * 4;
      const targetIndex = ((target.y + y) * png.width + target.x + x) * 4;
      sourceData.copy(png.data, targetIndex, sourceIndex, sourceIndex + 4);
    }
  }
}

/**
 * In-memory RED controls. They alter only the composed screenshot and cannot
 * affect production state: remove just the content, flatten the full panel
 * interior, or move the title down into the body/separation gap.
 */
export function createTutorialAdversary(
  screenshot: Buffer,
  type: 'missing-interior' | 'flattened' | 'collision',
): Buffer {
  const png = PNG.sync.read(screenshot);
  const sample = scaleRect(png, [640, 57, 1, 1]);
  const sampleIndex = (sample.y * png.width + sample.x) * 4;
  const background = Array.from(png.data.subarray(sampleIndex, sampleIndex + 4));

  if (type === 'flattened') {
    fillRect(png, [550, 11, 180, 152], background);
  } else if (type === 'missing-interior') {
    for (const name of ['title', 'body', 'penalty', 'indicator', 'skip', 'next'] as const) {
      fillRect(png, TUTORIAL_REGIONS[name], background);
    }
  } else {
    const original = Buffer.from(png.data);
    fillRect(png, TUTORIAL_REGIONS.title, background);
    copyRect(png, original, TUTORIAL_REGIONS.title, [590, 47, 100, 23]);
  }

  return PNG.sync.write(png);
}

/** Await style/layout plus a newly composed browser frame after visual mutations. */
export async function waitForComposedFrame(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/** Seed a deterministic environment before any app script executes. */
export async function seedPage(
  page: Page,
  opts: { e2e?: boolean | 'xr'; seed?: number } = {}
) {
  const params = opts.e2e === 'xr' ? '?e2e=xr' : opts.e2e ? '?e2e' : '';
  await page.addInitScript(
    ({ settingsKey, seed }) => {
      // Pre-dismiss tutorial so the 3D START button is reachable.
      // Merge-only: never clobber settings a previous page life persisted
      // (addInitScript re-runs on reload).
      try {
        const existing = JSON.parse(localStorage.getItem(settingsKey) ?? '{}');
        if (existing.tutorialPending === undefined) existing.tutorialPending = false;
        localStorage.setItem(settingsKey, JSON.stringify(existing));
      } catch {
        localStorage.setItem(settingsKey, JSON.stringify({ tutorialPending: false }));
      }
      // Seeded PRNG (mulberry32) for reproducible spawns.
      if (seed != null) {
        let a = seed >>> 0;
        Math.random = () => {
          a |= 0;
          a = (a + 0x6d2b79f5) | 0;
          let t = Math.imul(a ^ (a >>> 15), 1 | a);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }
    },
    { settingsKey: SETTINGS_KEY, seed: opts.seed ?? null }
  );
  await page.goto(`/${params}`);
}

/**
 * Wait for the installed IWER emulator and its supported immersive-vr runtime.
 * Native support alone can become ready before IWER replaces navigator.xr.
 */
export async function waitForXRReady(page: Page, timeoutMs = 30_000) {
  await page.waitForFunction(
    async () => {
      const xrWindow = window as unknown as {
        __xrStore?: { getState: () => { emulator?: unknown } };
      };
      if (xrWindow.__xrStore?.getState().emulator == null) return false;
      const xr = (navigator as Navigator & { xr?: { isSessionSupported?: (m: string) => Promise<boolean> } }).xr;
      if (!xr?.isSessionSupported) return false;
      try {
        return (await xr.isSessionSupported('immersive-vr')) === true;
      } catch {
        return false;
      }
    },
    null,
    { timeout: timeoutMs, polling: 100 }
  );
}

/**
 * Wrap navigator.xr.requestSession so every granted session is captured into
 * window.__xrSessions. MUST be called only AFTER waitForXRReady — wrapping the
 * early native stub would miss the later iwer runtime replacement.
 */
export async function captureXRSessions(page: Page) {
  await page.evaluate(() => {
    const captureWindow = window as unknown as {
      __xrSessions?: unknown[];
      __xrSessionCapture?: {
        installed: boolean;
        requests: number;
        pending: number;
        granted: number;
        errors: string[];
      };
    };
    if (captureWindow.__xrSessionCapture?.installed) return;
    const xr = (
      navigator as Navigator & { xr?: { requestSession?: (...a: unknown[]) => Promise<unknown> } }
    ).xr;
    if (!xr || typeof xr.requestSession !== 'function') {
      throw new Error('navigator.xr.requestSession unavailable at capture time');
    }
    const orig = xr.requestSession.bind(xr);
    const capture = {
      installed: true,
      requests: 0,
      pending: 0,
      granted: 0,
      errors: [] as string[],
    };
    captureWindow.__xrSessionCapture = capture;
    xr.requestSession = async (...args: unknown[]) => {
      capture.requests += 1;
      capture.pending += 1;
      try {
        const session = await orig(...args);
        (captureWindow.__xrSessions ??= []).push(session);
        capture.granted += 1;
        return session;
      } catch (error) {
        capture.errors.push(error instanceof Error ? error.message : String(error));
        throw error;
      } finally {
        capture.pending -= 1;
      }
    };
  });
}

/** Ignore only the browser-requested icon, never a generic resource failure. */
export function isFaviconIssue(issue: ConsoleIssue): boolean {
  if ((issue.type !== 'error' && issue.type !== 'http') || !issue.url) return false;
  try {
    return new URL(issue.url).pathname === '/favicon.ico';
  } catch {
    return false;
  }
}

/** Collect console errors + failed network responses while a page is open. */
export function collectIssues(page: Page): ConsoleIssue[] {
  const issues: ConsoleIssue[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      issues.push({ type: msg.type(), text: msg.text(), url: msg.location().url });
    }
  });
  page.on('pageerror', (err) =>
    issues.push({ type: 'pageerror', text: err.stack ?? String(err) })
  );
  page.on('response', (res) => {
    if (res.status() >= 400) {
      issues.push({ type: 'http', text: `${res.status()} ${res.url()}`, url: res.url() });
    }
  });
  return issues;
}

export const test = base;

export { expect } from '@playwright/test';

/** Poll the existing controller-pose predicate in the browser, within ten seconds. */
export async function waitForControllerPose(page: Page) {
  const ready = await page.waitForFunction(() => {
    const state = (window as any).__xrStore?.getState?.() ?? {};
    const game = (window as any).__useGameStore?.getState?.() ?? {};
    const pause = (window as any).__usePauseStore?.getState?.() ?? {};
    const sample = {
      at: performance.now(),
      poseReady: Number.isFinite((window as any).__e2eControllerWorldPoses?.right?.x),
      poses: (window as any).__e2eControllerWorldPoses ?? null,
      sessionVisibility: state.session?.visibilityState,
      storeVisibility: state.visibilityState,
      documentVisibility: document.visibilityState,
      lifecycle: (window as any).__e2eVRCLifecycle,
      paused: pause.isPaused,
      pauseReason: pause.pauseReason,
      health: game.health,
      sourceStates: Array.from(state.inputSourceStates ?? []).map((source: any) => ({
        type: source.type,
        handedness: source.inputSource?.handedness,
        profiles: source.inputSource?.profiles,
        hasObject: Boolean(source.object),
        objectVisible: source.object?.visible,
        layoutAsset: source.layout?.assetPath,
      })),
      sessionSources: Array.from(state.session?.inputSources ?? []).map((source: any) => ({
        handedness: source.handedness,
        profiles: source.profiles,
      })),
      emulatorRightConnected: state.emulator?.controllers?.right?.connected ?? null,
    };
    const target = window as any;
    const samples = (target.__e2eControllerPoseReadiness ??= []);
    if (samples.length >= 20) samples.splice(1, 1);
    samples.push(structuredClone(sample));
    return sample.poseReady;
  }, null, { timeout: process.env.CI ? 25_000 : 10_000, polling: 100 });
  await ready.dispose();
}
