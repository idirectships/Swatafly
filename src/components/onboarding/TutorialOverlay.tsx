/**
 * TutorialOverlay — first-run in-VR tutorial sequence.
 *
 * Gate: rendered only when `useSettingsStore.tutorialPending === true`.
 * Once the player presses [ START ] or [ SKIP ], `completeTutorial()` is called,
 * persisting `tutorialPending = false` so it never re-shows unless settings are reset.
 *
 * Rendered INSIDE the Canvas / XR context as a 3D panel floating at eye level.
 * Uses @react-three/drei <Text> for crisp SDF text in VR (same font as Game3DMenu).
 *
 * TUTORIAL STEPS (4):
 *   1. Grab weapon — aim your controller / hand at a fly.
 *   2. Swat — pull trigger / swing to swat.
 *   3. Combo system — build a combo for bonus points; penalty flies (butterflies) reset it.
 *   4. Navigation — snap-turn with the thumbstick; change options in Settings.
 *
 * 72-FPS CONTRACT
 * ---------------
 * No per-frame work. The component only mounts when `tutorialPending` is true
 * (controlled by the parent). Text nodes are static once rendered.
 * The panel unmounts on completion, freeing all geometry immediately.
 */

import { useEffect, useRef, useState } from 'react';
import { Text } from '@react-three/drei';
import { useSettingsStore } from '../../hooks/useSettingsStore';
import { useGameStore } from '../../hooks/useGameStore';

const FONT_URL = '/fonts/Inter-Regular.ttf';

// ── Colorblind-safe palette ──────────────────────────────────────────────────
// These are used for the icon accents next to tutorial step labels.
// colorblindMode replaces hue-reliant green (#1DB954) with a blue (#0099C7)
// that is distinguishable under deuteranopia / protanopia.
const ACCENT_DEFAULT = '#1DB954';
const ACCENT_CB = '#0099C7';

// ── Tutorial step content ────────────────────────────────────────────────────
interface TutorialStep {
  title: string;
  body: string;
}

const STEPS: TutorialStep[] = [
  {
    title: 'Aim',
    body: 'Point your controller or hand\nat a fly to target it.',
  },
  {
    title: 'Swat',
    body: 'Pull the trigger or swing\nthrough the fly to swat it.',
  },
  {
    title: 'Combo',
    body: 'Hit flies in a row for bonus\npoints. Butterfly = penalty,\ncombo reset.',
  },
  {
    title: 'Navigate',
    body: 'Thumbstick left/right = snap\nturn. Change turn mode and\nmore in Settings.',
  },
];

interface TutorialOverlayProps {
  /** Called after completeTutorial() — parent can trigger startGame or navigate. */
  onStart: () => void;
}

type TutorialTextKey = 'header' | 'title' | 'body' | 'penalty' | 'indicator' | 'next' | 'skip';
type Bounds = [number, number, number, number];
type TroikaMesh = { textRenderInfo?: { blockBounds?: ArrayLike<number> } | null };

const REQUIRED_TEXTS: TutorialTextKey[] = ['header', 'title', 'body', 'indicator', 'next', 'skip'];
const ALL_TEXTS: TutorialTextKey[] = [...REQUIRED_TEXTS, 'penalty'];
const E2E_ENABLED =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e');

function worldBounds(mesh: TroikaMesh, x: number, y: number): Bounds | null {
  const block = mesh.textRenderInfo?.blockBounds;
  if (!block || block.length !== 4) return null;
  return [x + block[0], y + block[1], x + block[2], y + block[3]].map(
    (value) => Number(value.toFixed(6))
  ) as Bounds;
}

function sameBounds(a: Bounds | undefined, b: Bounds): boolean {
  return Boolean(a && a.every((value, index) => value === b[index]));
}

function requiredTextKeys(stepIndex: number): TutorialTextKey[] {
  return stepIndex === 2 ? [...REQUIRED_TEXTS, 'penalty'] : REQUIRED_TEXTS;
}

export function TutorialOverlay({ onStart }: TutorialOverlayProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const syncState = useRef<{
    stepIndex: number;
    bounds: Partial<Record<TutorialTextKey, Bounds>>;
    text: Partial<Record<TutorialTextKey, string>>;
  }>({ stepIndex: -1, bounds: {}, text: {} });
  const [syncVersion, setSyncVersion] = useState(0);
  const { completeTutorial } = useSettingsStore();
  const { startGame } = useGameStore();
  const colorblindMode = useSettingsStore((s) => s.colorblindMode);

  const accent = colorblindMode ? ACCENT_CB : ACCENT_DEFAULT;
  const step = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;

  const handleNext = () => {
    if (isLast) {
      completeTutorial();
      startGame();
      onStart();
    } else {
      setStepIndex((i) => i + 1);
    }
  };

  const handleSkip = () => {
    completeTutorial();
    onStart();
  };

  const stepIndicator = `STEP ${stepIndex + 1} / ${STEPS.length}`;
  const nextLabel = isLast ? '[ START ]' : '[  NEXT  ]';
  const penaltyLabel = colorblindMode
    ? 'Penalty fly = TRIANGLE shape'
    : 'Penalty fly = PINK/PURPLE';
  const expectedText: Partial<Record<TutorialTextKey, string>> = {
    header: 'HOW TO PLAY',
    title: step.title,
    body: step.body,
    penalty: stepIndex === 2 ? penaltyLabel : undefined,
    indicator: stepIndicator,
    next: nextLabel,
    skip: '[ SKIP ]',
  };

  const recordSync = (key: TutorialTextKey, x: number, y: number) => (mesh: TroikaMesh) => {
    if (!E2E_ENABLED) return;
    const bounds = worldBounds(mesh, x, y);
    if (!bounds) return;
    if (syncState.current.stepIndex !== stepIndex) {
      const previous = syncState.current;
      const carriedBounds: Partial<Record<TutorialTextKey, Bounds>> = {};
      const carriedText: Partial<Record<TutorialTextKey, string>> = {};
      for (const textKey of ALL_TEXTS) {
        if (
          previous.bounds[textKey] &&
          previous.text[textKey] === expectedText[textKey] &&
          expectedText[textKey] !== undefined
        ) {
          carriedBounds[textKey] = previous.bounds[textKey];
          carriedText[textKey] = previous.text[textKey];
        }
      }
      syncState.current = { stepIndex, bounds: carriedBounds, text: carriedText };
    }
    if (
      sameBounds(syncState.current.bounds[key], bounds) &&
      syncState.current.text[key] === expectedText[key]
    ) return;
    syncState.current.bounds[key] = bounds;
    syncState.current.text[key] = expectedText[key];
    setSyncVersion((version) => version + 1);
  };

  const allTextSynced =
    syncState.current.stepIndex === stepIndex &&
    requiredTextKeys(stepIndex).every(
      (key) =>
        Boolean(syncState.current.bounds[key]) &&
        syncState.current.text[key] === expectedText[key]
    );

  useEffect(() => {
    if (!E2E_ENABLED) return;
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    const current = syncState.current;
    (window as Window & { __tutorial3D?: unknown }).__tutorial3D = {
      ready:
        allTextSynced &&
        Boolean(rect?.width && rect?.height),
      troikaReady: allTextSynced,
      canvasReady: Boolean(rect?.width && rect?.height),
      stepIndex,
      title: step.title,
      bounds: { ...current.bounds },
      canvas: { width: rect?.width ?? 0, height: rect?.height ?? 0 },
      advance: () => setStepIndex((index) => Math.min(index + 1, STEPS.length - 1)),
    };
  }, [allTextSynced, step.title, stepIndex, syncVersion]);

  useEffect(
    () => () => {
      if (E2E_ENABLED) delete (window as Window & { __tutorial3D?: unknown }).__tutorial3D;
    },
    []
  );

  return (
    <group position={[0, 1.55, -2]}>
      {/* ── Panel background ──────────────────────────────────────────────── */}
      {/* Slightly larger border mesh behind main background for edge glow */}
      <mesh position={[0, 0, -0.003]}>
        <planeGeometry args={[1.52, 1.22]} />
        <meshBasicMaterial color={accent} transparent opacity={0.45} />
      </mesh>
      <mesh>
        <planeGeometry args={[1.48, 1.18]} />
        <meshBasicMaterial color="#0d0d0d" transparent opacity={0.93} />
      </mesh>

      {/* Content group sits 2mm in front of background */}
      <group position={[0, 0, 0.004]}>

        {/* ── Header ─────────────────────────────────────────────────────── */}
        <Text
          position={[0, 0.5, 0]}
          fontSize={0.065}
          color="#888888"
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          letterSpacing={0.12}
          onSync={recordSync('header', 0, 0.5)}
        >
          HOW TO PLAY
        </Text>

        {/* ── Step title ─────────────────────────────────────────────────── */}
        <Text
          position={[0, 0.36, 0]}
          fontSize={0.11}
          color={accent}
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          onSync={recordSync('title', 0, 0.36)}
        >
          {step.title}
        </Text>

        {/* ── Body ────────────────────────────────────────────────────────── */}
        <Text
          position={[0, 0.1, 0]}
          fontSize={0.075}
          color="#cccccc"
          anchorX="center"
          anchorY="middle"
          maxWidth={1.2}
          font={FONT_URL}
          textAlign="center"
          onSync={recordSync('body', 0, 0.1)}
        >
          {step.body}
        </Text>

        {/* ── Enemy type note on step 3 (combo/penalty) ───────────────────── */}
        {stepIndex === 2 && (
          <Text
            position={[0, -0.12, 0]}
            fontSize={0.058}
            color={colorblindMode ? '#FF9900' : '#FF6B6B'}
            anchorX="center"
            anchorY="middle"
            font={FONT_URL}
            textAlign="center"
            onSync={recordSync('penalty', 0, -0.12)}
          >
            {penaltyLabel}
          </Text>
        )}

        {/* ── Step indicator dots ──────────────────────────────────────────── */}
        <Text
          position={[0, -0.24, 0]}
          fontSize={0.06}
          color={accent}
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          letterSpacing={0.05}
          onSync={recordSync('indicator', 0, -0.24)}
        >
          {stepIndicator}
        </Text>

        {/* ── Buttons ─────────────────────────────────────────────────────── */}
        <Text
          position={[0.2, -0.42, 0]}
          fontSize={0.085}
          color={accent}
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          onPointerDown={handleNext}
          onSync={recordSync('next', 0.2, -0.42)}
        >
          {nextLabel}
        </Text>

        <Text
          position={[-0.3, -0.42, 0]}
          fontSize={0.07}
          color="#9a9a9a"
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          onPointerDown={handleSkip}
          onSync={recordSync('skip', -0.3, -0.42)}
        >
          [ SKIP ]
        </Text>
      </group>
    </group>
  );
}
