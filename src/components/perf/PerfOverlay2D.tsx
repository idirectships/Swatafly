/**
 * PerfOverlay2D — the browser-side (2D DOM) perf readout (M4).
 *
 * A small fixed-corner panel showing the shared PerfSample. Mount OUTSIDE the
 * Canvas in Game.tsx (sibling of HUD / ComfortVignette). It does NOT re-render
 * per frame: it registers a redraw sink with the sampler and updates its text
 * imperatively on the throttled (~6 Hz) display tick.
 *
 * This is the readout the Director reads in the 2D browser during the hardware
 * test (and a desktop sanity check). The in-VR equivalent is PerfOverlay3D.
 */

import { useEffect, useRef } from 'react';
import { registerPerfSink } from './usePerfSampler';
import {
  sharedSample,
  formatLines,
  fpsBand,
  BAND_COLOR,
} from './perfStats';

export function PerfOverlay2D(): React.ReactElement {
  const bodyRef = useRef<HTMLPreElement>(null);
  const fpsRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const redraw = () => {
      const body = bodyRef.current;
      const fps = fpsRef.current;
      if (!body || !fps) return;
      const lines = formatLines(sharedSample);
      // Line 0 is the FPS line — show it big + colour-banded.
      fps.textContent = lines[0];
      fps.style.color = BAND_COLOR[fpsBand(sharedSample.fps)];
      // Remaining lines fill the mono body.
      body.textContent = lines.slice(1).join('\n');
    };
    // Paint once immediately, then on every throttled sampler tick.
    redraw();
    return registerPerfSink(redraw);
  }, []);

  return (
    <div
      style={{
        position: 'absolute',
        top: '12px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 40,
        pointerEvents: 'none',
        userSelect: 'none',
        background: 'rgba(0,0,0,0.72)',
        border: '1px solid rgba(29,185,84,0.5)',
        borderRadius: '8px',
        padding: '8px 12px',
        fontFamily:
          'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '12px',
        lineHeight: 1.45,
        color: '#cccccc',
        textAlign: 'left',
        minWidth: '180px',
        boxShadow: '0 2px 12px rgba(0,0,0,0.4)',
      }}
    >
      <span
        ref={fpsRef}
        style={{
          display: 'block',
          fontSize: '18px',
          fontWeight: 800,
          letterSpacing: '0.04em',
          color: BAND_COLOR.good,
        }}
      >
        FPS --
      </span>
      <pre
        ref={bodyRef}
        style={{ margin: '4px 0 0', font: 'inherit', whiteSpace: 'pre' }}
      >
        {''}
      </pre>
    </div>
  );
}
