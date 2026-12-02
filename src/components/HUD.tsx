/**
 * HUD — 2D heads-up display rendered as a DOM overlay on top of the Canvas.
 *
 * M3 accessibility additions:
 *  - colorblindMode: enemy/feedback colors swapped to a colorblind-safe palette.
 *    Health bar: green→blue, yellow→orange; combo: green→blue.
 *    Enemy labels gain shape prefixes so fly types are distinguishable without hue.
 *  - reduceFlashing: combo pulse animation disabled (animate-pulse stripped) so
 *    the combo counter does not strobe.
 *  - Audio-cue captions: a small caption strip shows on key events (combo break,
 *    weapon unlock, boss spawn) for players with audio turned down or off.
 *    Implemented as a lightweight event-subscription with auto-dismiss — no
 *    per-frame React state.
 */

import { useEffect, useRef, useCallback } from 'react';
import { useGameStore } from '../hooks/useGameStore';
import { useSettingsStore } from '../hooks/useSettingsStore';
import { subscribeGameEvent } from '../hooks/gameEvents';

// ── Colorblind-safe palette ───────────────────────────────────────────────────
// Standard palette: green=hit/ok, yellow=caution, red=danger
// CB-safe swap:    blue=hit/ok,  orange=caution,   red=danger (unchanged)
const CB = {
  hitOk:    '#0099C7', // blue replaces green
  caution:  '#FF9900', // orange replaces yellow
  danger:   '#ef4444', // red — unchanged (safe across most types)
  combo:    '#0099C7', // blue replaces green for combo
};

const STD = {
  hitOk:    '#1DB954', // Swatafly green
  caution:  '#facc15', // yellow
  danger:   '#ef4444',
  combo:    '#1DB954',
};

// ── Audio-cue captions ───────────────────────────────────────────────────────
// Events we surface as text captions for low-audio / accessibility.
type CaptionEvent = 'comboBreak' | 'weaponUnlock' | 'bossSpawn' | 'bossKill';

const CAPTION_MESSAGES: Record<CaptionEvent, (detail?: unknown) => string> = {
  comboBreak: () => 'Combo broken!',
  weaponUnlock: (detail) => {
    const w = (detail as { weapon?: string })?.weapon ?? 'weapon';
    return `Unlocked: ${w.replace('_', ' ')}`;
  },
  bossSpawn: () => 'BOSS FLY incoming!',
  bossKill: () => 'BOSS defeated!',
};

// ── Component ─────────────────────────────────────────────────────────────────

export function HUD() {
  const {
    isStarted,
    isGameOver,
    score,
    health,
    weapon,
    unlockedWeapons,
    environment,
    combo,
    setEnvironment,
  } = useGameStore();

  const { colorblindMode, reduceFlashing, tutorialPending, completeTutorial } = useSettingsStore();

  const startAccessibleGame = useCallback(() => {
    if (tutorialPending) completeTutorial();
    useGameStore.getState().startGame();
  }, [completeTutorial, tutorialPending]);

  // Live captions (imperative DOM — no React state per frame)
  const captionRef = useRef<HTMLDivElement>(null);
  const captionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showCaption = useCallback((text: string) => {
    const el = captionRef.current;
    if (!el) return;
    if (captionTimer.current) clearTimeout(captionTimer.current);
    el.textContent = text;
    el.style.opacity = '1';
    captionTimer.current = setTimeout(() => {
      el.style.opacity = '0';
    }, 2200);
  }, []);

  useEffect(() => {
    const unsubs: (() => void)[] = [];

    unsubs.push(subscribeGameEvent('comboBreak', () => showCaption(CAPTION_MESSAGES.comboBreak())));
    unsubs.push(subscribeGameEvent('bossSpawn', () => showCaption(CAPTION_MESSAGES.bossSpawn())));
    unsubs.push(subscribeGameEvent('bossKill', () => showCaption(CAPTION_MESSAGES.bossKill())));

    // weaponUnlock carries weapon name — cast via event payload
    unsubs.push(subscribeGameEvent('weaponUnlock', (ev) => {
      const detail = ev as { weapon?: string };
      showCaption(CAPTION_MESSAGES.weaponUnlock(detail));
    }));

    return () => unsubs.forEach(u => u());
  }, [showCaption]);

  // Cleanup caption timer on unmount
  useEffect(() => {
    return () => { if (captionTimer.current) clearTimeout(captionTimer.current); };
  }, []);

  const pal = colorblindMode ? CB : STD;

  // Health bar color (colorblind-safe)
  const healthBarColor =
    health > 50 ? pal.hitOk : health > 20 ? pal.caution : pal.danger;

  // Combo animation: animate-pulse only when reduceFlashing is off
  const comboAnimClass = reduceFlashing ? '' : 'animate-pulse';

  return (
    <>
      {/* Score / Health / Combo */}
      <div className="absolute top-24 left-6 pointer-events-none flex flex-col gap-4">
        <div className="sf-panel relative p-5 rounded-3xl text-white min-w-[240px] overflow-hidden">
          {/* Cabinet accent stripe */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1"
            style={{ background: `linear-gradient(90deg, ${pal.hitOk}, ${pal.hitOk} 70%, #facc15 70%, #facc15)` }}
          />
          <div className="flex items-center justify-between gap-8 mb-4">
            <div>
              <div className="text-[10px] uppercase tracking-[0.2em] text-white/50 font-black mb-1">
                Current Score
              </div>
              <div
                data-testid="hud-score"
                className="text-5xl font-black tabular-nums tracking-tighter drop-shadow-[0_2px_0_rgba(0,0,0,0.5)]"
              >
                {score}
              </div>
            </div>
            {combo > 1 && (
              <div data-combo-el="true" className="text-right">
                <div
                  className="text-[10px] uppercase tracking-[0.2em] font-black mb-1"
                  style={{ color: pal.combo }}
                >
                  Combo
                </div>
                <div
                  className={`text-5xl font-black italic ${comboAnimClass}`}
                  style={{
                    color: pal.combo,
                    textShadow: reduceFlashing ? undefined : `0 0 18px ${pal.combo}66`,
                  }}
                >
                  x{combo}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[9px] uppercase tracking-widest font-black text-white/50">
              <span>Vitality</span>
              <span>{health}%</span>
            </div>
            <div className="relative w-full h-3 bg-white/5 rounded-full overflow-hidden border border-white/10">
              <div
                className="h-full rounded-full transition-all duration-700 ease-out"
                style={{
                  width: `${health}%`,
                  backgroundColor: healthBarColor,
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35)',
                }}
              />
              <div aria-hidden="true" className="sf-meter-ticks absolute inset-0" />
            </div>
          </div>
        </div>

        {/* Environment selector — only before game starts */}
        {!isStarted && (
          <div className="sf-panel p-4 rounded-3xl text-white flex flex-col gap-3 pointer-events-auto">
            <div className="text-[9px] uppercase tracking-[0.2em] text-white/50 font-black px-1">
              Select Venue
            </div>
            <div className="flex flex-wrap gap-2">
              {(['KITCHEN', 'PICNIC', 'SPACE', 'CHINA_SHOP', 'PASSTHROUGH'] as const).map(env => (
                <button
                  key={env}
                  onClick={() => setEnvironment(env)}
                  aria-pressed={environment === env}
                  className={`px-4 py-2 rounded-2xl text-[10px] font-black tracking-widest transition-all active:scale-95 ${
                    environment === env
                      ? 'text-[#0d1220] shadow-[0_3px_0_rgba(0,0,0,0.45)]'
                      : 'bg-white/5 hover:bg-white/10 text-white/70 ring-1 ring-inset ring-white/5'
                  }`}
                  style={
                    environment === env
                      ? { backgroundColor: pal.hitOk }
                      : undefined
                  }
                >
                  {env.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Weapon arsenal — only during active play */}
      {isStarted && !isGameOver && (
        <div className="absolute bottom-10 left-1/2 -translate-x-1/2 flex flex-col items-center gap-4 w-full px-10">
          <div className="text-[9px] uppercase tracking-[0.3em] text-white/50 font-black">
            Arsenal
          </div>
          <div className="sf-panel flex flex-wrap justify-center gap-3 p-4 rounded-[40px] max-w-4xl">
            {unlockedWeapons.map(w => (
              <button
                key={w}
                onClick={() => useGameStore.getState().setWeapon(w)}
                aria-pressed={weapon === w}
                className={`px-6 py-3 rounded-full font-black text-[10px] tracking-widest transition-all active:scale-90 ${
                  weapon === w
                    ? 'text-[#0d1220] scale-110 shadow-[0_4px_0_rgba(0,0,0,0.45)]'
                    : 'bg-white/5 text-white/70 hover:bg-white/10'
                }`}
                style={weapon === w ? { backgroundColor: pal.hitOk } : undefined}
              >
                {/* colorblindMode: prefix unlocked weapons with a shape marker */}
                {colorblindMode && weapon !== w ? '▷ ' : ''}{w.replace('_', ' ')}
              </button>
            ))}
            {unlockedWeapons.length < 10 && (
              <div className="px-6 py-3 rounded-full font-black text-[10px] tracking-widest bg-black/20 text-white/35 border border-dashed border-white/15">
                LOCKED ({10 - unlockedWeapons.length})
              </div>
            )}
          </div>
        </div>
      )}

      {/* First-run companion for the Canvas tutorial. Three.js text is not in
          the browser accessibility tree, so this DOM panel provides the same
          instructions and one explicit keyboard-operable skip/start path. */}
      {!isStarted && !isGameOver && tutorialPending && (
        <section
          aria-labelledby="first-run-title"
          className="sf-panel absolute right-6 top-24 z-30 w-80 max-w-[calc(100%-3rem)] rounded-3xl p-5 text-white pointer-events-auto"
        >
          <div aria-hidden="true" className="mb-3 inline-flex items-center gap-2 rounded-full bg-[#facc15] px-3 py-1 text-[10px] font-black uppercase tracking-[0.25em] text-[#0d1220]">
            Player 1
          </div>
          <h1 id="first-run-title" className="text-xl font-black tracking-wide">How to play</h1>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-white/85">
            <li>Point your controller or hand at a fly to target it.</li>
            <li>Pull the trigger or swing through the fly to swat it.</li>
            <li>Hit flies in a row for bonus points. Butterflies reset the combo.</li>
            <li>Use thumbstick left/right to snap turn. Change comfort options in Settings.</li>
          </ol>
          <button
            onClick={startAccessibleGame}
            className="mt-5 w-full rounded-full bg-[#1DB954] px-5 py-3 font-black tracking-wide text-[#0d1220] transition-all hover:bg-[#1ed760] shadow-[0_5px_0_#0f7a37] active:translate-y-[5px] active:shadow-none"
          >
            Skip tutorial and start game
          </button>
        </section>
      )}

      {/* Subsequent-run DOM Start control — keyboard/assistive-tech operable
          path to the same start action as the in-canvas 3D button. */}
      {!isStarted && !isGameOver && !tutorialPending && (
        <button
          onClick={startAccessibleGame}
          className="absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 px-10 py-5 bg-[#1DB954] text-[#0d1220] rounded-full font-black text-lg tracking-widest hover:bg-[#1ed760] transition-colors shadow-[0_6px_0_#0f7a37,0_0_40px_rgba(29,185,84,0.35)] active:shadow-[0_0_0_#0f7a37] ring-4 ring-[#0d1220]/70"
        >
          START GAME
        </button>
      )}

      {/* Subtle desktop controls hint */}
      {!isGameOver && (
        <div
          aria-hidden="true"
          className="hidden sm:flex items-center gap-2 absolute bottom-4 left-6 z-10 pointer-events-none select-none rounded-full bg-[#0d1220]/70 backdrop-blur-md px-4 py-1.5 text-[10px] font-bold tracking-wider text-white/60 border border-white/10"
        >
          <span>Click to swat</span>
          <span className="text-white/25">•</span>
          <span>Drag to orbit</span>
          <span className="text-white/25">•</span>
          <span>P perf stats</span>
        </div>
      )}

      {/* Accessibility captions strip */}
      <div
        ref={captionRef}
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          bottom: '80px',
          left: '50%',
          transform: 'translateX(-50%)',
          opacity: 0,
          transition: 'opacity 300ms ease',
          pointerEvents: 'none',
          background: 'rgba(13,18,32,0.9)',
          color: '#ffffff',
          borderRadius: '999px',
          padding: '6px 18px',
          fontSize: '13px',
          fontWeight: 600,
          letterSpacing: '0.04em',
          whiteSpace: 'nowrap',
          zIndex: 35,
          border: `1px solid ${pal.hitOk}`,
        }}
      />
    </>
  );
}
