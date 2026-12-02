/**
 * Pure unit tests for the M4 perf-overlay data/formatting layer.
 *
 * These run in the node test runner (no DOM, no Three) — perfStats.ts is
 * deliberately free of React/Three imports so this hot-path logic is testable.
 */
import { describe, expect, it } from 'vitest';
import {
  emptySample,
  updateSample,
  resetMaxFrame,
  compact,
  formatLines,
  fpsBand,
  BAND_COLOR,
  perfFlagFromSearch,
  type RendererInfoLike,
} from './perfStats';

const info = (over: Partial<{
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
}> = {}): RendererInfoLike => ({
  render: { calls: over.calls ?? 0, triangles: over.triangles ?? 0 },
  memory: { geometries: over.geometries ?? 0, textures: over.textures ?? 0 },
  programs: { length: over.programs ?? 0 },
});

describe('updateSample (EMA + counters)', () => {
  it('seeds fps/frameMs from the first real frame', () => {
    const s = emptySample();
    updateSample(s, 1 / 72, info());
    // 1/72 s ~= 13.9 ms ~= 72 fps
    expect(s.frameMs).toBeCloseTo(1000 / 72, 1);
    expect(s.fps).toBeCloseTo(72, 0);
  });

  it('converges toward a steady frame rate over many frames', () => {
    const s = emptySample();
    for (let i = 0; i < 200; i++) updateSample(s, 1 / 90, info());
    expect(s.fps).toBeCloseTo(90, 0);
    expect(s.frameMs).toBeCloseTo(1000 / 90, 1);
  });

  it('clamps an absurd / zero delta to the 72 fps fallback', () => {
    const s = emptySample();
    updateSample(s, 0, info()); // zero delta -> fallback 1/72
    expect(s.fps).toBeCloseTo(72, 0);
    const s2 = emptySample();
    updateSample(s2, 5, info()); // 5s spike (tab switch) -> fallback
    expect(s2.fps).toBeCloseTo(72, 0);
  });

  it('tracks the worst (max) frame time and resets it', () => {
    const s = emptySample();
    updateSample(s, 1 / 72, info());
    updateSample(s, 0.05, info()); // 50ms spike (but <1s, so counts)
    expect(s.maxFrameMs).toBeCloseTo(50, 0);
    resetMaxFrame(s);
    expect(s.maxFrameMs).toBe(0);
  });

  it('copies renderer info counters into the sample', () => {
    const s = emptySample();
    updateSample(
      s,
      1 / 72,
      info({ calls: 42, triangles: 12345, geometries: 7, textures: 3, programs: 5 })
    );
    expect(s.drawCalls).toBe(42);
    expect(s.triangles).toBe(12345);
    expect(s.geometries).toBe(7);
    expect(s.textures).toBe(3);
    expect(s.programs).toBe(5);
  });

  it('tolerates a null info (pre-render frame) without throwing', () => {
    const s = emptySample();
    expect(() => updateSample(s, 1 / 72, null)).not.toThrow();
    expect(s.drawCalls).toBe(0);
  });

  it('handles missing programs array (programs => 0)', () => {
    const s = emptySample();
    const i: RendererInfoLike = {
      render: { calls: 1, triangles: 1 },
      memory: { geometries: 1, textures: 1 },
      programs: null,
    };
    updateSample(s, 1 / 72, i);
    expect(s.programs).toBe(0);
  });

  it('mutates in place (allocation-free) and returns the same object', () => {
    const s = emptySample();
    const out = updateSample(s, 1 / 72, info());
    expect(out).toBe(s);
  });
});

describe('compact', () => {
  it('formats sub-thousand as a plain integer', () => {
    expect(compact(0)).toBe('0');
    expect(compact(42)).toBe('42');
    expect(compact(999)).toBe('999');
  });
  it('formats thousands with k', () => {
    expect(compact(1000)).toBe('1.0k');
    expect(compact(12345)).toBe('12.3k');
  });
  it('formats millions with M', () => {
    expect(compact(1_200_000)).toBe('1.2M');
  });
});

describe('formatLines', () => {
  it('produces the expected labelled lines', () => {
    const s = emptySample();
    s.fps = 72;
    s.frameMs = 13.9;
    s.maxFrameMs = 20.1;
    s.drawCalls = 120;
    s.triangles = 250000;
    s.geometries = 30;
    s.textures = 12;
    s.programs = 8;
    const lines = formatLines(s);
    expect(lines[0]).toBe('FPS   72');
    expect(lines[1]).toBe('FRAME 13.9 ms  (max 20.1)');
    expect(lines[2]).toBe('DRAW  120 calls');
    expect(lines[3]).toBe('TRIS  250.0k');
    expect(lines[4]).toBe('GEO   30   TEX 12');
    expect(lines[5]).toBe('PROG  8 shaders');
  });
});

describe('fpsBand + colors', () => {
  it('bands FPS into good/warn/bad', () => {
    expect(fpsBand(72)).toBe('good');
    expect(fpsBand(70)).toBe('good');
    expect(fpsBand(69)).toBe('warn');
    expect(fpsBand(55)).toBe('warn');
    expect(fpsBand(54)).toBe('bad');
    expect(fpsBand(0)).toBe('bad');
  });
  it('maps each band to a distinct color', () => {
    const colors = new Set([BAND_COLOR.good, BAND_COLOR.warn, BAND_COLOR.bad]);
    expect(colors.size).toBe(3);
  });
});

describe('perfFlagFromSearch', () => {
  it('returns undefined when ?perf is absent (fall back to setting)', () => {
    expect(perfFlagFromSearch('')).toBeUndefined();
    expect(perfFlagFromSearch('?foo=1')).toBeUndefined();
  });
  it('treats a bare or truthy ?perf as ON', () => {
    expect(perfFlagFromSearch('?perf')).toBe(true);
    expect(perfFlagFromSearch('?perf=1')).toBe(true);
    expect(perfFlagFromSearch('?perf=true')).toBe(true);
    expect(perfFlagFromSearch('?perf=on')).toBe(true);
  });
  it('treats explicit falsy ?perf values as OFF', () => {
    expect(perfFlagFromSearch('?perf=0')).toBe(false);
    expect(perfFlagFromSearch('?perf=false')).toBe(false);
    expect(perfFlagFromSearch('?perf=off')).toBe(false);
    expect(perfFlagFromSearch('?perf=no')).toBe(false);
  });
});
