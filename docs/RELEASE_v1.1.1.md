# Release Notes — `v1.1.1` (Tablet/Phone → TV Performance & Scroll Controls)

**Date:** 2026-12-21  
**Branch:** `fix/mobile-tv-perf` → merged to `main`  
**Tag:** `v1.1.1`  
**Live HTTPS URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)

## Summary

`v1.1.1` focuses on smooth frame rates and clean panel usability when running **Globe Explorer** on tablets or phones mirrored to a TV (AirPlay / HDMI / cast).

## Key Changes

### Performance Optimizations
- **MediaPipe GPU delegate + mobile resolution (`src/camera.mjs`):**
  - Added `isMobileDevice()` and `recommendedVideoConstraints()` requesting `640×480` (max `30fps`) on phones/tablets (**3× fewer camera pixels** than `1280×720`).
  - `loadHandLandmarker()` now tries `delegate: 'GPU'` first with graceful fallback to `'CPU'`.
- **Dynamic DPR & WebGL dirty-state caching (`src/renderer.mjs`):**
  - Mobile/tablet DPR is capped dynamically (`1.0x` during drag/zoom/motion, `1.25x` settled) — **2.6×–9× fewer fragment shader executions** on 2×–3× screens.
  - Added `lastGlKey` dirty caching so idle frames blit the cached `glCanvas` without re-running the full WebGL shader.
  - Deferred synchronous 4K `getImageData()` (~32 MB RGBA) to run only if WebGL fails and falls back to 2D.
  - Pre-sorted `labelCandidates` once in `setGeoJson()`, cached `measureText()` widths, reduced mobile starfield (`70` vs `160`), and skipped the 177-country hairline pass during active motion on mobile (`diameter >= 1.15` vs `0.85`).
- **Loop throttling & startup savings (`src/app.mjs`):**
  - Throttled `detectForVideo()` on mobile to `~20Hz` (`50ms`) while preserving smooth `camTarget` interpolation.
  - Replaced continuous 60–120fps idle marker-pulse redraws with a low-cost timer (`110ms` mobile / `55ms` desktop) plus a crisp settle redraw when motion stops.
  - Updated `canvasPointToLatLon()` to use `canvas.width / rect.width` so hit-testing stays accurate at any dynamic DPR.
  - Lowered mobile region mask resolution to `512×256` (4× faster startup rasterization).
- **Removed stacked mobile GPU blurs (`styles.css`):**
  - Disabled stacked `backdrop-filter: blur(...)` across 9 overlapping overlays under `body.is-mobile` and `@media (pointer: coarse), (max-width: 1024px)`, pairing crisp higher-opacity translucent glass surfaces.

### Panel Scroll Controls & Layout Fixes
- **Auto-hiding `▲ Up` / `▼ More` scroll bar (`index.html`, `styles.css`, `src/app.mjs`):**
  - Appears automatically only when `.panel-scroll` overflows, stays disabled cleanly at top/bottom, and works with touch, mouse, **and** Camera dwell ring.
  - Added thin styled scrollbars and `-webkit-overflow-scrolling: touch; overscroll-behavior: contain; touch-action: pan-y;`.
- **Compact 720p / landscape tablet panel:**
  - Tightened spacing under `@media (max-height: 820px)` so **1280×720 TVs** and **1024×768 landscape tablets** fit Hero + Clock + Stats + all 5 vertical tabs + active card with **zero scrolling required**.
- **Fixed `.region-dock` shrink-wrap bug:**
  - Added `width: max-content;` on `.region-dock` so `left: 50%` no longer shrinks the dock to `50vw` and wraps it behind the panel on `1024×768` tablets.

## Verification & QE Report

- **Syntax checks:** `node --check` passed on `config.mjs` and all `src/*.mjs`.
- **Unit tests:** `npm test` — **24 / 24 passed** (including new tests for `isMobileDevice()` and `recommendedVideoConstraints()`).
- **Whitespace:** `git diff --check` clean.
- **Headless Chrome visual QA** (zero JS/WebGL errors):
  - `1280×720` (`?country=IND&topic=Wildlife`, `?country=JPN&topic=Language`): fits cleanly, no scroll needed.
  - `1024×768` (`?country=JPN&topic=Language`): single-row region dock, zero overlap, no scroll needed.
  - `768×1024` (`?country=IND&topic=Wildlife`): single-row region dock, zero overlap, no scroll needed.
  - `1280×560` (`?country=IND&topic=Wildlife`): confirms **`▲ Up` (disabled)** and **`▼ More` (active)** render cleanly when overflowing.

## Open / Deferred Items

- **Live hardware validation pending:** Verify real AirPlay/HDMI frame rate, GPU delegate support on iOS Safari / Android Chrome, and touch/dwell scrolling on tablet/phone → TV.
- **Fallback if mirroring is still heavy:** Eliminate the `2D ← WebGL` copy (`drawImage(glCanvas)`) by rendering borders/labels directly or caching offscreen layers.
- **Carried from `v1.1.0`:** Diagnose Chrome `fr-FR` silent TTS playback for France; generate remaining 7 Pixar-style artworks (`aus/food`, `bra/*`, `fra/*`) once quota resets; optional pre-recorded greeting audio clips (`si-LK`, `my-MM`, `fa-IR`, `ur-PK`).
