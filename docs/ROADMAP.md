# Roadmap & Phase Sync

This file tracks every phase of **Gesture Globe** and is kept in sync between GitHub (`AbhishekSiloiya/gesture-controlled-globe`) and the Google Drive project folder.

- **Live HTTPS URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)
- **Latest release report:** [RELEASE_v1.4.0.md](./RELEASE_v1.4.0.md) (previous: [RELEASE_v1.3.0.md](./RELEASE_v1.3.0.md))
- **Key learnings & bug log:** [LEARNINGS.md](./LEARNINGS.md)
- **Original product brief:** [PRODUCT_BRIEF.md](./PRODUCT_BRIEF.md)

## Dual-Sync Workflow (GitHub + Google Drive)
- **GitHub** (`Source/`): code source of truth, release branches, version tags, automated tests (`npm test`), `docs/`, and live **GitHub Pages** deploy.
- **Google Drive** (parent project folder): shared workspace, mirrored `README.md`, `ROADMAP.md`, `LEARNINGS.md`, `RELEASE_v1.4.0.md`, `RELEASE_v1.3.0.md`, `RELEASE_v1.2.0.md`, `RELEASE_v1.1.1.md`, `RELEASE_v1.1.0.md`, product brief, and versioned ZIP snapshots.
- **Rule:** Whenever scope, architecture, or a phase changes, update docs in Git, push to GitHub, and mirror those docs + snapshot ZIP into Google Drive.

## Releases

| Phase | Status | Tag / Snapshot | Scope & Deliverables |
| --- | --- | --- | --- |
| v0.1.0 · Gesture prototype | Done | `v0.1.0` | Orthographic Earth (2K NASA Blue Marble), two-hand gesture controller, MediaPipe camera adapter, 8s synthetic replay, 8 unit tests. |
| v1.0 · Milestone 1 (Baseline) | Done | `v1.0.0-m1.2` | Full-screen WebGL **4K Earth**, **177 selectable countries**, Oceania 5-fact panel, streamlined **Explore \| Camera** modes, 3-second dwell ring, 3-step hand calibration, public HTTPS GitHub Pages deploy, 15 automated tests. |
| **v1.1.0 · Country Infographics & Smooth Gestures** | Done | `v1.1.0` (`release/v1.1.0`) | **177 / 177 countries** covered across all 5 tabs (**885 records**, 0 continent fallbacks, 0 missing capitals, 130 authentic phrasebooks), vibrant **infographic panel** with left vertical SVG tab rail, live **You ⇄ There** clocks, animated climate meters, **11 Pixar-style 3D country artworks** (`IND`/`JPN`/`TUR`/`AUS`), **one-finger hover-dwell on countries**, magnetic island snap (Fiji/Thailand), double-pinch zoom, **60fps target interpolation**, mainland label fix (`France`/`USA`), `23 / 23` strict QE tests. |
| **v1.1.1 · Tablet/Phone → TV Perf & Scroll** | Done | `v1.1.1` (`fix/mobile-tv-perf`) | **GPU-first MediaPipe** with CPU fallback, **`640×480` mobile video + ~20Hz detect throttle**, **dynamic DPR (`1.0x`/`1.25x`)**, **WebGL dirty-state caching**, deferred 4K `getImageData()`, **removed 9 stacked mobile blurs**, throttled idle marker pulse, compact 720p/1024×768 panel, auto-hiding **`▲ Up` / `▼ More`** scroll controls (touch + dwellable), single-row `.region-dock` fix (`width: max-content`), `24 / 24` QE tests. |
| **v1.2.0 · Tablet / TV Camera, 2s Dwell & Big Close** | Done | `v1.2.0` (`release/v1.2.0`) | Opt-in **Tablet / TV Camera mode** (center-frame reach, one-hand pinch-to-turn, touch fallback, `− / +` zoom, inset dock), **desktop untouched**, **`2s` default dwell** (`gesture-globe-dwell-ms-v2`), **`350ms` wobble grace period** + `48px` country anchor tolerance + micro-jitter deadzone, large **`Close ✕` pill button** (`112×50px` tablet), `844×390` landscape fix, `26 / 26` unit tests + Playwright QA across 6 viewports. |
| **v1.3.0 · Rich Structured Copy & TV Typography** | Done | `v1.3.0` (`release/v1.3.0`) | **All 177 countries × 5 tabs (885 records)** + **6 regional packs** upgraded with **3–4 structured bullet highlights** per tab (**47 hand-crafted** incl. multi-region India Food/Wildlife/Language/Culture + **130 structured atlas**), **bigger TV-readable fonts** (`1.05rem` bold lead, `0.94rem` bullets, `0.95rem` phrases), widened `550px` panel, strict QE validation (`26 / 26` tests). |
| **v1.4.0 · `AR-Games` Perf & Sensitivity Settings** | **Released** | **`v1.4.0`** (`perf/ar-games-tablet-tv`) | Zero-copy stacked `#globe-gl` + `#globe`, `renderQuality()` pixel cap + auto-downgrade, half-duty **`inlinePacer()`** + **`requestVideoFrameCallback`**, live **`numHands: 1`** in Tablet/TV mode, `60fps` exposure cap, **One-Euro filter**, **`dt`-normalized smoothing**, closer default globe, edge-forgiving 2-hand zoom, **`⚙` Settings sheet** (rotate/zoom/pinch/reach sliders + live `#camera-reach-box` + `?perf=1` readout), **`28 / 28` tests**. |

## Next Proposed Phases

| Phase | Goal | Key Ideas |
| --- | --- | --- |
| **v1.4.1 · Real-Device Tuning & Self-Hosted Worker (if needed)** | Tune from live `?v=1.4.0&perf=1` numbers | Adjust default sensitivity/reach from real tablet-to-TV testing; if CPU `modelMs` stays high on older tablets, self-host MediaPipe WASM/models inside a classic Web Worker. |
| **v1.5 · Voice & Remaining Art** | Close open items from `v1.1.x` | Diagnose Chrome `fr-FR` silent TTS playback for France; generate remaining 7 Pixar-style artworks (`aus/food`, `bra/*`, `fra/*`) once quota resets; optionally evaluate pre-recorded native greeting clips (`si-LK`, `my-MM`, `fa-IR`, `ur-PK`). |
| **v1.2 · Guided Play & Family TV Pilot** | Turn exploration into playful learning | Short "Find the Country / Reef / Star Story" mini-quests; named multi-user hand profiles (`Dad`, `Child`) saved side by side; tablet/TV field test targeting ≥8/10 deliberate selections. |
| **Phase 3 · Air Guitar (Separate Module)** | Second hands-in-the-air experience | Reuse the calibrated camera adapter & dwell ring: prototype **1 adjustable Web Audio plucked string** → **6 strings + chords** → optional local microphone **hum-and-suggest** mode. |
