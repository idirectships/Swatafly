/**
 * PerfOverlay3D — the in-VR (world-space) perf readout (M4).
 *
 * A small floating panel anchored in front of and below the player's eyeline,
 * so the Director can read FPS / frame time / draw calls WHILE inside the
 * headset during the hardware test. Mount INSIDE the Canvas/XR tree in Game.tsx
 * (gated on showPerfStats by the caller).
 *
 * Like the 2D overlay, it does NOT re-render per frame: it registers a redraw
 * sink with the sampler and imperatively updates the troika SDF <Text> meshes
 * via refs on the throttled (~6 Hz) display tick. Updating `.text` + calling
 * `.sync()` a few times a second is cheap; per-frame text re-layout would not be.
 *
 * Uses the same Inter SDF font URL as the other in-VR text so the atlas is
 * shared (no extra texture upload).
 */

import { useEffect, useRef } from 'react';
import { Text } from '@react-three/drei';
import { registerPerfSink } from './usePerfSampler';
import {
  sharedSample,
  formatLines,
  fpsBand,
  BAND_COLOR,
} from './perfStats';

// Same font as Game3DMenu / SettingsPanel3D — shares the SDF atlas.
const FONT_URL = '/fonts/Inter-Regular.ttf';

/** Minimal troika-text imperative surface we touch. */
interface TroikaText {
  text: string;
  color: string;
  sync: () => void;
}

export function PerfOverlay3D(): React.ReactElement {
  const fpsRef = useRef<TroikaText | null>(null);
  const bodyRef = useRef<TroikaText | null>(null);

  useEffect(() => {
    const redraw = () => {
      const fps = fpsRef.current;
      const body = bodyRef.current;
      if (!fps || !body) return;
      const lines = formatLines(sharedSample);
      fps.text = lines[0];
      fps.color = BAND_COLOR[fpsBand(sharedSample.fps)];
      fps.sync();
      body.text = lines.slice(1).join('\n');
      body.sync();
    };
    redraw();
    return registerPerfSink(redraw);
  }, []);

  // Anchored slightly below eye level, ~1.4 m ahead, so it doesn't block aim.
  return (
    <group position={[0, 1.15, -1.4]} renderOrder={999}>
      {/* Background quad */}
      <mesh>
        <planeGeometry args={[0.62, 0.34]} />
        <meshBasicMaterial
          color="#000000"
          transparent
          opacity={0.7}
          depthTest={false}
        />
      </mesh>
      {/* Border */}
      <mesh position={[0, 0, -0.001]}>
        <planeGeometry args={[0.64, 0.36]} />
        <meshBasicMaterial
          color="#1DB954"
          transparent
          opacity={0.4}
          depthTest={false}
        />
      </mesh>

      {/* FPS headline */}
      <Text
        ref={fpsRef as never}
        position={[-0.28, 0.12, 0.002]}
        fontSize={0.05}
        color={BAND_COLOR.good}
        anchorX="left"
        anchorY="middle"
        font={FONT_URL}
      >
        FPS --
      </Text>

      {/* Detail body (monospaced-ish, left-aligned) */}
      <Text
        ref={bodyRef as never}
        position={[-0.28, -0.02, 0.002]}
        fontSize={0.032}
        color="#cccccc"
        anchorX="left"
        anchorY="top"
        lineHeight={1.4}
        font={FONT_URL}
      >
        {''}
      </Text>
    </group>
  );
}
