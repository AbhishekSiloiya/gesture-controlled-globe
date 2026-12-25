# Engineering & UX Learnings (v0.1.0 → v1.4.0)

Key discoveries, bugs caught during real webcam testing, and architectural decisions from bringing **Globe Explorer** to `v1.4.0` ([https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)).

## What changed from the original plan

| Area | Original plan | Final v1.0.0-m1.2 baseline | Why |
| --- | --- | --- | --- |
| Selection granularity | 6 continents only | **177 individual countries** + 6 region quick-jump buttons | Kids want to point directly at India, Japan, Australia, UK, Brazil — not just a whole continent. |
| Globe renderer | 2D software canvas (`384×384`, 2K texture) | **WebGL Retina shader** (`4096×2048` NASA Blue Marble + lifted ocean blues + Fresnel halo) | Software raster looked blurry/pixelated at close zoom and dark oceans swallowed coastlines on a TV. |
| Region/country outlines | Mask edge check in shader | **Anti-aliased Retina vector borders** drawn from GeoJSON | Shader `isEdge` on a `1024×512` ID mask created jagged staircase seams inside Asia when zoomed in. |
| Hand UI selection | Pinch-click only | **3-second circular dwell-to-click ring** + optional instant quick pinch | Holding a finger steady over a button with a visible radial timer is far easier and less tiring for kids than pinching accurately in mid-air. |
| Interaction modes | 4 modes (`Explore`, `Air Explorer`, `Classic Gestures`, `Replay`) | **2 modes (`Explore`, `Camera`)** | Fewer modes = instant understanding. `Replay` and `Two-Hand Spin` added clutter and confused first-time users. |
| Layout | Boxed stage with header/toolbar/footer | **Full-bleed `100vw × 100dvh` stage** with frosted glass HUD pills | Gives maximum focus to Earth and works cleanly on laptops, tablets, and TVs without scrolling. |
| Hosting | Local Python server & Drive ZIPs | **Public GitHub Pages (HTTPS)** + Drive doc/ZIP sync | HTTPS enables webcam permissions natively on tablets and phones anywhere, with zero local setup. |

## Bugs caught & solved during live testing

1. **CSS `[hidden]` overridden by `display: grid`:** `.calibration-overlay` stayed stuck on screen even after completing step 3 or clicking Skip. Fixed globally with `[hidden] { display: none !important; }`.
2. **Calibration overlay hid the user's hands:** A full-screen blurred veil + globe drawn behind it blocked webcam feedback. Fixed by docking a slim non-blocking card at the bottom and hiding the globe during the 3-step hand mapping.
3. **Inverted air-drag direction:** Moving a pinching hand down tilted Earth up (both `yaw` and `pitch` signs were flipped relative to mouse/touch drag). Fixed to match natural grabbing physics (`+dx`, `+dy`).
4. **Missing second-hand pinch ring & zoom:** `AirExploreController` only returned one pinch point. Updated to detect pinches on all visible hands, draw both glowing rings, and seamlessly switch to two-hand zoom (`26%–280%`).
5. **WebGL `LINEAR` filtering on integer ID masks:** Interpolating between region codes `0` and `2` produced phantom `1` slices along coastlines. Kept `u_mask` strictly `GL_NEAREST` for clean interior tinting while drawing sharp borders as vectors.
6. **Natural Earth ray-casting wrap bug:** Unwrapping polygon vertices relative to a distant query longitude made Mexico City match Asia. Simplified `pointInRing` to standard ray-casting on Natural Earth's pre-split `[-180, 180]` rings.
7. **GitHub Pages `.nojekyll` & zsh deploy gotchas:** Added `.nojekyll` so `.mjs` and `.geojson` assets deploy untouched; enabled Pages on a public repo so free HTTPS works across devices.
8. **Overseas territories pulled country labels into the ocean:** Natural Earth includes French Guiana inside France's multipolygon, so averaging the full bbox floated `France` in the Atlantic west of Morocco (`31.5°` off!) and shifted `USA` by `24.9°`. Fixed by computing centers from each country's **largest mainland polygon**.
9. **Silent country hover-dwell reset:** A single shared `resetDwell()` inside `if (uiTarget) ... else { resetDwell(); }` wiped `dwellCountryId` every frame while pointing at a country. Splitting UI vs country dwell state fixed hover-dwell on small countries immediately.
10. **Brisk thumb-index taps eaten by `minPinchMs`:** Combining `confirmFrames = 2` (66ms) with `minPinchMs = 80` dropped fast human taps. Dropping `minPinchMs` to `0`, keeping the cursor on index tip during taps, and lerping globe targets at 60fps (`camTarget`) made pinch-tap & turning dramatically smoother.
11. **Phantom edge hands & background globe drift:** Added `confirmFrames`, edge-margin checks for 2-hand zoom, smoothed `zoomGap`, and `lockGlobe` whenever hovering anywhere inside `#panel` or HUD docks.
12. **Cross-country phrase & subregion-as-capital leaks:** Falling back to continent phrases put Japanese/Hindi/Mandarin/Thai on Sri Lanka, Myanmar, Afghanistan, Pakistan, Iran, and Saudi Arabia, and falling back to `subregion` printed `"Southern..."` as capitals. Fixed by backfilling all 176 real capitals, deleting the continent phrase fallback for countries, and adding strict QE assertions.
13. **Mobile/TV mirroring lag (stacked blurs + 120fps idle loop + 4K readback):** Stacking 9 `backdrop-filter: blur(...)` layers over WebGL + `<video>`, running MediaPipe CPU-only at 720p, calling `getImageData()` on a 4K image (~32 MB), and redrawing at 60–120fps when only a marker pin pulsed crushed phone/tablet FPS. Fixed with GPU-first `640×480` camera + ~20Hz throttle, dynamic DPR (`1.0x`/`1.25x`), WebGL dirty-state caching, zero mobile blurs, and a low-cost idle pulse timer.
14. **Fixed `left: 50%` dock shrink-wrapping to `50vw`:** Without `width: max-content;`, `.region-dock` shrunk to half the viewport width and wrapped onto 2 rows behind the panel on `1024×768` tablets. Adding `width: max-content;` keeps all 6 region pills cleanly single-row across desktop and tablet sizes.
15. **Hair-trigger dwell resets & tiny Close icon on tablets:** A `3s` default hold felt sluggish, a `16px` anchor threshold restarted country dwell from zero on normal hand wobble, and there was no grace period for brief slips off a button/island. Fixed in `v1.2.0` with a **`2s` default (`v2` storage key)**, **`350ms` pause-and-resume grace window**, **`48px` country anchor tolerance**, micro-jitter deadzone (`0.008`), and a big **`Close ✕` pill button (`112×50px` in Tablet/TV mode)**.
16. **Hiding a sibling inside `justify-content: space-between` shifts the other child left:** On `844×390` landscape phones, hiding `.hero-region-pill` pushed `Close ✕` over the country flag/title. Fixed with `justify-content: flex-end;` on `.hero-top-row`.
17. **Single-sentence cards undersell large diverse countries on TVs:** One paragraph about dosa or tigers didn't capture India's scale and looked small from across a room. Adding backward-compatible `{ label, detail }` `highlights` arrays across all 885 country records + 30 regional records with bigger `1.05rem`/`0.94rem` typography transformed readability while keeping existing `fact.text` intact.
18. **Cross-API `glCanvas → 2D` copies & un-normalized frame lerps crush tablet feel:** Benchmarking against `AR-Games` revealed why fixed `0.22` per-frame lerps felt half as responsive at 30 fps on tablets as at 60 fps on laptops, why `drawImage(glCanvas)` stalled GPU compositing, and why unpaced `numHands: 2` inference starved TV mirroring. Switching to zero-copy stacked `#globe-gl` + `#globe`, `inlinePacer()`, `requestVideoFrameCallback`, live `numHands: 1` in Tablet/TV mode, One-Euro smoothing, `dt`-normalized lerps, and a live `⚙` Settings sheet fixed the root causes while keeping zero-build deploys.

## Principles for next phases

- **Keep camera interaction effortless for kids:** Prefer large floating targets, forgiving dwell rings, and calm smoothing over complex multi-finger chords.
- **Test locally before pushing:** Run `npm test` (`28/28` passing) and verify with real webcam lighting / target viewports before tagging a release.
- **Stay zero-build & lightweight:** Vanilla ES modules + WebGL keep GitHub Pages deployment instant and offline-friendly.
- **Maintain dual sync:** Every milestone updates GitHub (`main` + tag) and mirrors `README.md`, `ROADMAP.md`, and `LEARNINGS.md` to Google Drive.
