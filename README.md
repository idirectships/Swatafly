# Swat-a-fly

A high-energy **WebXR VR & desktop 3D fly-swatting arcade simulator** built with React 19, Three.js (`@react-three/fiber`), and `@react-three/xr`. Designed for Meta Quest headsets (including AR Passthrough) with a full desktop mouse/keyboard fallback.

[![License: MIT](https://img.shields.io/badge/License-MIT-1DB954.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)](tsconfig.json)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](package.json)
[![WebXR](https://img.shields.io/badge/WebXR-Meta%20Quest%20%2B%20Desktop-0d1220.svg)](https://github.com/idirectships/Swatafly)

---

## Highlights

- **WebXR VR + AR Passthrough & Desktop 3D** — Swing controllers on Meta Quest (`immersive-vr` / `immersive-ar`) or click-to-swat in any modern desktop browser.
- **10-Weapon Escalating Arsenal** — Start with a humble Slipper and unlock everything up to a Freeze Ray and Golden Swatter through score, combo, and boss milestones.
- **5 Interactive Environments** — Kitchen, Picnic, Space (zero-G), China Shop (fragile ceramics!), and AR Passthrough.
- **7 Distinct Insect Types** — Escalating waves featuring Normal, Speedy, Tank, Giant, Boss, Butterfly (penalty), and aggressive Wasp enemies.
- **Juicy Arcade Game Feel** — Instanced particle bursts, combo multipliers, slow-mo kills, procedural Web Audio SFX, and WebXR controller haptics.
- **Comfort & Accessibility First** — Snap/smooth turning, locomotion comfort vignette, colorblind-safe palette, reduce-flashing toggle, aim assist, difficulty presets, and live ARIA event captions.
- **Quest Performance Engineering** — Adaptive DPR scaling, fixed foveation, deferred XR session loading gate (`<4s` head-tracked startup), zero-network procedural venue IBL, and optional 2D/3D FPS + draw-call HUD (`P` key or `?perf`).

---

## 10-Second Quickstart

**Prerequisites:** Node.js v20+ and a modern browser (Chrome, Edge, Safari, Firefox, or Meta Quest Browser).

```bash
git clone https://github.com/idirectships/Swatafly.git
cd Swatafly
npm install
npm run dev
```

Open **`http://localhost:3000`** in your browser. Click **Skip tutorial and start game** (or **START GAME**), pick a venue, and start swatting!

---

## Controls

| Platform | Action | Input |
| :--- | :--- | :--- |
| **Meta Quest / WebXR** | Enter VR / AR | Tap **ENTER VR** (or **ENTER PASSTHROUGH** in Passthrough venue) |
| **Meta Quest / WebXR** | Swat flies | Swing tracked controllers or hands through targets |
| **Meta Quest / WebXR** | Menus & Settings | Point & pull trigger on 3D panels |
| **Meta Quest / WebXR** | Turn camera | Thumbstick left / right (Snap or Smooth in Settings) |
| **Desktop** | Swat flies | Left-click directly on flies |
| **Desktop** | Look around | Click & drag to orbit (`OrbitControls`) |
| **Desktop** | Venue / Weapons | Use top-left Venue selector & bottom Arsenal bar |
| **Desktop** | Audio & Settings | Quick mute (`🔊` / `🔇`) & `⚙ SETTINGS` in bottom-right |
| **Desktop** | Perf overlay | Press `P` (or append `?perf` to URL) |
| **Keyboard / AT** | Start game | Focus **START GAME** button and press `Enter` or `Space` |

---

## 10-Weapon Arsenal

| # | Weapon | Unlock Condition |
| :-: | :--- | :--- |
| 1 | **Slipper** | Default |
| 2 | **Newspaper** | Score ≥ 500 |
| 3 | **Fly Swatter** | Score ≥ 1,000 |
| 4 | **Baguette** | Score ≥ 2,000 |
| 5 | **Electric Racket** | Combo ≥ 10 |
| 6 | **Frying Pan** | Score ≥ 4,000 |
| 7 | **Magnifying Glass** | Score ≥ 5,000 |
| 8 | **Laser** | Combo ≥ 25 |
| 9 | **Freeze Ray** | Score ≥ 15,000 |
| 10 | **Golden Swatter** | Defeat a Boss fly |

---

## 5 Environments

| Environment | Mechanics & Atmosphere |
| :--- | :--- |
| **Kitchen** | Default indoor arena with warm lighting; flies buzz and land on counters. |
| **Picnic** | Bright outdoor meadow where wind gusts shift flight paths. |
| **Space** | Zero-gravity starfield with 360° spawns and neon rim lighting. |
| **China Shop** | Delicate porcelain shelves — smashing pots costs score! |
| **Passthrough** | Mixed-reality `immersive-ar` mode using your headset's camera feed. |

---

## Enemy Types

| Insect | Behavior |
| :--- | :--- |
| **Normal** | Classic buzzing trajectory |
| **Speedy** | Fast, erratic darts with a smaller hitbox |
| **Tank** | Slow, armored, requires multiple hits |
| **Giant** | Oversized, high HP, big point payout |
| **Boss** | Multi-phase encounter; defeating it unlocks the Golden Swatter |
| **Butterfly** | Peaceful bystander — hitting it breaks your combo & penalizes score |
| **Wasp** | Aggressive — deals vitality damage if left unchecked |

---

## Architecture

```text
src/
├── App.tsx                       # Root application shell
├── main.tsx                      # Entry point
├── components/
│   ├── Game.tsx                  # Canvas, XR store, procedural IBL lighting, HUD/VFX wiring
│   ├── Environment.tsx           # 5 venue 3D scenes (Kitchen, Picnic, Space, China Shop, Passthrough)
│   ├── Fly.tsx                   # Insect AI, movement, hitboxes, and wing animation
│   ├── Weapon.tsx                # 10 weapon 3D meshes + swept high-velocity collision detection
│   ├── HUD.tsx                   # 2D overlay (score, vitality, combo, venue/arsenal, ARIA captions)
│   ├── Game3DMenu.tsx            # In-VR 3D start / game-over / pause panels
│   ├── effects/                  # KillParticles, ComboVFX, ScreenOverlay, SlowMo
│   ├── onboarding/               # First-run 3D tutorial overlay
│   ├── perf/                     # FPS / frame-time / draw-call sampler + 2D/3D overlays
│   └── settings/                 # 2D & 3D settings panels, snap/smooth turning, comfort vignette
├── audio/
│   ├── AudioManager.ts           # Procedural Web Audio synthesizer (zero external audio files)
│   └── useAudio.ts               # Event-driven SFX hook
├── hooks/
│   ├── useGameStore.ts           # Zustand game state (score, health, combo, unlocks, venues)
│   ├── useSettingsStore.ts       # LocalStorage-persisted comfort & accessibility settings
│   ├── useGameLoop.ts            # Spawn cadence, wave scaling, and collision orchestration
│   ├── useHaptics.ts             # WebXR controller haptic pulses
│   ├── usePauseStore.ts          # Focus/headset-doff pause state
│   ├── flyHit.ts                 # Swept-segment hit math
│   └── gameEvents.ts             # Typed pub/sub event bus
└── xr/
    ├── XRSessionGate.tsx         # Defers heavy scene mount until XR session is head-tracked
    ├── VRLoadingIndicator.tsx    # Lightweight head-tracked loading ring
    ├── useVRCLifecycle.ts        # Pause-on-headset-removal & focus-aware controller lifecycle
    └── perfConfig.ts             # Quest foveation, framebuffer scale, and adaptive DPR bounds
```

---

## Scripts & Testing

```bash
npm run dev        # Start Vite dev server at http://localhost:3000
npm run build      # Production bundle into dist/
npm run preview    # Preview production build locally
npm run typecheck  # Strict TypeScript check (tsc --noEmit)
npm run lint       # ESLint check across src/
npm run format     # Prettier format across src/
npm run test       # Run Vitest unit & regression suite (97 tests)
npm run e2e        # Production build + Playwright E2E (desktop, IWER virtual-XR, no-WebXR)
```

---

## Tech Stack

- **UI & State:** React 19, TypeScript 5.8, Zustand 5, Tailwind CSS v4
- **3D & WebXR:** Three.js, `@react-three/fiber`, `@react-three/drei`, `@react-three/xr`
- **Build & QA:** Vite 6, Vitest 3, Playwright + `iwer` (Immersive Web Emulation Runtime), ESLint 9, Prettier

---

## Privacy & Third-Party Licenses

- **Zero accounts, zero analytics, zero runtime network calls** — settings stay strictly in `localStorage` (`swatafly.settings.v1`), venue reflections use procedural IBL, and audio is synthesized locally via Web Audio API. See [`public/privacy.html`](public/privacy.html).
- **Bundled Font:** [Inter](https://github.com/rsms/inter) is bundled locally under the SIL Open Font License 1.1 (see [`public/fonts/OFL.txt`](public/fonts/OFL.txt)).
- **Project License:** MIT — Copyright (c) 2026 Drew Garman. See [`LICENSE`](LICENSE).
