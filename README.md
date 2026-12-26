<div align="center">

<img src="docs/banner.svg" alt="Frostfall Peak Dash — 3D Alpine Avalanche Survival Runner" width="100%" />

<br />

[![Live Demo](https://img.shields.io/badge/▶%20Play%20Live-GitHub%20Pages-ff6b35?style=for-the-badge)](https://gayatri11980-hub.github.io/frostfall-peak-dash/)
[![YouTube Playables](https://img.shields.io/badge/YouTube%20Playables-SDK%20v1-ff0000?style=for-the-badge&logo=youtube&logoColor=white)](https://developers.google.com/youtube/gaming/playables)
[![Three.js](https://img.shields.io/badge/Three.js-0.186.1-0ea5e9?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Howler.js](https://img.shields.io/badge/Audio-Howler%20%2B%20Web%20Audio-22c55e?style=for-the-badge)](https://howlerjs.com/)
[![CSP](https://img.shields.io/badge/CSP-Playables%20Ready-a855f7?style=for-the-badge)](https://developers.google.com/youtube/gaming/playables/reference/test_suite_guide)

<p>
  <strong>Outrun a roaring avalanche across 60+ escalating alpine peaks, icy caverns, blizzard drops, and rescue helicopter checkpoints.</strong>
</p>

<p>
  <a href="https://gayatri11980-hub.github.io/frostfall-peak-dash/"><strong>Play Now</strong></a>
  ·
  <a href="#features">Features</a>
  ·
  <a href="#controls">Controls</a>
  ·
  <a href="#youtube-playables-sdk-v1-integration">YouTube Playables SDK</a>
  ·
  <a href="#local-development--build">Build Guide</a>
</p>

</div>

---

## Overview

**Frostfall Peak Dash** is a fast-paced 3D downhill survival runner engineered with **Three.js**, **TypeScript**, and **Howler.js** + procedural Web Audio. It is built to ship cleanly inside **YouTube Playables** (strict CSP, zero external CDNs, sandboxed iframe-safe cloud saves, system audio/pause hooks, BCP-47 localization, high-score engagement, and ads monetization) while also running seamlessly on desktop and mobile browsers via GitHub Pages.

> **Live Web Build:** [https://gayatri11980-hub.github.io/frostfall-peak-dash/](https://gayatri11980-hub.github.io/frostfall-peak-dash/)

---

## Features

| Pillar | Highlights |
| :--- | :--- |
| **60+ Escalating Peaks** | Seamless downhill progression across 6 atmosphere palettes (**Alpine Dawn**, **Highland Crest**, **Alpenglow Pass**, **Dusk**, **Aurora**, **Storm**) with dynamic weather shifts (*Clear Sunlight*, *Heavy Snowstorm*, *Blinding Whiteout*). |
| **3D Alpine Visuals** | 12 custom `.glb` models (runner, Yeti, rescue helicopter, pine trees, boulders, cliff rocks, ice crystals, snowboard, hang glider, ice skates, speed boots, flare gun), 2K procedural equirectangular environment reflections, 4096px shadows, selective HDR bloom, and procedural screen-edge frost crystals. |
| **Power-Ups & Tricks** | **Ice Skates**, **Speed Boots**, **Snowboard** (mid-air `360°`, grab & flip tricks), **Hang Glider** (soaring altitude & aerodynamic landing), **Rescue Flare Gun** (blast obstacles & snowbank yetis), and **Ice Turbo Boost**. |
| **Dynamic Threats** | Chasing avalanche wall with surge shockwaves & cliffside **Mega-Avalanche** drops, icy caverns with stalactites, falling boulders & icicles, waterfalls, **Roaring Yeti** snowball chases, and **Snowbank Yeti** ambushes. |
| **Chopper Checkpoints** | Slow-motion rescue helicopter supply-drop extraction prompts with dramatic camera angles, grappling sequence, and endless lap continuation. |
| **Adaptive Audio Engine** | Multi-layer procedural orchestral soundtrack (base, tension, danger layers) plus Web Audio cave echo reverb convolver, howling blizzard wind, helicopter rotors, snowboard carving, and hang-glider wind-rush synths. |
| **Desktop & Touch Ready** | Keyboard (`A/D/W/S/Space/Shift/E/F/M`), mouse/touch swipe gestures, gamepad support, safe-area inset HUD, and graceful WebGL fallback UI. |

---

## Controls

| Action | Desktop | Touch / Mobile |
| :--- | :--- | :--- |
| **Dodge Left / Right** | `A` / `D` or `←` / `→` | Swipe Left / Right or Drag |
| **Jump / Snowboard Trick** | `W`, `↑`, or `Space` | Swipe Up |
| **Slide / Duck** | `S` or `↓` | Swipe Down |
| **Ice Turbo Boost** | `Shift` or `E` (when 100%) | Tap the **Ice Turbo** meter |
| **Fire Rescue Flare** | `F` or `Enter` | Tap the **Flare Gun** button |
| **Chopper Grapple Prompt** | `Space`, `W`, or Click | Tap anywhere or Swipe Up |
| **Toggle Audio** | `M` or top-right **SFX** button | Tap top-right **SFX** button |

---

## YouTube Playables SDK v1 Integration

The SDK script (`https://www.youtube.com/game_api/v1`) loads at the top of `index.html` **before** any game code, and the global `ytgame` namespace is never overridden. All APIs are wrapped cleanly inside [`src/ytPlayables.ts`](src/ytPlayables.ts) with strict TypeScript declarations in [`src/ytgame.d.ts`](src/ytgame.d.ts).

| Category | API | Status | Implementation |
| :--- | :--- | :---: | :--- |
| **Required** | `ytgame.IN_PLAYABLES_ENV` | ✅ | Combined `typeof ytgame !== 'undefined' && ytgame.IN_PLAYABLES_ENV` checks fork cloud saves vs `localStorage` and gate Playables-only rewarded ad UI. |
| **Required** | `ytgame.game.firstFrameReady()` | ✅ | Fired once immediately after the first `composer.render()` frame (and on WebGL fallback), strictly before `gameReady()`. |
| **Required** | `ytgame.game.gameReady()` | ✅ | Fired once after initial assets, cloud save, and language resolve — zero loading curtain left visible. |
| **Required** | `ytgame.system.isAudioEnabled()` | ✅ | Initializes `AudioManager` master gate from YouTube settings on boot. |
| **Required** | `ytgame.system.onAudioEnabledChange()` | ✅ | Immediately mutes/unmutes Howler, orchestra, and all Web Audio synths (unsubscribed on `dispose()`). |
| **Required** | `ytgame.system.onPause()` / `onResume()` | ✅ | Suspends simulation & `AudioContext`, resets stuck inputs, flushes cloud save (and new best score if beaten mid-run), resets `THREE.Timer` delta, and refreshes locale on resume. |
| **Required** | `ytgame.game.loadData()` / `saveData()` | ✅ | Unified JSON payload (`bestDistance`, `highestUnlockedLevel`, `pendingFlares`) with UTF-16 `isWellFormed()` sanitization, 3 MiB hard limit check, corrupted-data fallback, and no `language` or `muted` fields in cloud save. |
| **Recommended** | `ytgame.system.getLanguage()` | ✅ | Drives [`src/i18n.ts`](src/i18n.ts) (13 languages: `en`, `es`, `fr`, `de`, `pt`, `ja`, `ko`, `zh`, `hi`, `it`, `ru`, `id`, `tr`) and `formatNumber()` without `navigator.language`. |
| **Recommended** | `ytgame.engagement.sendScore()` | ✅ | Sends clamped integer distance (`0..Number.MAX_SAFE_INTEGER`) aligned with the single in-game `Best` (meters) metric. |
| **Recommended** | `ytgame.engagement.openYTContent()` | ✅ | Ready-to-use wrapper in `ytPlayables.ts` and `window.game.openYTContent(id, contentType)` (no placeholder video IDs hardcoded). |
| **Recommended** | `ytgame.health.logError()` / `logWarning()` | ✅ | Zero-arg, rate-limited (5 per 2s) error/rejection hooks plus WebGL, asset, and SDK rejection reporting. |
| **Monetization** | `ytgame.ads.requestInterstitialAd()` | ✅ | Triggered at natural breakpoints (Play Again / launching from Game Over after a completed run, 30s cooldown after first) with zero rewards attached and full audio/sim pause guard. |
| **Monetization** | `ytgame.ads.requestRewardedAd(rewardId)` | ✅ | Two static, user-data-free reward IDs (`frostfall-second-chance-v1` once-per-run revive & `frostfall-flare-pack-3-v1` +3 starting flares), granted strictly when `true` resolves. |

---

## Architecture

```text
Frostfall_Peak_Dash/
├── index.html              # Root entry with YouTube Playables SDK v1 script + Alpine HUD/overlays
├── dist/
│   └── bundle.js           # Minified production ES bundle (~1.04 MB, zero external CDNs)
├── docs/
│   └── banner.svg          # Repository hero banner
├── assets/
│   ├── audio/              # BGM & 13 SFX (.mp3 / .wav)
│   ├── fonts/              # Local ChakraPetch Regular & Bold (.ttf) + OFL.txt
│   ├── models/             # 12 optimized .glb 3D assets
│   └── textures/           # PBR snow & rock albedo / normal / roughness maps
├── src/
│   ├── main.ts             # Three.js composer, game loop, HUD, ads & Playables lifecycle
│   ├── ytgame.d.ts         # Official YouTube Playables SDK v1 TypeScript definitions
│   ├── ytPlayables.ts      # Safe SDK bridge (lifecycle, saves, score, ads, health, language)
│   ├── platform.ts         # Cloud save (Playables) / localStorage (standalone) persistence
│   ├── i18n.ts             # 13-language BCP-47 localization driven by ytgame.system.getLanguage()
│   ├── audio.ts            # Howler + Web Audio cave reverb, wind, rotor, carving & glider synths
│   ├── orchestra.ts        # Procedural multi-layer dynamic alpine orchestral soundtrack
│   ├── levels.ts           # 60+ escalating levels, weather cycles & 6 atmosphere palettes
│   ├── track.ts            # Curving downhill slope, caves, waterfalls & jump chasms
│   ├── hazards.ts          # Boulders, icicles, stalactites, ice patches & clearRange() recovery
│   ├── powerups.ts         # Ice skates, speed boots, snowboard, hang glider & flare gun
│   ├── runner.ts           # Player character rig, animations & attachments
│   ├── yeti.ts             # Roaring Yeti chase & Snowbank Yeti ambush AI
│   ├── helicopter.ts       # Rescue helicopter checkpoint & grapple sequence
│   ├── avalanche.ts        # Chasing avalanche wall & cliffside Mega-Avalanche
│   ├── flares.ts           # Rescue flare projectile & blast physics
│   ├── particles.ts        # Snow spray, aurora level-up bursts, debris & frost breath
│   ├── frostOverlay.ts     # Procedural screen-edge ice-crystal vignette renderer
│   ├── input.ts            # Keyboard, touch swipe/drag & gamepad input manager
│   └── types.ts            # Shared types, constants & GameHandle interface
├── package.json
├── tsconfig.json
├── .nojekyll
└── LICENSES.txt
```

---

## Local Development & Build

### Prerequisites
- **Node.js** 18+ and **npm**

### Install, Typecheck & Bundle

```bash
npm install
npm run typecheck
npm run build
```

Serve the root folder over HTTP (for example with `npx serve .` or `python -m http.server 8080`) and open `http://localhost:8080`. Outside YouTube, the Playables SDK runs as a no-op and saves fall back cleanly to `localStorage`.

### YouTube Playables Validation Checklist
1. Open the [Playables SDK Test Suite](https://developers.google.com/youtube/gaming/playables/test_suite) and test your packaged zip (`index.html`, `dist/bundle.js`, `assets/`).
2. In Chrome DevTools Local Overrides, test with YouTube's `Content-Security-Policy` header from the [Test Suite Guide](https://developers.google.com/youtube/gaming/playables/reference/test_suite_guide) to verify zero CSP errors.
3. Confirm audio mute/unmute, pause/resume, cloud save persistence across reloads, score reporting, BCP-47 language updates, interstitial breakpoints, and rewarded ad grant/cancel paths.

---

## Credits & Licenses

Third-party package and font licenses are documented in [`LICENSES.txt`](LICENSES.txt) and [`assets/fonts/OFL.txt`](assets/fonts/OFL.txt).

- **Three.js** — MIT License
- **Howler.js** — MIT License
- **Chakra Petch** — SIL Open Font License 1.1
- **YouTube Playables SDK** — Loaded from `https://www.youtube.com/game_api/v1`

<div align="center">
  <br />
  <sub>Built with ❄️ by <a href="https://github.com/gayatri11980-hub">gayatri11980-hub</a> · Powered by Three.js &amp; YouTube Playables</sub>
</div>
