/**
 * SettingsPanel2D — flat-screen (non-VR) settings overlay.
 *
 * A DOM-layer panel rendered above the Canvas.
 * Provides the same controls as SettingsPanel3D but as standard HTML elements
 * for desktop / 2D browser usage.
 *
 * M3 additions (accessibility section):
 *   - Colorblind Mode toggle
 *   - Reduce Flashing toggle (photosensitivity safety)
 *   - Aim Assist selector (off / light / strong)
 *   - Difficulty selector (easy / normal / hard)
 *   - Replay Tutorial button (re-sets tutorialPending via resetSettings is too
 *     aggressive — so we set tutorialPending = true directly)
 *
 * All changes persist immediately via useSettingsStore (localStorage-backed).
 *
 * 72-FPS CONTRACT
 * ---------------
 * This is a static DOM overlay. It only renders when `open` is true and does
 * no per-frame work. All change handlers are rare user interactions.
 */

import { useSettingsStore } from '../../hooks/useSettingsStore';
import type { AssistAim, Difficulty } from '../../hooks/useSettingsStore';

interface SettingsPanel2DProps {
  open: boolean;
  onClose: () => void;
}

const SNAP_ANGLE_OPTIONS = [15, 30, 45, 60, 90];

export function SettingsPanel2D({ open, onClose }: SettingsPanel2DProps) {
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
    resetSettings,
  } = useSettingsStore();

  if (!open) return null;

  const pct = (v: number) => Math.round(v * 100);

  const replayTutorial = () => {
    useSettingsStore.getState().completeTutorial(); // first clear
    // set it back pending by patching directly — avoids full reset
    useSettingsStore.setState({ tutorialPending: true });
    onClose();
  };

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 50,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0,0,0,0.75)',
        backdropFilter: 'blur(4px)',
        overflowY: 'auto',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        style={{
          background: '#0f0f0f',
          border: '1px solid #1DB954',
          borderRadius: '12px',
          padding: '28px 32px',
          minWidth: '340px',
          maxWidth: '440px',
          width: '100%',
          color: '#eee',
          fontFamily: 'system-ui, sans-serif',
          fontSize: '14px',
          boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
      >
        <h2 style={{ margin: '0 0 20px', color: '#1DB954', fontSize: '18px', fontWeight: 700, letterSpacing: '0.08em' }}>
          SETTINGS
        </h2>

        {/* ── Comfort ──────────────────────────────────────────────────────── */}
        <SectionHeader label="COMFORT" />

        <Row label="Turn Mode">
          <ToggleGroup
            options={[{ value: 'snap', label: 'Snap' }, { value: 'smooth', label: 'Smooth' }]}
            value={turnMode}
            onChange={(v) => setTurnMode(v as 'snap' | 'smooth')}
          />
        </Row>

        <Row label={`Snap Angle (${snapAngle}°)`}>
          <select
            value={snapAngle}
            onChange={(e) => setSnapAngle(Number(e.target.value))}
            disabled={turnMode !== 'snap'}
            style={selectStyle(turnMode !== 'snap')}
          >
            {SNAP_ANGLE_OPTIONS.map((d) => (
              <option key={d} value={d}>{d}°</option>
            ))}
          </select>
        </Row>

        <Row label="Vignette">
          <ToggleGroup
            options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
            value={vignetteOn ? 'on' : 'off'}
            onChange={(v) => setVignetteOn(v === 'on')}
          />
        </Row>

        <Row label={`Vignette Intensity (${pct(vignetteIntensity)}%)`}>
          <input
            type="range" min={0} max={1} step={0.05}
            value={vignetteIntensity}
            onChange={(e) => setVignetteIntensity(Number(e.target.value))}
            disabled={!vignetteOn}
            style={{ width: '100%', accentColor: '#1DB954', opacity: vignetteOn ? 1 : 0.4 }}
          />
        </Row>

        <Row label="Height / Posture">
          <ToggleGroup
            options={[{ value: 'standing', label: 'Standing' }, { value: 'seated', label: 'Seated' }]}
            value={heightMode}
            onChange={(v) => setHeightMode(v as 'standing' | 'seated')}
          />
        </Row>

        {/* ── Audio ────────────────────────────────────────────────────────── */}
        <SectionHeader label="AUDIO" />

        <Row label={`Master Volume (${pct(masterVolume)}%)`}>
          <input
            type="range" min={0} max={1} step={0.05}
            value={masterVolume}
            onChange={(e) => setMasterVolume(Number(e.target.value))}
            style={{ width: '100%', accentColor: '#1DB954' }}
          />
        </Row>

        <Row label={`SFX Volume (${pct(sfxVolume)}%)`}>
          <input
            type="range" min={0} max={1} step={0.05}
            value={sfxVolume}
            onChange={(e) => setSfxVolume(Number(e.target.value))}
            style={{ width: '100%', accentColor: '#1DB954' }}
          />
        </Row>

        {/* ── Controls ─────────────────────────────────────────────────────── */}
        <SectionHeader label="CONTROLS" />

        <Row label="Haptics">
          <ToggleGroup
            options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
            value={hapticsEnabled ? 'on' : 'off'}
            onChange={(v) => setHapticsEnabled(v === 'on')}
          />
        </Row>

        {/* ── Accessibility ────────────────────────────────────────────────── */}
        <SectionHeader label="ACCESSIBILITY" />

        <Row label="Colorblind Mode">
          <ToggleGroup
            options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
            value={colorblindMode ? 'on' : 'off'}
            onChange={(v) => setColorblindMode(v === 'on')}
          />
        </Row>
        <div style={{ fontSize: '11px', color: '#555', marginBottom: '8px', marginLeft: '2px' }}>
          Swaps fly/VFX palette to colorblind-safe colors + shape markers.
        </div>

        <Row label="Reduce Flashing">
          <ToggleGroup
            options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
            value={reduceFlashing ? 'on' : 'off'}
            onChange={(v) => setReduceFlashing(v === 'on')}
          />
        </Row>
        <div style={{ fontSize: '11px', color: '#555', marginBottom: '8px', marginLeft: '2px' }}>
          Suppresses combo burst flashes and screen strobe effects.
        </div>

        <Row label="Aim Assist">
          <ToggleGroup
            options={[
              { value: 'off', label: 'Off' },
              { value: 'light', label: 'Light' },
              { value: 'strong', label: 'Strong' },
            ]}
            value={assistAim}
            onChange={(v) => setAssistAim(v as AssistAim)}
          />
        </Row>

        <Row label="Difficulty">
          <ToggleGroup
            options={[
              { value: 'easy', label: 'Easy' },
              { value: 'normal', label: 'Normal' },
              { value: 'hard', label: 'Hard' },
            ]}
            value={difficulty}
            onChange={(v) => setDifficulty(v as Difficulty)}
          />
        </Row>

        {/* ── Tutorial ─────────────────────────────────────────────────────── */}
        <SectionHeader label="TUTORIAL" />

        <Row label="First-run tutorial">
          <button
            onClick={replayTutorial}
            style={{
              background: 'transparent',
              border: '1px solid #1DB954',
              color: '#1DB954',
              borderRadius: '6px',
              padding: '5px 14px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
              letterSpacing: '0.06em',
              width: '100%',
            }}
          >
            Replay Tutorial
          </button>
        </Row>

        {/* ── Developer (M4 perf instrumentation) ──────────────────────────── */}
        <SectionHeader label="DEVELOPER" />

        <Row label="Perf Overlay">
          <ToggleGroup
            options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
            value={showPerfStats ? 'on' : 'off'}
            onChange={(v) => setShowPerfStats(v === 'on')}
          />
        </Row>
        <div style={{ fontSize: '11px', color: '#555', marginBottom: '8px', marginLeft: '2px' }}>
          On-screen FPS / frame time / draw calls (also toggled with the P key or ?perf URL).
        </div>

        {/* ── Footer ──────────────────────────────────────────────────────── */}
        <div style={{ marginTop: '24px', display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button
            onClick={resetSettings}
            style={{
              background: 'transparent',
              border: '1px solid #555',
              color: '#999',
              borderRadius: '6px',
              padding: '8px 16px',
              cursor: 'pointer',
              fontSize: '13px',
            }}
          >
            Reset Defaults
          </button>
          <button
            onClick={onClose}
            style={{
              background: '#1DB954',
              border: 'none',
              color: '#000',
              borderRadius: '6px',
              padding: '8px 20px',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: '13px',
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Sub-components ───────────────────────────────────────────────────────────

function SectionHeader({ label }: { label: string }) {
  return (
    <div style={{
      color: '#555',
      fontSize: '10px',
      letterSpacing: '0.15em',
      fontWeight: 600,
      margin: '16px 0 8px',
      borderBottom: '1px solid #222',
      paddingBottom: '4px',
    }}>
      {label}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '12px' }}>
      <span style={{ color: '#aaa', flexShrink: 0, minWidth: '140px' }}>{label}</span>
      <div style={{ flexGrow: 1 }}>{children}</div>
    </div>
  );
}

function ToggleGroup({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: '4px' }}>
      {options.map((opt) => (
        <button
          key={opt.value}
          onClick={() => onChange(opt.value)}
          style={{
            flex: 1,
            padding: '5px 8px',
            borderRadius: '4px',
            border: value === opt.value ? '1px solid #1DB954' : '1px solid #333',
            background: value === opt.value ? '#1DB954' : '#1a1a1a',
            color: value === opt.value ? '#000' : '#aaa',
            fontWeight: value === opt.value ? 700 : 400,
            cursor: 'pointer',
            fontSize: '12px',
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function selectStyle(disabled: boolean): React.CSSProperties {
  return {
    background: '#1a1a1a',
    border: '1px solid #333',
    color: disabled ? '#555' : '#eee',
    borderRadius: '4px',
    padding: '4px 8px',
    width: '100%',
    cursor: disabled ? 'not-allowed' : 'pointer',
  };
}
