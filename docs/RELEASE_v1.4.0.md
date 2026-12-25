# Release Notes — `v1.4.0` (`AR-Games` Perf Architecture & Controls Settings)

**Date:** 2026-12-25  
**Branch:** `perf/ar-games-tablet-tv` → merged to `main`  
**Tag:** `v1.4.0`  
**Live HTTPS URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)  
**Live Tablet Diagnostics URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/?v=1.4.0&perf=1](https://abhisheksiloiya.github.io/gesture-controlled-globe/?v=1.4.0&perf=1)

## Summary

`v1.4.0` brings key tablet-to-TV performance lessons learned from reviewing `AR-Games` into **Globe Explorer** (still zero-build!) and adds a persistent **Controls & Sensitivity (`⚙`)** settings panel so players can dial in rotation, zoom, pinch ease, and camera edge reach live on both laptops and tablets.

## Key Changes

### `AR-Games`-Inspired Tablet / TV Performance (`src/perf.mjs`, `src/renderer.mjs`, `src/camera.mjs`)
- **Zero-copy stacked WebGL + 2D overlay (`#globe-gl` + `#globe`):** Eliminated `context.drawImage(glCanvas)` every frame; background stars are culled cleanly behind the Earth disc.
- **Adaptive pixel budget (`renderQuality`, `nextQualityGrade`):** Hard mobile pixel cap (`1.1M → 921k → 576k px`, DPR cap `1.15 → 1.0 → 0.8`) with auto-downgrade after sustained slow frames (`> 48ms`). Desktop stays untouched (`min(2, dpr)`).
- **Half-duty `inlinePacer()` + `cameraFrames()`:** Caps inline inference (`15 Hz` mobile / `24 Hz` desktop) leaving **50% main-thread breathing room** for UI, touch, and TV mirroring; consumes one ticket per real video frame via `requestVideoFrameCallback`.
- **`numHands: 1` live switch in Tablet/TV mode:** Dynamically calls `setOptions({ numHands: 1 })` when entering Tablet/TV Camera mode (halves model work vs. 2-hand tracking), switching back to `2` in standard Camera mode.
- **Camera exposure tuning (`tuneCameraExposure`):** Requests `640×480 @ ideal 60fps` on mobile and applies best-effort `16ms` shutter cap on cameras supporting manual exposure to reduce indoor motion blur.
- **One-Euro filter + SVG filter cleanup:** Upgraded `TabletCameraController` smoothing to a One-Euro filter (steady hovering, snappy sweeps) and removed `.dwell-progress` `drop-shadow` offscreen filter passes on mobile/tablet.
- **Opt-in `?perf=1` live diagnostics pill + `window.__globePerf`:** Shows live `FPS · GPU/CPU · modelMs · h1/h2 · dpr · grade · W×H@fps`.

### Controls & Sensitivity Settings (`⚙`, `src/settings.mjs`, `index.html`, `styles.css`, `src/app.mjs`)
- Persistent compact **2×2 Settings sheet** (`localStorage` key `gesture-globe-settings-v1`):
  - **Rotate sensitivity (`0.4×–2.5×`, default `1.2×`):** Scales mouse/touch drag, standard Camera drag, and Tablet/TV turning.
  - **Zoom sensitivity (`0.4×–2.5×`, default `1.2×`):** Scales wheel, two-hand pinch zoom, and Tablet/TV `− / +` zoom buttons.
  - **Pinch sensitivity (`0.6×–1.6×`, default `1.0×`):** Layered on top of calibrated hand profiles for easier pinching farther from a TV.
  - **Camera edge reach (`4%–30%`, default `18%`):** Maps a comfortable inner camera zone to 100% of the screen so reaching corners/Close button never pushes hands out of frame.
  - **Hold duration (`1.5s / 2s / 3s`)**, **`Reset defaults`**, big **`Done ✕`**, and live telemetry readout inside Settings.
  - Live dashed **`#camera-reach-box`** guide displayed when Settings is open during Camera mode.
- **Fixed laggy/distant feel & edge dropout:**
  - **`dt`-normalized `camTarget` smoothing** (`1 - Math.exp(-dt * 16)` rotation, `14` zoom) so 30 fps tablets feel as responsive as 60 fps laptops.
  - **Closer default globe:** `defaultDiameter()` raised to `0.80` landscape (`0.56–0.78` portrait tablet).
  - **Edge-forgiving two-hand zoom:** Requires inner margin (`0.04..0.96`) to start; once engaged, continues cleanly to `0.01..0.99`.

## Verification & QE Report

- **Syntax & whitespace:** `node --check` passed on `config.mjs` and all `src/*.mjs` · `git diff --check` clean.
- **Unit tests:** `npm test` — **28 / 28 passed** (including `renderQuality`, `nextQualityGrade`, `inlinePacer`, `createOneEuroFilter`, `normalizeUserSettings`, `applyPinchSensitivity`, `mapReachPoint`, and engaged edge-zoom continuity).
- **Playwright QA** (zero browser errors):
  - Zero-copy `#globe-gl` active; `Tablet / TV` switched `numHands` `2 → 1` live; `?perf=1` displayed `GPU · h1 · dpr1.15 g0 · 640×480@30`.
  - `2s` One-Euro dwell with wobble opened Fiji; `2s` dwell on big `Close ✕` closed panel; pinch-turn ~`180°` stopped cleanly on release.
  - Tablet `1024×768` Settings sheet laid out in 2×2 grid with zero overlap, live `#camera-reach-box` update (`22% 24%`), reload persistence, and `Reset defaults`.
  - Desktop `1440×900` untouched (stars occluded cleanly behind Earth, mouse drag verified, `?perf=1` hidden by default).

## Open / Deferred Items

- **Physical tablet → TV test:** Open `?v=1.4.0&perf=1` on tablet/TV and record `GPU/CPU`, `modelMs`, and preferred slider defaults; if `modelMs` is still high on an older tablet CPU, self-host MediaPipe WASM/models inside a classic Web Worker in `v1.5`.
- **Carried forward:** Diagnose Chrome `fr-FR` silent TTS playback for France; generate remaining 7 Pixar-style artworks (`aus/food`, `bra/*`, `fra/*`); optional pre-recorded greeting audio clips (`si-LK`, `my-MM`, `fa-IR`, `ur-PK`).
