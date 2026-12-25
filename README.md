# Gesture Globe Explorer

An interactive full-screen 3D Earth built for children and families to explore **177 countries** with **touch/mouse** or **calibrated hand gestures**.

- **Live app (HTTPS, works on laptops, tablets & phones):** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)
- **GitHub repo:** [AbhishekSiloiya/gesture-controlled-globe](https://github.com/AbhishekSiloiya/gesture-controlled-globe)
- **Latest release report (`v1.4.0`):** [RELEASE_v1.4.0.md](./docs/RELEASE_v1.4.0.md) (previous: [RELEASE_v1.3.0.md](./docs/RELEASE_v1.3.0.md))
- **Roadmap & next phases:** [ROADMAP.md](./docs/ROADMAP.md)
- **Key learnings & bug log:** [LEARNINGS.md](./docs/LEARNINGS.md)
- **Product brief:** [PRODUCT_BRIEF.md](./docs/PRODUCT_BRIEF.md)
- **Input register:** [INPUTS.md](./INPUTS.md)

## Quick start (local)

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in Chrome or Edge. Support deep-links such as `?country=IND&topic=Wildlife`, `?country=JPN&topic=Food`, or `?region=oceania&topic=Climate`.

## Interaction modes

1. **Explore (default):** Drag to rotate with smooth inertia, scroll/pinch to zoom (26%–280%), double-click a country to zoom straight in (`1.45×`), press **`🎲 Surprise`** (`S`) to fly to a random country, or use the 6 region dock buttons. Keyboard: `Escape` close, `R` reset, `S` surprise, arrow keys nudge.
2. **Camera:** Hand-gesture control across the entire screen with **60fps target interpolation** and a 3-step hand-mapping wizard (**Open → Pinch → Reach**, plus **Child hand** / **Standard** presets).
   - **Point** at any button, tab, big **`Close ✕`** button, or **country** — hold steady (`1.5s / 2s / 3s` picker, **`2s` default**) to fill the green circular dwell ring and open cleanly. Small wobbles pause instead of resetting.
   - **Quick thumb-index tap** opens immediately; **double-pinch** zooms straight into small countries like Fiji or Thailand.
   - **Pinch & drag** on open Earth to turn it (globe locks automatically while hovering inside the open panel or HUD docks).
   - **Two-hand pinch** zooms smoothly in and out.
3. **Tablet / TV Camera (opt-in on phones/tablets):** Tap **`Camera → Tablet / TV`** for center-frame hand reach, `numHands: 1` tracking, One-Euro smoothing, one-hand pinch-to-turn, direct touch fallback, `− / +` zoom pills, and large **`Close ✕` / `Back` / `Next`** controls. Laptop browsers stay unchanged.
4. **Controls & Sensitivity (`⚙`):** Live persistent sliders for **Rotate**, **Zoom**, **Pinch**, **Camera edge reach** (with dashed inner-zone guide while Camera is active), **Hold duration (`1.5s / 2s / 3s`)**, and live camera/perf diagnostics. Append `?perf=1` to show the compact on-screen FPS/delegate pill.

## Discovery panel (`v1.3.0`)

Every single one of the **177 countries** has **country-specific, bullet-structured content across all 5 tabs** (`Language`, `Culture`, `Food`, `Wildlife`, `Climate`) — zero continent fallbacks:

- **Bigger, TV-readable typography** with bold lead summary + glowing topic-colored bullet rows (`47` richly hand-crafted countries + `130` structured atlas countries + `6` regional packs)

- **Left vertical SVG tab rail** (`assets/discovery/topics/`)
- **Live `You ⇄ There` dual clock** using real IANA timezones with day/night icons
- **Animated Climate meters** (temperature gradient, sunshine %, rainfall %)
- **130 countries** with authentic native-script + BCP-47 phrasebooks & tap-to-hear speech
- **11 Pixar-style 3D country character illustrations** (`IND`, `JPN`, `TUR`, `AUS`) + **6 regional atlas banners**, centrally indexed in `assets/manifest.json`

## Run tests

Zero dependencies — requires Node.js 20+:

```sh
npm test
```

Runs **28 automated unit & strict QE tests** covering projection math, Natural Earth region/country lookup, mainland label bounds (`FRA`, `USA`), Fiji magnetic island snap, 6 region JSONs, **all 177 countries × 5 tabs (885 records)**, 0 missing capitals, 0 subregion leaks, 0 cross-country phrase leaks, asset integrity on disk, mobile/tablet camera constraints, `AR-Games`-style `perf.mjs` helpers, `settings.mjs` sensitivity/reach mapping, `TabletCameraController` corner reach/deadzone/turning, hand calibration, and `AirExploreController` debounce/dwell/zoom/lockGlobe behavior.

## Project structure

| Path | Purpose |
| --- | --- |
| `index.html`, `styles.css` | Full-screen HUD, frosted infographic panel, left vertical tab rail, dwell cursor |
| `config.mjs` | Default gesture tuning & smoothing constants |
| `src/app.mjs` | Modes, 60fps camera target lerp, dwell ring, live clocks, TTS speech, panel & deep-links |
| `src/audio.mjs` | Opt-in gentle Web Audio chimes (muted by default) |
| `src/projection.mjs` | Shared orthographic projection (`yaw` + `pitch`, forward & inverse) |
| `src/regions.mjs` | GeoJSON point-in-polygon lookup, `findNearestCountryAt` magnetic snap, ID mask baker |
| `src/renderer.mjs` | WebGL 4K Earth renderer, atmospheric halo, glowing vector borders, dynamic zoom labels |
| `src/calibration.mjs` | 3-step hand calibration wizard, child/standard presets, `localStorage` persistence |
| `src/gestures.mjs` | `AirExploreController` (debounce, deadzone, double-pinch, `lockGlobe`) & `GlobeController` |
| `src/camera.mjs` | Pinned MediaPipe Tasks Vision loader & mirrored frame adapter |
| `data/geography/` | `countries.geojson` (177), `regions.geojson` (7), `country-extras.json` (176 capitals, flags, TZs, 130 phrasebooks) |
| `data/discovery/` | `all-countries.json` (177 countries), `countries/*.json` (flagship packs), `regions/*.json` (6), `infographics.json` |
| `assets/` | `earth-4k.jpg`, `earth.jpg`, `manifest.json`, `discovery/regions/`, `discovery/topics/`, `discovery/countries/` |
| `src/perf.mjs` | Zero-build pixel budget, half-duty `inlinePacer`, `cameraFrames` (`rVFC`), and One-Euro filter |
| `src/settings.mjs` | Persistent sensitivity sliders, pinch ease scaling, and inner camera reach mapper |
| `docs/` | `RELEASE_v1.4.0.md`, `RELEASE_v1.3.0.md`, `RELEASE_v1.2.0.md`, `RELEASE_v1.1.1.md`, `RELEASE_v1.1.0.md`, `ROADMAP.md`, `LEARNINGS.md`, `PRODUCT_BRIEF.md` |
| `tests/` | `explorer.test.mjs` and `gestures.test.mjs` |

## Credits & privacy

- **Earth imagery:** NASA Earth Observatory — Blue Marble: Next Generation (public domain).
- **Geography:** Natural Earth 1:110m Admin 0 Countries (public domain).
- **Country metadata:** `mledoze/countries` (MIT / open data).
- **Privacy:** All webcam processing happens locally in the browser. No recordings, uploads, microphone access, or backend.
