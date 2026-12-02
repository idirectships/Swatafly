/**
 * AudioManager — Web Audio procedural SFX engine for Swatafly.
 *
 * Design goals
 * ------------
 * 1. Asset-free: all sounds synthesised with oscillators + noise + envelopes.
 * 2. Autoplay-safe: AudioContext is created lazily and resumed only after a
 *    user gesture (gameStart) or XR sessionstart — never on page load.
 * 3. Voice-pool: a fixed pool of MAX_VOICES GainNodes caps simultaneous output.
 *    When the pool is full the oldest active voice is stolen.
 * 4. Drop-in replacement: `play(id, opts)` is the public surface. Swap bodies
 *    for real-file assets later without touching callers.
 * 5. Spatial audio: positional sounds (fly buzz, swat impact) route through a
 *    PannerNode so the player hears them in 3D. UI/global sounds are dry.
 * 6. Asset boundary: the beta ships procedural sound effects only; there is no
 *    background-music asset or inactive music API.
 *
 * Performance contract (Quest @ 72 FPS)
 * --------------------------------------
 * - No per-frame allocation. The pool nodes are pre-created at init time.
 * - `play()` re-uses pre-allocated pool nodes; only source nodes (cheap) are
 *   created per call. OscillatorNode + AudioBufferSourceNode are single-use by
 *   spec — they cannot be restarted, so new ones are required per sound, but
 *   they are the lightest allocatable object in the Web Audio graph.
 * - Gain/panner nodes in the pool are reused across voices.
 * - Buzz loops (fly ambient) are tracked separately — one per active fly up to
 *   MAX_BUZZ_LOOPS; oldest is evicted when the cap is hit.
 */

import type { Vector3Tuple } from 'three';

// ── Constants ─────────────────────────────────────────────────────────────────

const MAX_VOICES = 12;
const MAX_BUZZ_LOOPS = 6;
const MASTER_GAIN = 0.7;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface PlayOptions {
  /** World-space position for spatial (positional) playback. Omit for UI sounds. */
  position?: Vector3Tuple;
  /** Pitch multiplier (1.0 = default). Stacks with the SFX's own pitch. */
  pitchMult?: number;
  /** Volume scalar 0–1 (applied on top of the voice gain). */
  volume?: number;
}

export interface BuzzHandle {
  id: string;
  updatePosition(pos: Vector3Tuple): void;
  stop(): void;
}

// ── Internal voice pool ───────────────────────────────────────────────────────

interface PoolVoice {
  gainNode: GainNode;
  pannerNode: PannerNode;
  activeUntil: number; // performance.now() deadline for stealing
}

// ── AudioManager class ────────────────────────────────────────────────────────

class AudioManagerImpl {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private pool: PoolVoice[] = [];
  private buzzLoops = new Map<string, { nodes: AudioNode[]; panner: PannerNode }>();
  private heartbeatLoop: AudioNode[] | null = null;
  private heartbeatActive = false;
  private _ready = false;

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  /**
   * Resume / create the AudioContext. Must be called from a user gesture or
   * XR sessionstart handler. Safe to call multiple times.
   */
  resume(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(MASTER_GAIN, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);
      this._buildPool();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(console.error);
    }
    this._ready = true;
  }

  /** Stop all sound and tear down the context (e.g. on gameOver). */
  suspend(): void {
    this.stopAllBuzz();
    this.stopHeartbeat();
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(console.error);
    }
    this._ready = false;
  }

  get ready(): boolean {
    return this._ready && this.ctx !== null && this.ctx.state === 'running';
  }

  // ── Voice pool ──────────────────────────────────────────────────────────────

  private _buildPool(): void {
    if (!this.ctx || !this.masterGain) return;
    for (let i = 0; i < MAX_VOICES; i++) {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1;
      panner.maxDistance = 20;
      panner.rolloffFactor = 1;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      gain.connect(panner);
      panner.connect(this.masterGain);

      this.pool.push({ gainNode: gain, pannerNode: panner, activeUntil: 0 });
    }
  }

  /** Acquire a pool voice, evicting the oldest if all are busy. */
  private _acquireVoice(
    durationMs: number,
    position?: Vector3Tuple,
    volume = 1
  ): { gain: GainNode; panner: PannerNode } | null {
    if (!this.ctx) return null;
    const now = performance.now();
    let voice: PoolVoice | null = null;

    // Prefer an idle voice
    for (const v of this.pool) {
      if (v.activeUntil <= now) {
        voice = v;
        break;
      }
    }

    // Steal oldest if all busy
    if (!voice) {
      let oldest = this.pool[0];
      for (const v of this.pool) {
        if (v.activeUntil < oldest.activeUntil) oldest = v;
      }
      voice = oldest;
    }

    voice.activeUntil = now + durationMs + 50; // +50ms safety margin

    // Position
    if (position) {
      voice.pannerNode.positionX.setValueAtTime(position[0], this.ctx.currentTime);
      voice.pannerNode.positionY.setValueAtTime(position[1], this.ctx.currentTime);
      voice.pannerNode.positionZ.setValueAtTime(position[2], this.ctx.currentTime);
    } else {
      // Centred (UI sound)
      voice.pannerNode.positionX.setValueAtTime(0, this.ctx.currentTime);
      voice.pannerNode.positionY.setValueAtTime(0, this.ctx.currentTime);
      voice.pannerNode.positionZ.setValueAtTime(0, this.ctx.currentTime);
    }

    voice.gainNode.gain.cancelScheduledValues(this.ctx.currentTime);
    voice.gainNode.gain.setValueAtTime(volume, this.ctx.currentTime);

    return { gain: voice.gainNode, panner: voice.pannerNode };
  }

  // ── Public play API ─────────────────────────────────────────────────────────

  /**
   * Central play entry-point. SFX implementations call context helpers directly;
   * callers outside src/audio/ should use the named helpers in useAudio.ts which
   * map game events → calls here.
   *
   * Returns early and silently if context is not ready (preserves gameplay).
   */
  play(id: SfxId, opts: PlayOptions = {}): void {
    if (!this.ready || !this.ctx) return;
    sfxTable[id]?.(this.ctx, this._acquireVoice.bind(this), opts);
  }

  // ── Fly buzz loops ──────────────────────────────────────────────────────────

  /** Start a looping positional buzz for a fly. Returns a handle to update/stop. */
  startBuzz(flyId: string, position: Vector3Tuple): BuzzHandle {
    if (!this.ready || !this.ctx || !this.masterGain) {
      return {
        id: flyId,
        updatePosition: () => {},
        stop: () => {},
      };
    }

    // Evict oldest buzz loop if at cap
    if (this.buzzLoops.size >= MAX_BUZZ_LOOPS) {
      const oldestKey = this.buzzLoops.keys().next().value as string;
      this._killBuzzLoop(oldestKey);
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 0.5;
    panner.maxDistance = 8;
    panner.rolloffFactor = 1.5;
    panner.positionX.setValueAtTime(position[0], now);
    panner.positionY.setValueAtTime(position[1], now);
    panner.positionZ.setValueAtTime(position[2], now);

    const masterGain = this.masterGain;
    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.08, now); // subtle

    // Buzz: two detuned oscillators + noise texture
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(220, now);

    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.setValueAtTime(227, now); // slight detune for beating

    // Amplitude tremolo (wing beat ~200 Hz)
    const tremLFO = ctx.createOscillator();
    tremLFO.frequency.setValueAtTime(200, now);
    const tremGain = ctx.createGain();
    tremGain.gain.setValueAtTime(0.3, now);
    tremLFO.connect(tremGain);
    tremGain.connect(gainNode.gain);

    // Low-pass filter
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(800, now);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(panner);
    panner.connect(masterGain);

    osc1.start(now);
    osc2.start(now);
    tremLFO.start(now);

    this.buzzLoops.set(flyId, {
      nodes: [osc1, osc2, tremLFO, tremGain, filter, gainNode],
      panner,
    });

    return {
      id: flyId,
      updatePosition: (pos: Vector3Tuple) => {
        const loop = this.buzzLoops.get(flyId);
        if (!loop || !this.ctx) return;
        const t = this.ctx.currentTime;
        loop.panner.positionX.setValueAtTime(pos[0], t);
        loop.panner.positionY.setValueAtTime(pos[1], t);
        loop.panner.positionZ.setValueAtTime(pos[2], t);
      },
      stop: () => this._killBuzzLoop(flyId),
    };
  }

  private _killBuzzLoop(flyId: string): void {
    const loop = this.buzzLoops.get(flyId);
    if (!loop || !this.ctx) return;
    const t = this.ctx.currentTime;
    for (const node of loop.nodes) {
      if (node instanceof OscillatorNode || node instanceof AudioBufferSourceNode) {
        try {
          (node as OscillatorNode).stop(t + 0.05);
        } catch {
          // Already stopped
        }
      }
    }
    this.buzzLoops.delete(flyId);
  }

  stopAllBuzz(): void {
    for (const key of [...this.buzzLoops.keys()]) {
      this._killBuzzLoop(key);
    }
  }

  // ── Heartbeat / low-health alarm ────────────────────────────────────────────

  startHeartbeat(): void {
    if (this.heartbeatActive || !this.ready || !this.ctx || !this.masterGain) return;
    this.heartbeatActive = true;
    this._scheduleHeartbeat();
  }

  stopHeartbeat(): void {
    this.heartbeatActive = false;
    // Cancel the pending reschedule timer so the next beat is never queued
    // after stop() is called (prevents a ghost heartbeat on long sessions).
    const t = (this as unknown as { _hbTimer?: ReturnType<typeof setTimeout> })._hbTimer;
    if (t !== undefined) {
      clearTimeout(t);
      (this as unknown as { _hbTimer?: ReturnType<typeof setTimeout> })._hbTimer = undefined;
    }
    if (this.heartbeatLoop) {
      for (const n of this.heartbeatLoop) {
        if (n instanceof OscillatorNode) {
          try { n.stop(); } catch { /* already stopped */ }
        }
      }
      this.heartbeatLoop = null;
    }
  }

  private _scheduleHeartbeat(): void {
    if (!this.heartbeatActive || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    const now = ctx.currentTime;

    const beat = (offset: number) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(55, now + offset);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, now + offset);
      g.gain.linearRampToValueAtTime(0.35, now + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.18);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.2);
    };

    beat(0);
    beat(0.2);

    // Reschedule after 1 second
    const timer = setTimeout(() => {
      if (this.heartbeatActive) this._scheduleHeartbeat();
    }, 1000);

    // Store reference so stopHeartbeat can cancel
    this.heartbeatLoop = [];
    // Timer cancel requires clearTimeout — store in a way stop() can reach
    (this as unknown as { _hbTimer: ReturnType<typeof setTimeout> })._hbTimer = timer;
  }

  override_stopHeartbeatTimer(): void {
    const t = (this as unknown as { _hbTimer?: ReturnType<typeof setTimeout> })._hbTimer;
    if (t !== undefined) clearTimeout(t);
  }

  // ── Listener position (for spatial audio) ───────────────────────────────────

  /**
   * Update the Web Audio listener position to match the camera/head position.
   * Call from the XR frame loop or camera update. No-op when context not ready.
   */
  setListenerPosition(x: number, y: number, z: number): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(x, t);
      l.positionY.setValueAtTime(y, t);
      l.positionZ.setValueAtTime(z, t);
    } else {
      // Safari fallback
      l.setPosition(x, y, z);
    }
  }

  setListenerOrientation(
    fx: number, fy: number, fz: number,
    ux: number, uy: number, uz: number
  ): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.forwardX) {
      const t = this.ctx.currentTime;
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(fy, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(ux, t);
      l.upY.setValueAtTime(uy, t);
      l.upZ.setValueAtTime(uz, t);
    } else {
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }
}

// ── Singleton export ──────────────────────────────────────────────────────────

export const AudioManager = new AudioManagerImpl();

// ── SFX table (ids + implementations) ────────────────────────────────────────

/** All valid SFX identifiers. */
export type SfxId =
  | 'swat_normal'
  | 'swat_speedy'
  | 'swat_wasp'
  | 'swat_tank'
  | 'swat_giant'
  | 'swat_boss'
  | 'swing_slipper'
  | 'swing_newspaper'
  | 'swing_fly_swatter'
  | 'swing_baguette'
  | 'swing_electric_racket'
  | 'swing_frying_pan'
  | 'swing_magnifying_glass'
  | 'swing_laser'
  | 'swing_freeze_ray'
  | 'swing_golden_swatter'
  | 'combo_tier0'
  | 'combo_tier1'
  | 'combo_tier2'
  | 'combo_tier3'
  | 'combo_break_damage'
  | 'combo_break_penalty'
  | 'fly_penalty'
  | 'boss_kill'
  | 'boss_spawn'
  | 'weapon_unlock'
  | 'weapon_unlock_golden'
  | 'weapon_switch'
  | 'health_loss'
  | 'wave_start'
  | 'pot_break'
  | 'game_over'
  | 'game_start';

type AcquireFn = (
  durationMs: number,
  position?: Vector3Tuple,
  volume?: number
) => { gain: GainNode; panner: PannerNode } | null;

type SfxFn = (ctx: AudioContext, acquire: AcquireFn, opts: PlayOptions) => void;

// ── Helper synthesis primitives ───────────────────────────────────────────────

/** Create a white-noise AudioBuffer (one second at sample-rate). */
function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = ctx.sampleRate;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * Thwack synthesiser: filtered noise burst + pitch-shifted oscillator transient.
 * pitch, durationMs, and noiseFreq are varied per fly type.
 */
function thwack(
  ctx: AudioContext,
  acquire: AcquireFn,
  opts: PlayOptions,
  params: {
    durationMs?: number;
    pitch?: number;
    noiseFreq?: number;
    oscFreq?: number;
    extraTail?: (ctx: AudioContext, dest: AudioNode, t: number) => void;
  } = {}
): void {
  const {
    durationMs = 70,
    pitch = 1.0,
    noiseFreq = 1200,
    oscFreq = 180,
    extraTail,
  } = params;
  const v = acquire(durationMs, opts.position, opts.volume ?? 1);
  if (!v) return;
  const t = ctx.currentTime;
  const dur = durationMs / 1000;
  const p = pitch * (opts.pitchMult ?? 1);

  // Noise burst (the "wet" impact body)
  const noiseBuf = ctx.createBufferSource();
  noiseBuf.buffer = makeNoiseBuffer(ctx);
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.setValueAtTime(noiseFreq * p, t);
  noiseFilter.Q.setValueAtTime(1.5, t);
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.9, t);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, t + dur);

  noiseBuf.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(v.gain);
  noiseBuf.start(t);
  noiseBuf.stop(t + dur + 0.01);

  // Pitch transient (the "thwack" click)
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(oscFreq * p, t);
  osc.frequency.exponentialRampToValueAtTime(20, t + dur * 0.6);
  const oscGain = ctx.createGain();
  oscGain.gain.setValueAtTime(0.6, t);
  oscGain.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.5);
  osc.connect(oscGain);
  oscGain.connect(v.gain);
  osc.start(t);
  osc.stop(t + dur);

  if (extraTail) extraTail(ctx, v.gain, t);
}

/**
 * Single sinusoidal tone with envelope. Used for UI pips, dings, combos.
 */
function tone(
  ctx: AudioContext,
  dest: AudioNode,
  freq: number,
  durationMs: number,
  peakGain = 0.5,
  shape: 'sine' | 'triangle' | 'square' = 'sine',
  offset = 0
): OscillatorNode {
  const now = ctx.currentTime + offset;
  const dur = durationMs / 1000;
  const osc = ctx.createOscillator();
  osc.type = shape;
  osc.frequency.setValueAtTime(freq, now);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(peakGain, now + 0.005);
  g.gain.setValueAtTime(peakGain, now + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.001, now + dur);
  osc.connect(g);
  g.connect(dest);
  osc.start(now);
  osc.stop(now + dur + 0.01);
  return osc;
}

// ── SFX implementations ────────────────────────────────────────────────────────

const sfxTable: Record<SfxId, SfxFn> = {

  // ── Swat impacts ─────────────────────────────────────────────────────────────

  swat_normal: (ctx, acquire, opts) =>
    thwack(ctx, acquire, opts, { durationMs: 70, pitch: 1.0, noiseFreq: 1200, oscFreq: 180 }),

  swat_speedy: (ctx, acquire, opts) =>
    thwack(ctx, acquire, opts, { durationMs: 55, pitch: 1.3, noiseFreq: 1800, oscFreq: 260 }),

  swat_wasp: (ctx, acquire, opts) =>
    thwack(ctx, acquire, opts, {
      durationMs: 90,
      pitch: 1.1,
      noiseFreq: 1400,
      oscFreq: 200,
      extraTail: (ctx, dest, t) => {
        // Metallic zap tail
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(800, t + 0.04);
        osc.frequency.exponentialRampToValueAtTime(200, t + 0.09);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.25, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
        osc.connect(g);
        g.connect(dest);
        osc.start(t + 0.04);
        osc.stop(t + 0.11);
      },
    }),

  swat_tank: (ctx, acquire, opts) =>
    thwack(ctx, acquire, opts, { durationMs: 90, pitch: 0.8, noiseFreq: 700, oscFreq: 120 }),

  swat_giant: (ctx, acquire, opts) =>
    thwack(ctx, acquire, opts, {
      durationMs: 120,
      pitch: 0.6,
      noiseFreq: 500,
      oscFreq: 80,
      extraTail: (ctx, dest, t) => {
        // Low-end thump sub
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(60, t);
        osc.frequency.exponentialRampToValueAtTime(30, t + 0.15);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.16);
      },
    }),

  swat_boss: (ctx, acquire, opts) => {
    // Deep splat + rising win sweep + sub thump
    const v = acquire(400, opts.position, opts.volume ?? 1);
    if (!v) return;
    const t = ctx.currentTime;

    // Splat
    thwack(ctx, acquire, opts, { durationMs: 150, pitch: 0.5, noiseFreq: 400, oscFreq: 60 });

    // Rising sweep
    const sweep = ctx.createOscillator();
    sweep.type = 'sawtooth';
    sweep.frequency.setValueAtTime(120, t + 0.05);
    sweep.frequency.exponentialRampToValueAtTime(1200, t + 0.45);
    const sweepFilter = ctx.createBiquadFilter();
    sweepFilter.type = 'lowpass';
    sweepFilter.frequency.setValueAtTime(400, t + 0.05);
    sweepFilter.frequency.exponentialRampToValueAtTime(4000, t + 0.45);
    const sweepGain = ctx.createGain();
    sweepGain.gain.setValueAtTime(0.4, t + 0.05);
    sweepGain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    sweep.connect(sweepFilter);
    sweepFilter.connect(sweepGain);
    sweepGain.connect(v.gain);
    sweep.start(t + 0.05);
    sweep.stop(t + 0.51);

    // Sub thump
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(40, t);
    sub.frequency.exponentialRampToValueAtTime(20, t + 0.2);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.7, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    sub.connect(subGain);
    subGain.connect(v.gain);
    sub.start(t);
    sub.stop(t + 0.21);
  },

  // ── Weapon swings (very short, low volume) ───────────────────────────────────

  swing_slipper: (ctx, acquire, opts) => {
    const v = acquire(40, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    // Soft "fwp" — low noise whoosh
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(600, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    nb.connect(filt);
    filt.connect(g);
    g.connect(v.gain);
    nb.start(t);
    nb.stop(t + 0.041);
  },

  swing_newspaper: (ctx, acquire, opts) => {
    const v = acquire(35, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(900, t);
    filt.Q.setValueAtTime(2, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    nb.connect(filt);
    filt.connect(g);
    g.connect(v.gain);
    nb.start(t);
    nb.stop(t + 0.036);
  },

  swing_fly_swatter: (ctx, acquire, opts) => {
    // Mesh "thp"
    const v = acquire(35, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.setValueAtTime(2000, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    nb.connect(filt);
    filt.connect(g);
    g.connect(v.gain);
    nb.start(t);
    nb.stop(t + 0.036);
  },

  swing_baguette: (ctx, acquire, opts) => {
    // Dull "tok"
    const v = acquire(35, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(200, t);
    osc.frequency.exponentialRampToValueAtTime(80, t + 0.03);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.031);
  },

  swing_electric_racket: (ctx, acquire, opts) => {
    // "zzt" electric
    const v = acquire(40, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1200, t);
    osc.frequency.exponentialRampToValueAtTime(300, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.041);
  },

  swing_frying_pan: (ctx, acquire, opts) => {
    // Metallic "ting"
    const v = acquire(40, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1800, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.45, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.041);
  },

  swing_magnifying_glass: (ctx, acquire, opts) => {
    // Soft tick
    const v = acquire(30, opts.position, (opts.volume ?? 0.3));
    if (!v) return;
    const t = ctx.currentTime;
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(3000, t);
    filt.Q.setValueAtTime(3, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    nb.connect(filt);
    filt.connect(g);
    g.connect(v.gain);
    nb.start(t);
    nb.stop(t + 0.031);
  },

  swing_laser: (ctx, acquire, opts) => {
    // Quick laser pew
    const v = acquire(40, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1600, t);
    osc.frequency.exponentialRampToValueAtTime(200, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.041);
  },

  swing_freeze_ray: (ctx, acquire, opts) => {
    // Icy shimmer
    const v = acquire(40, opts.position, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.setValueAtTime(4000, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    nb.connect(filt);
    filt.connect(g);
    g.connect(v.gain);
    nb.start(t);
    nb.stop(t + 0.041);
  },

  swing_golden_swatter: (ctx, acquire, opts) => {
    // Golden ring
    const v = acquire(40, opts.position, (opts.volume ?? 0.4));
    if (!v) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2200, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.041);
  },

  // ── Combo pips ───────────────────────────────────────────────────────────────

  combo_tier0: (_ctx, _acquire, _opts) => {
    // Silent at tier 0 — don't stack noise
  },

  combo_tier1: (ctx, acquire, opts) => {
    const v = acquire(60, undefined, (opts.volume ?? 0.25));
    if (!v) return;
    tone(ctx, v.gain, 880, 50, 0.5);
  },

  combo_tier2: (ctx, acquire, opts) => {
    const v = acquire(60, undefined, (opts.volume ?? 0.3));
    if (!v) return;
    tone(ctx, v.gain, 1100, 55, 0.55, 'triangle');
  },

  combo_tier3: (ctx, acquire, opts) => {
    const v = acquire(60, undefined, (opts.volume ?? 0.35));
    if (!v) return;
    tone(ctx, v.gain, 1400, 55, 0.6, 'sine');
    // Sparkle: quick high overtone
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(2800, ctx.currentTime);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.2, ctx.currentTime);
    g2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
    osc2.connect(g2);
    g2.connect(v.gain);
    osc2.start(ctx.currentTime);
    osc2.stop(ctx.currentTime + 0.041);
  },

  // ── Combo break ──────────────────────────────────────────────────────────────

  combo_break_damage: (ctx, acquire, opts) => {
    const v = acquire(200, undefined, (opts.volume ?? 0.5));
    if (!v) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(400, t);
    osc.frequency.linearRampToValueAtTime(120, t + 0.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.21);
  },

  combo_break_penalty: (ctx, acquire, opts) => {
    const v = acquire(150, undefined, (opts.volume ?? 0.3));
    if (!v) return;
    const t = ctx.currentTime;
    // Fizzle
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(500, t);
    filt.Q.setValueAtTime(1, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    nb.connect(filt);
    filt.connect(g);
    g.connect(v.gain);
    nb.start(t);
    nb.stop(t + 0.151);
  },

  // ── Fly penalty (butterfly hit) ──────────────────────────────────────────────

  fly_penalty: (ctx, acquire, opts) => {
    const v = acquire(180, undefined, (opts.volume ?? 0.55));
    if (!v) return;
    const t = ctx.currentTime;
    // Descending detuned buzzer
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(440 * 0.9, t);
    osc.frequency.linearRampToValueAtTime(440 * 0.6, t + 0.18);
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.setValueAtTime(448 * 0.9, t); // detune
    osc2.frequency.linearRampToValueAtTime(448 * 0.6, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    osc2.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc2.start(t);
    osc.stop(t + 0.19);
    osc2.stop(t + 0.19);
  },

  // ── Boss kill ────────────────────────────────────────────────────────────────

  boss_kill: (ctx, acquire, opts) => {
    sfxTable.swat_boss(ctx, acquire, opts);
  },

  // ── Boss spawn ───────────────────────────────────────────────────────────────

  boss_spawn: (ctx, acquire, opts) => {
    const v = acquire(800, undefined, (opts.volume ?? 0.6));
    if (!v) return;
    const t = ctx.currentTime;
    // Ominous low brass drone
    const freqs = [55, 82.5, 110];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.1);
      g.gain.setValueAtTime(0.18, t + 0.6);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(300, t);
      osc.connect(filt);
      filt.connect(g);
      g.connect(v.gain);
      osc.start(t);
      osc.stop(t + 0.81);
    }
  },

  // ── Weapon unlock ────────────────────────────────────────────────────────────

  weapon_unlock: (ctx, acquire, opts) => {
    const v = acquire(500, undefined, (opts.volume ?? 0.6));
    if (!v) return;
    const t = ctx.currentTime;
    // Ascending arpeggio: C E G C'
    const notes = [523, 659, 784, 1047];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + i * 0.1);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + i * 0.1);
      g.gain.linearRampToValueAtTime(0.45, t + i * 0.1 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.1 + 0.12);
      osc.connect(g);
      g.connect(v.gain);
      osc.start(t + i * 0.1);
      osc.stop(t + i * 0.1 + 0.13);
    });
  },

  weapon_unlock_golden: (ctx, acquire, opts) => {
    const v = acquire(700, undefined, (opts.volume ?? 0.7));
    if (!v) return;
    const t = ctx.currentTime;
    // Grander fanfare: C E G C' E' G' C''
    const notes = [523, 659, 784, 1047, 1319, 1568, 2093];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + i * 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + i * 0.08);
      g.gain.linearRampToValueAtTime(0.4, t + i * 0.08 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.15);
      osc.connect(g);
      g.connect(v.gain);
      osc.start(t + i * 0.08);
      osc.stop(t + i * 0.08 + 0.16);
    });
  },

  // ── Weapon switch ────────────────────────────────────────────────────────────

  weapon_switch: (ctx, acquire, opts) => {
    const v = acquire(80, undefined, (opts.volume ?? 0.35));
    if (!v) return;
    const t = ctx.currentTime;
    const baseFreq = 600 * (opts.pitchMult ?? 1);
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.linearRampToValueAtTime(baseFreq * 1.2, t + 0.04);
    osc.frequency.linearRampToValueAtTime(baseFreq * 0.9, t + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.081);
  },

  // ── Health loss ──────────────────────────────────────────────────────────────

  health_loss: (ctx, acquire, opts) => {
    const v = acquire(180, undefined, (opts.volume ?? 0.55));
    if (!v) return;
    const t = ctx.currentTime;
    const p = opts.pitchMult ?? 1; // lower as health drops
    // Pained thud
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120 * p, t);
    osc.frequency.exponentialRampToValueAtTime(40 * p, t + 0.18);
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const nf = ctx.createBiquadFilter();
    nf.type = 'lowpass';
    nf.frequency.setValueAtTime(400, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    nb.connect(nf);
    nf.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.19);
    nb.start(t);
    nb.stop(t + 0.19);
  },

  // ── Wave start ───────────────────────────────────────────────────────────────

  wave_start: (ctx, acquire, opts) => {
    const intensity = opts.pitchMult ?? 1; // wave number normalised
    const v = acquire(600, undefined, (opts.volume ?? 0.4));
    if (!v) return;
    const t = ctx.currentTime;
    // Rising swell
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(200 * intensity, t);
    osc.frequency.linearRampToValueAtTime(600 * intensity, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.4, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    osc.connect(g);
    g.connect(v.gain);
    osc.start(t);
    osc.stop(t + 0.61);
  },

  // ── Pot break ────────────────────────────────────────────────────────────────

  pot_break: (ctx, acquire, opts) => {
    const v = acquire(200, opts.position, (opts.volume ?? 0.6));
    if (!v) return;
    const t = ctx.currentTime;
    // Bright noise burst (porcelain shatter)
    const nb = ctx.createBufferSource();
    nb.buffer = makeNoiseBuffer(ctx);
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.setValueAtTime(3000, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.8, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    nb.connect(filt);
    filt.connect(g);
    g.connect(v.gain);
    nb.start(t);
    nb.stop(t + 0.21);
    // Ringing partial
    const ring = ctx.createOscillator();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(2200, t);
    ring.frequency.exponentialRampToValueAtTime(800, t + 0.15);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.3, t);
    rg.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    ring.connect(rg);
    rg.connect(v.gain);
    ring.start(t);
    ring.stop(t + 0.16);
  },

  // ── Game over ────────────────────────────────────────────────────────────────

  game_over: (ctx, acquire, opts) => {
    const v = acquire(1200, undefined, (opts.volume ?? 0.65));
    if (!v) return;
    const t = ctx.currentTime;
    // Descending defeat cadence: I – VI – IV – V (minor)
    const freqSteps = [294, 220, 196, 175]; // D D3 → A3 → G3 → F3
    freqSteps.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + i * 0.25);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + i * 0.25);
      g.gain.linearRampToValueAtTime(0.4, t + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.25 + 0.28);
      osc.connect(g);
      g.connect(v.gain);
      osc.start(t + i * 0.25);
      osc.stop(t + i * 0.25 + 0.3);
    });
  },

  // ── Game start ───────────────────────────────────────────────────────────────

  game_start: (ctx, acquire, opts) => {
    const v = acquire(400, undefined, (opts.volume ?? 0.5));
    if (!v) return;
    const t = ctx.currentTime;
    // Short "ready/go" ascending cue
    const notes = [440, 554, 659, 880];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + i * 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + i * 0.08);
      g.gain.linearRampToValueAtTime(0.35, t + i * 0.08 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.09);
      osc.connect(g);
      g.connect(v.gain);
      osc.start(t + i * 0.08);
      osc.stop(t + i * 0.08 + 0.1);
    });
  },
};
