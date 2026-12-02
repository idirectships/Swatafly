/**
 * SettingsPanel3D — in-VR floating settings panel.
 *
 * Rendered inside the Canvas/XR context as a Three.js scene graph node.
 * Uses @react-three/drei Text for crisp VR text (SDF font).
 *
 * M3 additions (accessibility section):
 *   - Colorblind Mode toggle
 *   - Reduce Flashing toggle
 *   - Aim Assist cycling
 *   - Difficulty cycling
 *   - Replay Tutorial action
 *
 * LAYOUT
 * ------
 * A floating panel anchored at ~eye level in front of the player.
 * Sections: Comfort | Audio | Controls | Accessibility | Tutorial
 * Each interactive row shows the current value; clicking (onPointerDown) cycles
 * or toggles the option and persists it via useSettingsStore.
 *
 * 72-FPS CONTRACT
 * ---------------
 * The panel only mounts when `open` is true (caller gates it).
 * Pointer events on Text are infrequent menu interactions — no per-frame work.
 * Text uses a precompiled SDF atlas; geometry is static once rendered.
 *
 * NOTE: @react-three/drei's <Text> component is used for crisp SDF text in VR.
 * We use the same Google Fonts Inter woff as Game3DMenu.tsx for consistency.
 */

import { Text } from '@react-three/drei';
import { useSettingsStore } from '../../hooks/useSettingsStore';
import type { AssistAim, Difficulty } from '../../hooks/useSettingsStore';

// Re-use the same font as Game3DMenu to share the SDF atlas
const FONT_URL = '/fonts/Inter-Regular.ttf';

interface SettingsPanel3DProps {
  onClose: () => void;
}

/** Render a labelled row with a value/button on the right side. */
function Row({
  y,
  label,
  value,
  onClick,
}: {
  y: number;
  label: string;
  value: string;
  onClick?: () => void;
}) {
  return (
    <group position={[0, y, 0]}>
      {/* Label */}
      <Text
        position={[-0.58, 0, 0]}
        fontSize={0.065}
        color="#cccccc"
        anchorX="left"
        anchorY="middle"
        font={FONT_URL}
      >
        {label}
      </Text>
      {/* Value (tappable) */}
      <Text
        position={[0.58, 0, 0]}
        fontSize={0.065}
        color="#1DB954"
        anchorX="right"
        anchorY="middle"
        font={FONT_URL}
        onPointerDown={onClick}
      >
        {value}
      </Text>
    </group>
  );
}

/** Section header */
function SectionLabel({ y, label }: { y: number; label: string }) {
  return (
    <Text
      position={[0, y, 0]}
      fontSize={0.058}
      color="#888888"
      anchorX="center"
      anchorY="middle"
      font={FONT_URL}
    >
      {'— ' + label + ' —'}
    </Text>
  );
}

// Aim assist cycle order
const AIM_CYCLE: AssistAim[] = ['off', 'light', 'strong'];
const DIFF_CYCLE: Difficulty[] = ['easy', 'normal', 'hard'];

export function SettingsPanel3D({ onClose }: SettingsPanel3DProps) {
  const {
    turnMode, setTurnMode,
    snapAngle, setSnapAngle,
    vignetteOn, setVignetteOn,
    vignetteIntensity, setVignetteIntensity,
    heightMode, setHeightMode,
    masterVolume, setMasterVolume,
    sfxVolume, setSfxVolume,
    hapticsEnabled, setHapticsEnabled,
    colorblindMode, setColorblindMode,
    reduceFlashing, setReduceFlashing,
    assistAim, setAssistAim,
    difficulty, setDifficulty,
    showPerfStats, setShowPerfStats,
  } = useSettingsStore();

  // Snap angle cycles through common values
  const cycleSnapAngle = () => {
    const steps = [15, 30, 45, 60, 90];
    const idx = steps.indexOf(snapAngle);
    setSnapAngle(steps[(idx + 1) % steps.length]);
  };

  // Cycle volume through 10% increments
  const cycleVolume = (current: number, setter: (v: number) => void) => {
    const next = Math.round((current + 0.1) * 10) / 10;
    setter(next > 1 ? 0 : next);
  };

  // Vignette intensity cycle
  const cycleVignetteIntensity = () => {
    const steps = [0.25, 0.5, 0.75, 1.0];
    const closest = steps.reduce((a, b) =>
      Math.abs(b - vignetteIntensity) < Math.abs(a - vignetteIntensity) ? b : a
    );
    const idx = steps.indexOf(closest);
    setVignetteIntensity(steps[(idx + 1) % steps.length]);
  };

  const cycleAssistAim = () => {
    const idx = AIM_CYCLE.indexOf(assistAim);
    setAssistAim(AIM_CYCLE[(idx + 1) % AIM_CYCLE.length]);
  };

  const cycleDifficulty = () => {
    const idx = DIFF_CYCLE.indexOf(difficulty);
    setDifficulty(DIFF_CYCLE[(idx + 1) % DIFF_CYCLE.length]);
  };

  const replayTutorial = () => {
    useSettingsStore.setState({ tutorialPending: true });
    onClose();
  };

  const pct = (v: number) => Math.round(v * 100) + '%';

  // Panel taller to accommodate accessibility section
  // height = 2.6 units
  return (
    <group position={[0, 1.45, -1.8]}>
      {/* Background quad */}
      <mesh>
        <planeGeometry args={[1.44, 2.94]} />
        <meshBasicMaterial color="#111111" transparent opacity={0.88} />
      </mesh>

      {/* Border */}
      <mesh position={[0, 0, -0.001]}>
        <planeGeometry args={[1.48, 2.98]} />
        <meshBasicMaterial color="#1DB954" transparent opacity={0.5} />
      </mesh>

      {/* Content sits slightly in front of the background */}
      <group position={[0, 0, 0.002]}>

        {/* Title */}
        <Text
          position={[0, 1.22, 0]}
          fontSize={0.1}
          color="#1DB954"
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
        >
          SETTINGS
        </Text>

        {/* ── Comfort ─────────────────────────────────────────────────────── */}
        <SectionLabel y={1.07} label="COMFORT" />
        <Row
          y={0.94}
          label="Turn Mode"
          value={turnMode === 'snap' ? 'Snap' : 'Smooth'}
          onClick={() => setTurnMode(turnMode === 'snap' ? 'smooth' : 'snap')}
        />
        <Row
          y={0.83}
          label="Snap Angle"
          value={snapAngle + '°'}
          onClick={cycleSnapAngle}
        />
        <Row
          y={0.72}
          label="Vignette"
          value={vignetteOn ? 'On' : 'Off'}
          onClick={() => setVignetteOn(!vignetteOn)}
        />
        <Row
          y={0.61}
          label="Vignette Level"
          value={vignetteOn ? pct(vignetteIntensity) : 'n/a'}
          onClick={vignetteOn ? cycleVignetteIntensity : undefined}
        />
        <Row
          y={0.50}
          label="Height"
          value={heightMode === 'seated' ? 'Seated' : 'Standing'}
          onClick={() => setHeightMode(heightMode === 'seated' ? 'standing' : 'seated')}
        />

        {/* ── Audio ───────────────────────────────────────────────────────── */}
        <SectionLabel y={0.37} label="AUDIO" />
        <Row
          y={0.24}
          label="Master Volume"
          value={pct(masterVolume)}
          onClick={() => cycleVolume(masterVolume, setMasterVolume)}
        />
        <Row
          y={0.13}
          label="SFX Volume"
          value={pct(sfxVolume)}
          onClick={() => cycleVolume(sfxVolume, setSfxVolume)}
        />

        {/* ── Controls ────────────────────────────────────────────────────── */}
        <SectionLabel y={0.0} label="CONTROLS" />
        <Row
          y={-0.13}
          label="Haptics"
          value={hapticsEnabled ? 'On' : 'Off'}
          onClick={() => setHapticsEnabled(!hapticsEnabled)}
        />

        {/* ── Accessibility ────────────────────────────────────────────────── */}
        <SectionLabel y={-0.27} label="ACCESSIBILITY" />
        <Row
          y={-0.40}
          label="Colorblind Mode"
          value={colorblindMode ? 'On' : 'Off'}
          onClick={() => setColorblindMode(!colorblindMode)}
        />
        <Row
          y={-0.51}
          label="Reduce Flashing"
          value={reduceFlashing ? 'On' : 'Off'}
          onClick={() => setReduceFlashing(!reduceFlashing)}
        />
        <Row
          y={-0.62}
          label="Aim Assist"
          value={assistAim.charAt(0).toUpperCase() + assistAim.slice(1)}
          onClick={cycleAssistAim}
        />
        <Row
          y={-0.73}
          label="Difficulty"
          value={difficulty.charAt(0).toUpperCase() + difficulty.slice(1)}
          onClick={cycleDifficulty}
        />

        {/* ── Developer (M4 perf instrumentation) ──────────────────────────── */}
        <SectionLabel y={-0.87} label="DEVELOPER" />
        <Row
          y={-1.0}
          label="Perf Overlay"
          value={showPerfStats ? 'On' : 'Off'}
          onClick={() => setShowPerfStats(!showPerfStats)}
        />

        {/* ── Tutorial ─────────────────────────────────────────────────────── */}
        <SectionLabel y={-1.14} label="TUTORIAL" />
        <Text
          position={[0, -1.27, 0]}
          fontSize={0.07}
          color="#888888"
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          onPointerDown={replayTutorial}
        >
          [ Replay Tutorial ]
        </Text>

        {/* Close button */}
        <Text
          position={[0, -1.45, 0]}
          fontSize={0.09}
          color="#ffffff"
          anchorX="center"
          anchorY="middle"
          font={FONT_URL}
          onPointerDown={onClose}
        >
          [ CLOSE ]
        </Text>
      </group>
    </group>
  );
}
