/**
 * Game3DMenu — polished 3D in-scene menus (M3 UX refresh).
 *
 * Scenes:
 *   • Title / start  (isStarted=false, !tutorialPending)
 *   • Tutorial gate  (isStarted=false, tutorialPending=true) — delegated to TutorialOverlay
 *   • Game-over      (isGameOver=true) — score/combo/highScore summary + Restart + Menu
 *
 * VR affordances:
 *   - Panel anchored at [0, 1.55, -2] (eye level, arm-length away)
 *   - Green brand accent + high-contrast white/grey text
 *   - Large tap targets: onPointerDown on a plate wider than the label (XR ray-cast)
 *   - Background plane for depth cue; accent rim + yellow cabinet stripe
 *
 * 72-FPS CONTRACT
 * ---------------
 * No useFrame. All geometry is static once mounted.
 * Text uses the shared SDF atlas (same FONT_URL as SettingsPanel3D).
 * onPointerDown handlers are infrequent user events — no per-frame cost.
 *
 * ACCESSIBILITY
 * -------------
 * colorblindMode (from useSettingsStore) swaps the accent to a blue (#0099C7)
 * that is distinguishable under deuteranopia / protanopia.
 */

import { Text } from '@react-three/drei';
import { useGameStore } from '../hooks/useGameStore';
import { useSettingsStore } from '../hooks/useSettingsStore';
import { TutorialOverlay } from './onboarding/TutorialOverlay';

const FONT_URL = '/fonts/Inter-Regular.ttf';

const ACCENT_DEFAULT = '#1DB954';
const ACCENT_CB = '#0099C7';

/** Open the settings panel (wired by SettingsController via window.__openSettings). */
function openSettings() {
  const fn = (window as Window & { __openSettings?: () => void }).__openSettings;
  if (fn) fn();
}

/** Shared panel background: accent rim, navy face, cabinet stripe along the top. */
function PanelBG({
  width = 1.3,
  height = 1.1,
  accent,
}: {
  width?: number;
  height?: number;
  accent: string;
}) {
  return (
    <>
      <mesh position={[0, 0, -0.004]}>
        <planeGeometry args={[width + 0.05, height + 0.05]} />
        <meshBasicMaterial color={accent} transparent opacity={0.55} />
      </mesh>
      <mesh position={[0, 0, -0.002]}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial color="#0d1220" transparent opacity={0.94} />
      </mesh>
      <mesh position={[0, height / 2 - 0.02, 0]}>
        <planeGeometry args={[width, 0.04]} />
        <meshBasicMaterial color="#facc15" />
      </mesh>
    </>
  );
}

/** Thin static rule replacing ASCII divider text. */
function Divider({ y, width = 0.9, color = '#26314d' }: { y: number; width?: number; color?: string }) {
  return (
    <mesh position={[0, y, 0]}>
      <planeGeometry args={[width, 0.006]} />
      <meshBasicMaterial color={color} />
    </mesh>
  );
}

// ── Shared sub-components ─────────────────────────────────────────────────────

/**
 * Menu button: a plate wider than the label carries the pointer handler, so
 * the XR ray / desktop click target is larger than the glyphs. R3F raycasts
 * only objects with handlers, so the Text (no handler) never blocks the plate.
 */
function MenuButton({
  y,
  label,
  color,
  fontSize = 0.09,
  width = 0.8,
  primary = false,
  onPress,
}: {
  y: number;
  label: string;
  color: string;
  fontSize?: number;
  width?: number;
  primary?: boolean;
  onPress?: () => void;
}) {
  const height = fontSize * 1.7;
  return (
    <group position={[0, y, 0]}>
      <mesh position={[0, 0, 0.001]} onPointerDown={onPress}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial color={primary ? color : '#141b2e'} transparent opacity={primary ? 0.18 : 0.9} />
      </mesh>
      <mesh position={[0, -height / 2, 0.0015]}>
        <planeGeometry args={[width, 0.008]} />
        <meshBasicMaterial color={color} transparent opacity={0.7} />
      </mesh>
      <Text
        position={[0, 0, 0.004]}
        fontSize={fontSize}
        color={color}
        anchorX="center"
        anchorY="middle"
        font={FONT_URL}
        letterSpacing={0.06}
      >
        {label}
      </Text>
    </group>
  );
}

// ── Title / Start screen ──────────────────────────────────────────────────────

function TitleScreen({ accent }: { accent: string }) {
  const { startGame } = useGameStore();
  const { tutorialPending, completeTutorial } = useSettingsStore();

  // If tutorial is pending, the parent already shows TutorialOverlay — this
  // path is reached only when tutorial is done (subsequent launches).
  const handleStart = () => {
    if (tutorialPending) {
      // Should not happen (parent gates it), but belt-and-suspenders.
      completeTutorial();
    }
    startGame();
  };

  const handleTutorial = () => {
    // Re-show the tutorial: the parent TutorialOverlay takes over automatically
    // once tutorialPending becomes true.
    useSettingsStore.getState().resetSettings();
    // resetSettings re-sets tutorialPending = true (among other defaults).
    // The parent Game3DMenu re-renders and routes to TutorialOverlay.
  };

  return (
    <group position={[0, 1.55, -2]}>
      <PanelBG width={1.3} height={1.05} accent={accent} />

      <group position={[0, 0, 0.004]}>
        {/* Brand title */}
        <Text
          position={[0, 0.38, 0]}
          fontSize={0.18}
          color={accent}
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          letterSpacing={0.04}
        >
          SWAT-A-FLY
        </Text>
        {/* Static yellow "fly" dot beside the title — right of the last glyph,
            below the top stripe, slightly in front of the text plane. */}
        <mesh position={[0.62, 0.43, 0.001]}>
          <circleGeometry args={[0.025, 16]} />
          <meshBasicMaterial color="#facc15" />
        </mesh>

        <Text
          position={[0, 0.22, 0]}
          fontSize={0.055}
          color="#9aa6c4"
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          letterSpacing={0.1}
        >
          VR FLY SWATTING
        </Text>

        <Divider y={0.1} />

        {/* START stays at y -0.04 (world 1.51) — e2e START_CLICK projects here. */}
        <MenuButton y={-0.04} label="START GAME" color={accent} fontSize={0.1} width={0.86} primary onPress={handleStart} />
        <MenuButton y={-0.2} label="SETTINGS" color="#c9d1e6" fontSize={0.075} width={0.7} onPress={openSettings} />
        <MenuButton y={-0.34} label="TUTORIAL" color="#9aa6c4" fontSize={0.068} width={0.7} onPress={handleTutorial} />
      </group>
    </group>
  );
}

// ── Game-over screen ──────────────────────────────────────────────────────────

function GameOverScreen({ accent }: { accent: string }) {
  const { score, combo, highScore, resetGame } = useGameStore();

  const handleMenu = () => {
    // resetGame returns to the title screen (isStarted=false, isGameOver=false)
    resetGame();
  };

  const isHighScore = score > 0 && score >= highScore;

  return (
    <group position={[0, 1.55, -2]}>
      <PanelBG width={1.3} height={1.28} accent="#cc3333" />

      <group position={[0, 0, 0.004]}>
        {/* GAME OVER header */}
        <Text
          position={[0, 0.52, 0]}
          fontSize={0.16}
          color="#ff4444"
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
        >
          GAME OVER
        </Text>

        <Divider y={0.38} />

        {/* Score summary */}
        <Text
          position={[-0.45, 0.26, 0]}
          fontSize={0.058}
          color="#9aa6c4"
          anchorX="left"
          anchorY="middle"
          font={FONT_URL}
        >
          Final Score
        </Text>
        <Text
          position={[0.45, 0.26, 0]}
          fontSize={0.1}
          color="#ffffff"
          anchorX="right"
          anchorY="middle"
          font={FONT_URL}
        >
          {score.toLocaleString()}
        </Text>

        {/* Combo peak */}
        <Text
          position={[-0.45, 0.13, 0]}
          fontSize={0.058}
          color="#9aa6c4"
          anchorX="left"
          anchorY="middle"
          font={FONT_URL}
        >
          Peak Combo
        </Text>
        <Text
          position={[0.45, 0.13, 0]}
          fontSize={0.09}
          color={accent}
          anchorX="right"
          anchorY="middle"
          font={FONT_URL}
        >
          x{combo}
        </Text>

        {/* High score row */}
        <Text
          position={[-0.45, 0.0, 0]}
          fontSize={0.058}
          color="#9aa6c4"
          anchorX="left"
          anchorY="middle"
          font={FONT_URL}
        >
          High Score
        </Text>
        <Text
          position={[0.45, 0.0, 0]}
          fontSize={0.08}
          color={isHighScore ? '#facc15' : '#6b7690'}
          anchorX="right"
          anchorY="middle"
          font={FONT_URL}
        >
          {isHighScore ? 'NEW! ' : ''}{highScore.toLocaleString()}
        </Text>

        <Divider y={-0.1} />

        {/* Action buttons */}
        <MenuButton y={-0.24} label="RESTART" color={accent} fontSize={0.09} width={0.8} primary onPress={resetGame} />
        <MenuButton y={-0.4} label="MENU" color="#c9d1e6" fontSize={0.075} width={0.6} onPress={handleMenu} />
      </group>
    </group>
  );
}

// ── Root component ────────────────────────────────────────────────────────────

export function Game3DMenu() {
  const { isStarted, isGameOver } = useGameStore();
  const { tutorialPending } = useSettingsStore();
  const colorblindMode = useSettingsStore((s) => s.colorblindMode);
  const accent = colorblindMode ? ACCENT_CB : ACCENT_DEFAULT;

  // While game is running — nothing to show
  if (isStarted && !isGameOver) return null;

  // Game-over screen
  if (isGameOver) {
    return <GameOverScreen accent={accent} />;
  }

  // Pre-game: first-run tutorial gates start (tutorialPending = true by default)
  if (tutorialPending) {
    return <TutorialOverlay onStart={() => { /* startGame called inside TutorialOverlay */ }} />;
  }

  // Pre-game: title/start screen (tutorial already seen)
  return <TitleScreen accent={accent} />;
}
