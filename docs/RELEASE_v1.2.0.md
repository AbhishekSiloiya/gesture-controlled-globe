# Release Notes — `v1.2.0` (Tablet / TV Camera Mode, 2s Dwell & Big Close Button)

**Date:** 2026-12-21  
**Branch:** `release/v1.2.0` → merged to `main`  
**Tag:** `v1.2.0`  
**Live HTTPS URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)

## Summary

`v1.2.0` introduces an opt-in **Tablet / TV Camera mode** (leaving the laptop experience completely unaffected), speeds up finger-pointing selection from **`3s` → `2s`**, stops slight hand wobble from restarting the dwell countdown, and replaces the small `✕` icon with a large, easy-to-hit **`Close ✕`** pill button.

## Key Changes

### Opt-in Tablet / TV Camera Mode (`src/gestures.mjs`, `src/app.mjs`, `index.html`, `styles.css`)
- **Comfortable center-frame reach:** Maps the middle `64%×68%` of the camera feed to the full screen so corner controls and top/bottom buttons are easy to reach without stretching out of frame.
- **One-hand pinch-and-hold turning:** Pinch over open Earth and hold slightly off-center to turn smoothly (returns to neutral pause, releasing stops immediately) — continues even as your cursor drifts across overlays.
- **Touch fallback & zoom buttons:** Direct touch dragging and `−` / `+` zoom buttons keep working even while Camera mode is active.
- **Panel paging & inset layout:** Large **Back** / **Next** paging buttons, `>= 44px` touch/air targets, and safe-area-aware bottom dock layout for tablets and phones (landscape & portrait).
- **Desktop unaffected:** Laptop browsers keep their original Explore and Camera controls untouched.

### Faster, Steadier Dwell & Big Close Button
- **Default hold reduced from `3s` → `2s`:** Updated `index.html` (`◎ Hold 2s`, `2s` pill active) and bumped `DWELL_STORAGE_KEY` to `gesture-globe-dwell-ms-v2` so existing tablet/browser sessions pick up the new `2s` default automatically (`1.5s / 2s / 3s` picker remains available).
- **No more accidental countdown resets:**
  - Added a **`350ms` dwell grace period** (`DWELL_GRACE_MS`) in both Tablet/TV and standard Camera modes — briefly wobbling off a button or country pauses the ring & keeps the hover glow instead of resetting to zero, then resumes smoothly on return.
  - Raised country hover anchor tolerance from `16px` → **`48px`** (`COUNTRY_DWELL_MOVE_PX`) so holding a hand steady on small islands like Fiji never restarts the timer.
  - Added calm micro-jitter deadzone (`0.008`) and adaptive smoothing (`tau = 80ms` steady / `42ms` fast sweep) inside `TabletCameraController`.
  - Expanded sticky button hit padding (`18px` tablet / `14px` desktop).
- **Large `Close ✕` button:** Upgraded from `34×34px` icon circle to a high-contrast pill button (**`112×50px`** in Tablet/TV Camera mode, **`92×42px`** default, **`88×40px`** on compact landscape phones). Fixed `.hero-top-row` alignment at `max-height: 440px` so `Close ✕` stays pinned to the right away from the flag/title.

## Verification & QE Report

- **Syntax checks:** `node --check` passed on `config.mjs` and all `src/*.mjs`.
- **Unit tests:** `npm test` — **26 / 26 passed** (including `TabletCameraController` corner reach, 20 Hz response, micro-jitter deadzone, and one-pinch turning).
- **Whitespace:** `git diff --check` clean.
- **Playwright headless Chrome QA** (zero browser exceptions):
  - Default dwell verified: `◎ Hold 2s` with `2s` pill active (`aria-pressed="true"`).
  - **2s dwell with `140ms` wobble** opened Fiji in **`2405ms`** without restarting.
  - **Big `Close ✕` button** measured **`110×49px`** / **`112×50px`** on tablets and **`88×40px`** on `844×390` landscape phone (`167px` clear of country title), and closed the panel via **2s air dwell**.
  - Held pinch turned globe ~`180°` and release stopped immediately.
  - Direct touch drag + zoom verified during Tablet/TV Camera mode.
  - Layouts verified at `1280×720`, `1024×768`, `768×1024`, `390×690`, and `844×390` with zero overlap and working Back/Next paging on overflowing views.
  - Desktop `1440×900` Camera and Explore mouse-drag paths confirmed unaffected.

## Open / Deferred Items

- **Live tablet → TV validation:** Confirm real hand comfort, `2s` dwell feel, and mirroring latency on physical hardware.
- **Carried forward:** Diagnose Chrome `fr-FR` silent TTS playback for France; generate remaining 7 Pixar-style artworks (`aus/food`, `bra/*`, `fra/*`) once quota resets; optional pre-recorded greeting clips (`si-LK`, `my-MM`, `fa-IR`, `ur-PK`).
