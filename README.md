# Gesture Globe Explorer

An interactive 3D Earth built for children and families to explore with **touch/mouse** or **calibrated hand gestures**, plus a camera-free replay.

- **GitHub repo:** [AbhishekSiloiya/gesture-controlled-globe](https://github.com/AbhishekSiloiya/gesture-controlled-globe)
- **Roadmap & phase sync:** [ROADMAP.md](./docs/ROADMAP.md)
- **Product brief:** [PRODUCT_BRIEF.md](./docs/PRODUCT_BRIEF.md)
- **Input register:** [INPUTS.md](./INPUTS.md)

## Quick start

Start a local server from the `Source/` (or extracted repo) folder:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in Chrome or Edge.

## Interaction modes

1. **Explore (default):** Drag to rotate east–west or north–south. Tap or click any continent/region on the globe — or use the 6 quick-jump buttons below the stage. **Oceania** has the complete Milestone 1 discovery panel (5 sourced facts, place pins, and **Try it** reveal prompts).
2. **Air Explorer (camera):** One-hand air cursor. Point to aim, pinch & drag to rotate Earth, and release a still pinch over land to open the region panel. Losing the hand cancels any active grab cleanly.
3. **Classic Gestures (camera):** Original v0.1.0 two-hand experience. Pinch both hands close→apart to summon & resize; hold one pinch and swipe left with two fingers to spin, coast, and catch.
4. **Replay (no camera):** 8-second synthetic landmark demonstration of summon, resize, spin, coast, and catch.

## Hand-mapping calibration onboarding

Because children and adults have different hand sizes and arm spans, gesture mode includes a **3-step hand calibration wizard** (plus one-click presets for **Smaller hand** and **Standard**):

1. **Open hand:** measures palm size so thresholds scale to your hand.
2. **Pinch:** measures your comfortable pinch ratio to reduce missed or accidental pinches.
3. **Reach:** adapts summon/resize distances to a comfortable two-hand span.

Profiles are saved locally in `localStorage` so you can switch or recalibrate anytime.

## Run tests

Zero dependencies — requires Node.js 20+:

```sh
npm test
```

Currently runs **13 automated tests** covering:
- Projection round-trip math (`latLonToScreen` ↔ `screenToLatLon`), hemisphere culling, and `±180°` seam handling
- Natural Earth 1:110m region lookup (continents, Oceania islands, ocean misses, Antarctica non-selectable flag)
- Oceania discovery JSON schema & source URL validation
- `HandCalibrator` adaptation for smaller hands
- `AirExploreController` point/select/drag/hand-loss behavior
- Existing v0.1.0 `GlobeController` gesture & camera-adapter suite

## Project structure

| Path | Purpose |
| --- | --- |
| `index.html`, `styles.css` | Explorer layout, responsive discovery panel, gesture toolbar, calibration overlay |
| `config.mjs` | Default gesture tuning & smoothing constants |
| `src/app.mjs` | Mode switching, pointer/touch handling, panel logic, camera & calibration loops |
| `src/projection.mjs` | Shared orthographic projection (`yaw` + `pitch`, forward & inverse) |
| `src/regions.mjs` | GeoJSON point-in-polygon lookup & offscreen region-ID mask baker |
| `src/renderer.mjs` | Dynamic 3D sphere renderer, region highlighting, place pins, Antarctica label, air cursor, hand skeleton |
| `src/calibration.mjs` | 3-step hand calibration wizard, child/standard presets, `localStorage` persistence |
| `src/gestures.mjs` | `GlobeController` (Classic) and `AirExploreController` (1-hand point/pinch/drag/select) |
| `src/camera.mjs` | Pinned MediaPipe Tasks Vision loader & mirrored frame adapter |
| `src/replay.mjs` | Synthetic hand-landmark replay frames |
| `data/geography/regions.geojson` | Simplified Natural Earth 1:110m multipolygons (7 regions) |
| `data/discovery/regions/oceania.json` | Oceania discovery content (5 sourced facts + reveal prompt) |
| `assets/earth.jpg`, `assets/manifest.json` | NASA Blue Marble 2048×1024 texture & asset credits/licence manifest |
| `docs/` | Synced `ROADMAP.md` and `PRODUCT_BRIEF.md` |
| `tests/` | `gestures.test.mjs` and `explorer.test.mjs` |

## Credits & privacy

- **Earth imagery:** NASA Earth Observatory — February Blue Marble: Next Generation (public domain).
- **Geography:** Natural Earth 1:110m Admin 0 Countries (public domain).
- **Privacy:** All webcam processing happens locally in the browser. No recordings, uploads, microphone access, or backend.
