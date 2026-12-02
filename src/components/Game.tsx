import { createXRStore, XR } from '@react-three/xr';
import {
  Sky,
  Environment as DreiEnvironment,
  Lightformer,
  OrbitControls,
  PerformanceMonitor,
} from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
// M4 perf: Quest XR configuration constants
import {
  XR_FOVEATION,
  XR_FRAMEBUFFER_SCALE,
  ADAPTIVE_DPR_MIN,
  ADAPTIVE_DPR_MAX,
  adaptiveDprBounds,
} from '../xr/perfConfig';
import { useGameStore, type EnvironmentType } from '../hooks/useGameStore';
import { useGameLoop } from '../hooks/useGameLoop';
import { Fly } from './Fly';
import { Weapon } from './Weapon';
import { Environment } from './Environment';
import { HUD } from './HUD';
import { Game3DMenu } from './Game3DMenu';
import { useAudio } from '../audio/useAudio';
import { KillParticles } from './effects/KillParticles';
import { ScreenOverlay } from './effects/ScreenOverlay';
import { ComboVFX } from './effects/ComboVFX';
import { SlowMo } from './effects/SlowMo';
import { useVFX, _bindKillIdSetter } from './effects/useVFX';
// M3: comfort/settings
import { SettingsController } from './settings/SettingsController';
import { ComfortVignette } from './settings/ComfortVignette';
import { SettingsPanel2D } from './settings/SettingsPanel2D';
import { useAudioVolumeSync } from './settings/useAudioVolumeSync';
// M3 VRC: pause-on-headset-removal (Functional.2) + focus-aware controllers (Input.4)
import { VRCLifecycleMount } from '../xr/useVRCLifecycle';
// M4 VRC perf: FPS/frame-time/draw-call overlay (2D + in-VR) + toggle wiring
import { useSettingsStore } from '../hooks/useSettingsStore';
import { PerfSampler } from './perf/usePerfSampler';
import { PerfOverlay2D } from './perf/PerfOverlay2D';
import { PerfOverlay3D } from './perf/PerfOverlay3D';
import { usePerfStatsToggle } from './perf/PerfStatsToggle';
// M4 VRC Performance.3: <4s head-tracked startup — session gate + loading indicator
import { XRSessionGate } from '../xr/XRSessionGate';

// M4 perf: foveation=1.0 (max fixed-foveation, safe for fast-action VR) +
// frameBufferScaling=1.0 (explicit device-native; prevents unbounded over-resolve).
const E2E_ENABLED =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e');
const XR_EMULATION_ENABLED =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('e2e') === 'xr';

const store = createXRStore({
  foveation: XR_FOVEATION,
  frameBufferScaling: XR_FRAMEBUFFER_SCALE,
  // Browser E2E installs IWER directly below. The wrapper's built-in DevUI uses
  // a second Three.js version and throws during every emulated XR frame.
  emulate: E2E_ENABLED ? false : undefined,
});

// E2E-only seam (same window-global pattern as window.__openSettings).
// Inert unless the page is loaded with ?e2e — never active for players.
// Exposes the real XR store so tests can drive the iwer XRDevice
// (store.getState().emulator) and observe session state.
if (E2E_ENABLED) {
  const e2eState = { managerReady: false, managerBindCount: 0 };
  const setWebXRManager = store.setWebXRManager.bind(store);
  store.setWebXRManager = ((manager: Parameters<typeof store.setWebXRManager>[0]) => {
    setWebXRManager(manager);
    e2eState.managerReady = true;
    e2eState.managerBindCount += 1;
  }) as typeof store.setWebXRManager;
  (window as Window & { __xrStore?: typeof store }).__xrStore = store;
  (window as Window & { __xrE2E?: typeof e2eState }).__xrE2E = e2eState;
}

if (XR_EMULATION_ENABLED) {
  void import('iwer')
    .then(({ XRDevice, metaQuest3 }) => {
      const emulator = new XRDevice(metaQuest3);
      emulator.installRuntime();
      store.setState({ emulator });
    })
    .catch((error) => console.error('IWER E2E runtime unavailable:', error));
}

// Per-venue stylized PBR lighting rigs — single-pass directional soft shadows
// (replaces the 6-pass cube shadow map of pointLight) + zero-network procedural IBL.
interface VenueLighting {
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  keyPos: [number, number, number];
  fog: [color: string, near: number, far: number] | null;
}

const VENUE_LIGHTING: Record<EnvironmentType, VenueLighting> = {
  KITCHEN: {
    hemiSky: '#dbe7ff',
    hemiGround: '#3d2c1e',
    hemiIntensity: 0.75,
    keyColor: '#fff4e0',
    keyIntensity: 2.2,
    keyPos: [3, 6, -4],
    fog: null,
  },
  PICNIC: {
    hemiSky: '#9fd3ff',
    hemiGround: '#2f5a26',
    hemiIntensity: 0.85,
    keyColor: '#fff8e6',
    keyIntensity: 2.6,
    keyPos: [6, 9, 4],
    fog: ['#c8e4f5', 18, 55],
  },
  SPACE: {
    hemiSky: '#38bdf8',
    hemiGround: '#090d1a',
    hemiIntensity: 0.45,
    keyColor: '#a5c8ff',
    keyIntensity: 1.6,
    keyPos: [-6, 8, -5],
    fog: ['#05070f', 22, 65],
  },
  CHINA_SHOP: {
    hemiSky: '#f7efe6',
    hemiGround: '#3b1d4a',
    hemiIntensity: 0.7,
    keyColor: '#ffebd2',
    keyIntensity: 2.0,
    keyPos: [2, 7, 3],
    fog: ['#2a1533', 10, 24],
  },
  PASSTHROUGH: {
    hemiSky: '#e8f0ff',
    hemiGround: '#262b38',
    hemiIntensity: 0.75,
    keyColor: '#ffffff',
    keyIntensity: 1.8,
    keyPos: [3, 6, 3],
    fog: null,
  },
};

function ProceduralVenueIBL({ environment }: { environment: EnvironmentType }) {
  if (environment === 'PASSTHROUGH') return null;

  return (
    <DreiEnvironment key={environment} resolution={64} frames={1}>
      {environment === 'KITCHEN' && (
        <>
          <Lightformer
            form="rect"
            intensity={2.4}
            color="#fff3dc"
            scale={[5, 3, 1]}
            position={[0, 3, -6]}
            target={[0, 1, 0]}
          />
          <Lightformer
            form="ring"
            intensity={1.2}
            color="#dbe7ff"
            scale={8}
            position={[0, 8, 0]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          <Lightformer
            form="rect"
            intensity={0.6}
            color="#d8b998"
            scale={[10, 10, 1]}
            position={[0, -4, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          />
        </>
      )}
      {environment === 'PICNIC' && (
        <>
          <Lightformer
            form="circle"
            intensity={3.0}
            color="#fff7df"
            scale={4}
            position={[6, 8, 4]}
            target={[0, 0, 0]}
          />
          <Lightformer
            form="ring"
            intensity={1.5}
            color="#9fd3ff"
            scale={14}
            position={[0, 10, 0]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          <Lightformer
            form="rect"
            intensity={0.7}
            color="#4b833c"
            scale={[16, 16, 1]}
            position={[0, -5, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          />
        </>
      )}
      {environment === 'SPACE' && (
        <>
          <Lightformer
            form="ring"
            intensity={1.8}
            color="#60a5fa"
            scale={10}
            position={[-6, 7, -6]}
            target={[0, 0, 0]}
          />
          <Lightformer
            form="rect"
            intensity={1.1}
            color="#38bdf8"
            scale={[6, 2, 1]}
            position={[7, 3, 4]}
            target={[0, 0, 0]}
          />
          <Lightformer
            form="ring"
            intensity={0.65}
            color="#1DB954"
            scale={8}
            position={[0, -4, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          />
        </>
      )}
      {environment === 'CHINA_SHOP' && (
        <>
          <Lightformer
            form="ring"
            intensity={2.2}
            color="#ffe8c8"
            scale={5}
            position={[0, 6, 0]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          <Lightformer
            form="rect"
            intensity={1.0}
            color="#f7efe6"
            scale={[8, 4, 1]}
            position={[0, 2.5, 6]}
            target={[0, 1, 0]}
          />
          <Lightformer
            form="rect"
            intensity={0.6}
            color="#5b2a6e"
            scale={[10, 10, 1]}
            position={[0, -4, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          />
        </>
      )}
    </DreiEnvironment>
  );
}

export function Game() {
  // IWER replaces browser XR globals. Let that finish before Three snapshots
  // capabilities in its renderer; real-player rendering remains immediate.
  const xrRuntimeReady = useSyncExternalStore(
    store.subscribe,
    () => !XR_EMULATION_ENABLED || store.getState().emulator != null,
    () => !XR_EMULATION_ENABLED,
  );
  useEffect(() => {
    // Browser-relative proof of the committed interactive shell. Playwright's
    // wall clock can include unrelated hosted-runner scheduling pauses.
    if (performance.getEntriesByName('swatafly:app-ready', 'mark').length === 0) {
      performance.mark('swatafly:app-ready');
    }
  }, []);

  // Audio layer: subscribes to game events, synthesises SFX. Must be inside
  // the component so it mounts/unmounts with the game and can be GC'd cleanly.
  useAudio();

  // M3: sync masterVolume from settings store → AudioManager gain node.
  useAudioVolumeSync();

  // M3: track whether 2D settings panel is open.
  const [settingsOpen, setSettingsOpen] = useState(false);

  // M4: perf overlay visibility (settings flag) + toggle wiring (URL ?perf / P key).
  const showPerfStats = useSettingsStore((s) => s.showPerfStats);
  const masterVolume = useSettingsStore((s) => s.masterVolume);
  const setMasterVolume = useSettingsStore((s) => s.setMasterVolume);
  const prevVolumeRef = useRef(0.8);
  usePerfStatsToggle();

  const toggleMute = () => {
    if (masterVolume > 0) {
      prevVolumeRef.current = masterVolume;
      setMasterVolume(0);
    } else {
      setMasterVolume(prevVolumeRef.current > 0 ? prevVolumeRef.current : 0.8);
    }
  };

  // M4 perf: adaptive DPR driven by PerformanceMonitor. Starts at max;
  // declines under sustained frame pressure, recovers when headroom returns.
  const [dpr, setDpr] = useState(ADAPTIVE_DPR_MAX);

  // VFX layer: subscribes to kill events, spawns particle bursts.
  const { setKillFlyId } = useVFX();
  // Bind the module-level setter so Fly.tsx can correlate positions synchronously
  _bindKillIdSetter(setKillFlyId);

  const { isStarted, isGameOver, environment, insectsSpawned, combo, weapon } = useGameStore();
  const lighting = VENUE_LIGHTING[environment];

  const {
    flies,
    activePots,
    flyData,
    hitFly,
    removeFly,
    updateFlyPosition,
    getFlyInitialPosition,
    breakPot,
  } = useGameLoop();

  return (
    <div className="sf-stage w-full h-screen relative overflow-hidden font-sans">
      {/* Logo */}
      <div className="absolute top-6 left-6 z-20 flex items-center gap-3 pointer-events-none select-none">
        <div className="relative w-12 h-12 bg-[#1DB954] rounded-2xl rotate-[-6deg] flex items-center justify-center shadow-lg shadow-[#1DB954]/30 ring-2 ring-[#0d1220]">
          <div className="w-8 h-8 flex flex-col gap-1 items-center justify-center">
            <div className="w-6 h-1.5 bg-[#0d1220] rounded-full opacity-90" />
            <div className="w-5 h-1.5 bg-[#0d1220] rounded-full opacity-70" />
            <div className="w-4 h-1.5 bg-[#0d1220] rounded-full opacity-50" />
          </div>
          <div className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-[#facc15] ring-2 ring-[#0d1220]" />
        </div>
        <div className="leading-none">
          <div className="text-white font-black text-2xl tracking-tighter italic drop-shadow-[0_2px_0_rgba(0,0,0,0.6)]">
            Swat-a-fly
          </div>
          <div className="mt-1 text-[9px] font-black uppercase tracking-[0.35em] text-[#1DB954]/80">
            Arcade
          </div>
        </div>
      </div>

      {/* XR entry button */}
      {environment === 'PASSTHROUGH' ? (
        <button
          onClick={() =>
            store.enterAR().catch((e) => console.warn('AR entry unavailable:', e?.message ?? e))
          }
          className="absolute top-4 right-4 z-10 px-6 py-3 bg-[#1DB954] text-[#0d1220] rounded-full font-black tracking-widest hover:bg-[#1ed760] transition-all shadow-[0_6px_0_#0f7a37] hover:shadow-[0_4px_0_#0f7a37] hover:translate-y-[2px] active:shadow-none active:translate-y-[6px]"
        >
          ENTER PASSTHROUGH
        </button>
      ) : (
        <button
          onClick={() =>
            store.enterVR().catch((e) => console.warn('VR entry unavailable:', e?.message ?? e))
          }
          className="absolute top-4 right-4 z-10 px-6 py-3 bg-[#0d1220] text-white border-2 border-[#1DB954] rounded-full font-black tracking-widest hover:bg-[#141b2e] transition-all shadow-[0_6px_0_#0f7a37] hover:shadow-[0_4px_0_#0f7a37] hover:translate-y-[2px] active:shadow-none active:translate-y-[6px]"
        >
          ENTER VR
        </button>
      )}

      {/* 3D scene */}
      {/* M4 perf: antialias=false (Quest has its own MSAA layer; disabling avoids
           double resolve cost). powerPreference='high-performance' keeps the GPU
           governor awake. alpha:true preserved (passthrough AR requires it).
           dpr is adaptive: PerformanceMonitor drives it between ADAPTIVE_DPR_MIN
           and ADAPTIVE_DPR_MAX as a safety net toward the 72-FPS VRC target. */}
      {xrRuntimeReady && (<Canvas
        shadows="percentage"
        camera={{ position: [0, 1.6, 3], fov: 70 }}
        gl={{
          alpha: true,
          antialias: false,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
        }}
        dpr={[ADAPTIVE_DPR_MIN, dpr]}
      >
        {/* M4 perf: PerformanceMonitor wraps the XR scene as a safety net toward
             72 FPS. When the sampled FPS fraction drops below the lower bound for
             `iterations` windows it steps DPR down by `step`; when it rises above
             the upper bound it steps back up. bounds uses conservative thresholds
             (see adaptiveDprBounds) to avoid flipflopping. flipflops=3 means we
             stop adapting after 3 oscillations and hold the lowest stable DPR.
             This is behavior-preserving: only rendering resolution changes, never
             game logic, physics, audio, or haptics. Non-VR path benefits too. */}
        <PerformanceMonitor
          iterations={3}
          threshold={0.1}
          step={0.2}
          flipflops={3}
          bounds={adaptiveDprBounds}
          onDecline={() =>
            setDpr((d) => Math.max(ADAPTIVE_DPR_MIN, parseFloat((d - 0.2).toFixed(2))))
          }
          onIncline={() =>
            setDpr((d) => Math.min(ADAPTIVE_DPR_MAX, parseFloat((d + 0.2).toFixed(2))))
          }
        >
        <XR store={store}>
          {/*
           * M4 VRC Performance.3: XRSessionGate defers all heavy scene content
           * until AFTER the XR session is granted.  The gate is transparent on
           * the desktop/non-VR path (renders children immediately).
           *
           * Inside VR the sequence is:
           *   1. User taps "ENTER VR" → store.enterVR() → browser requests session.
           *   2. Session is granted (XRSession non-null) → gate renders VRLoadingIndicator
           *      (cheap: ground + animated ring, zero network requests).
           *   3. One React render cycle later → gate mounts the full heavy subtree.
           *   4. Heavy content (DreiEnvironment HDR, fonts, scene geometry) loads in
           *      the background while head-tracked loading indicator is already visible.
           *
           * VRCLifecycleMount and OrbitControls are kept OUTSIDE the gate: the
           * lifecycle hook needs to observe the session visibility state from the
           * very first frame, and OrbitControls is cheap + needed for desktop mode.
           */}

          {/* M3 VRC: pause-on-headset-removal (Functional.2) + focus-aware
               controllers (Input.4) — outside the gate so it mounts with the session */}
          <VRCLifecycleMount />
          <OrbitControls makeDefault />

          <XRSessionGate>
            {environment !== 'SPACE' && environment !== 'PASSTHROUGH' && (
              <Sky sunPosition={[100, 20, 100]} />
            )}
            {lighting.fog && <fog attach="fog" args={lighting.fog} />}
            {/* Per-venue hemisphere fill + single-pass tight-frustum directional soft shadow */}
            <hemisphereLight args={[lighting.hemiSky, lighting.hemiGround, lighting.hemiIntensity]} />
            <directionalLight
              position={lighting.keyPos}
              color={lighting.keyColor}
              intensity={lighting.keyIntensity}
              castShadow
              shadow-mapSize={[512, 512]}
              shadow-bias={-0.0005}
              shadow-normalBias={0.02}
              shadow-camera-left={-6}
              shadow-camera-right={6}
              shadow-camera-top={6}
              shadow-camera-bottom={-6}
              shadow-camera-near={0.5}
              shadow-camera-far={22}
            />
            {/* Zero-network procedural per-venue IBL baked once per venue switch (frames=1) */}
            <ProceduralVenueIBL environment={environment} />

            <Environment />

            {isStarted && !isGameOver && (
              <>
                  {flies.map((fly) => {
                    const initialPosition = getFlyInitialPosition(fly.id);
                    if (!initialPosition) return null;
                    return (
                  <Fly
                    key={fly.id}
                    id={fly.id}
                    type={fly.type}
                    isDead={fly.isDead}
                    onHit={hitFly}
                    onRemove={removeFly}
                        initialPosition={initialPosition}
                    onUpdatePosition={updateFlyPosition}
                    speedMultiplier={1 + Math.floor(insectsSpawned / 10) * 0.15}
                  />
                    );
                  })}
                  {activePots.map((pot) => (
                  <mesh
                    key={pot.id}
                    position={pot.position}
                    castShadow
                    receiveShadow
                    onPointerDown={() => breakPot(pot.id)}
                  >
                    <cylinderGeometry args={[0.15, 0.1, 0.3, 16]} />
                    <meshStandardMaterial color="#bdc3c7" roughness={0.1} metalness={0.2} />
                    <mesh position={[0, 0.15, 0]}>
                      <torusGeometry args={[0.08, 0.02, 16, 32]} />
                      <meshStandardMaterial color="#bdc3c7" />
                    </mesh>
                  </mesh>
                ))}

                <Weapon
                  type={weapon}
                  flies={flyData}
                  pots={activePots}
                  onHit={hitFly}
                  onHitPot={breakPot}
                />
              </>
            )}

            {/* VFX: instanced kill particles — always mounted so pool is ready */}
              <KillParticles
                comboTier={Math.min(
                  3,
                  Math.max(0, combo >= 25 ? 3 : combo >= 10 ? 2 : combo >= 5 ? 1 : 0),
                )}
              />

            {/* VFX: visual time-scale for slow-mo effects */}
            <SlowMo />

            <Game3DMenu />

            {/* M3: in-VR settings panel + turn control + height offset */}
            <SettingsController />

            {/* M4: perf sampler (always reads gl.info when enabled) + in-VR readout */}
            {showPerfStats && (
              <>
                <PerfSampler />
                <PerfOverlay3D />
              </>
            )}
          </XRSessionGate>
        </XR>
        </PerformanceMonitor>
      </Canvas>)}

      {/* Static cabinet vignette — hidden in PASSTHROUGH AR so camera edges stay clear,
          softened on bright daytime venues, never animated */}
      {environment !== 'PASSTHROUGH' && (
        <div
          className="sf-cabinet-frame"
          aria-hidden="true"
          style={
            environment === 'PICNIC' || environment === 'KITCHEN'
              ? { opacity: 0.45 }
              : undefined
          }
        />
      )}

      {/* M3: comfort vignette DOM overlay (turns on during locomotion) */}
      <ComfortVignette />

      {/* 2D DOM overlay effects — render above canvas, below pointer events */}
      <ScreenOverlay />
      <ComboVFX />

      {/* 2D overlay */}
      <HUD />

      {/* M3: quick mute + 2D settings controls (desktop / non-VR) */}
      <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2">
        <button
          onClick={toggleMute}
          aria-label={masterVolume === 0 ? 'Unmute audio' : 'Mute audio'}
          aria-pressed={masterVolume === 0}
          title={masterVolume === 0 ? 'Unmute audio' : 'Mute audio'}
          className="px-3.5 py-2 rounded-full bg-[#0d1220]/85 backdrop-blur-xl text-[#1DB954] text-xs font-black border border-[#1DB954]/60 hover:bg-[#141b2e] transition-colors cursor-pointer"
        >
          {masterVolume === 0 ? '🔇' : '🔊'}
        </button>
        <button
          onClick={() => setSettingsOpen(true)}
          className="px-5 py-2 rounded-full bg-[#0d1220]/85 backdrop-blur-xl text-[#1DB954] text-xs font-black tracking-[0.12em] border border-[#1DB954]/60 hover:bg-[#141b2e] transition-colors cursor-pointer"
        >
          ⚙ SETTINGS
        </button>
      </div>

      {/* M3: 2D settings panel (DOM overlay) */}
      <SettingsPanel2D open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {/* M4: 2D perf readout (browser / desktop hardware-test view) */}
      {showPerfStats && <PerfOverlay2D />}
    </div>
  );
}
