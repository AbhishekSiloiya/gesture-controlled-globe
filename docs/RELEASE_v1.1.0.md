# Release Report — `v1.1.0`

- **Date:** 2026-12-21
- **Live HTTPS URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)
- **Branch:** `release/v1.1.0` → merged into `main`
- **Tag:** `v1.1.0`

## Highlights

1. **Country-Specific Content for All 177 Countries (885 Tab Records)**
   - **6 dedicated flagship packs** (`IND`, `JPN`, `TUR`, `AUS`, `BRA`, `FRA`) in `data/discovery/countries/*.json`.
   - **23 curated story packs** (incl. `FJI`, `THA`, `NZL`, `GBR`, `USA`, `CHN`, `EGY`, `KEN`, `ITA`, `MEX`, `CAN`, `IDN`, `ZAF`, `ARG`, `PER`, `ISL`, `NOR`, `ESP`, `DEU`, `KOR`, `GRC`, `NPL`, `LKA`).
   - **148 verified Atlas packs** sourced from `mledoze/countries` + latitude/hemisphere climate model (**zero continent fallbacks**).
   - **0 / 176** non-Antarctica countries missing a real capital (113 missing capitals backfilled; Sri Lanka clock displays `Colombo` with CSS ellipsis).
   - **130 countries** with authentic native-script + BCP-47 phrasebooks (zero cross-country Asian phrase leaks).

2. **Vibrant Infographic Discovery Panel & Centralized Art Directory**
   - Removed `Try it` box.
   - Left vertical SVG icon tab rail (`Language`, `Culture`, `Food`, `Wildlife`, `Climate`) using centralized `assets/discovery/topics/*.svg`.
   - Live **`You ⇄ There`** dual clock with real IANA timezones (exact minute rounding, day/night icons, offset badge).
   - Animated **Climate meters** (temperature gradient, sunshine %, rainfall %).
   - **11 Pixar-style 3D country character illustrations** in `assets/discovery/countries/` (`ind/` 3/3, `jpn/` 3/3, `tur/` 3/3, `aus/` 2/3) + **6 regional atlas banners** in `assets/discovery/regions/`, all indexed in `assets/manifest.json`.
   - Individual countries use a tailored flag + accent hero banner (no mismatched panda art on Turkey/Indonesia/Japan).

3. **Smoother Hand Gesture UX & Navigation**
   - **One-finger hover-dwell on any country** (`1.5s / 2s / 3s` picker) — fixed bug where UI dwell reset wiped country dwell every frame.
   - **Gentle magnetic island snap** (`findNearestCountryAt`) for tiny islands like Fiji, Iceland, and Sri Lanka.
   - **Double-pinch / double-tap** zooms straight into a country (`1.45×`).
   - **60fps target interpolation** (`camTarget`) for smooth turning and two-hand pinch-zoom.
   - **2-frame pinch debounce**, `minPinchMs = 0`, `maxPinchMs = 1200ms`, edge-hand zoom guard, and `lockGlobe` while hovering inside `#panel` / HUD docks.
   - **Mainland label centers** recomputed from each country's largest polygon (`France` moved `31.5°` out of the Atlantic Ocean; `USA` moved `24.9°` onto mainland).
   - Dynamic zoom labels (continents → collision-free country names), drag inertia, **`🎲 Surprise`**, opt-in gentle chimes, and keyboard shortcuts (`Escape`, `R`, `S`, arrows).
   - Deep-link URL support (`?country=IND&topic=Wildlife`, `?region=oceania&topic=Climate`).

## Automated Test & QE Report

| Check | Result |
| --- | --- |
| JS syntax (`node --check` on all 10 `.mjs` modules) | **10 / 10 PASS** |
| Automated unit & strict QE suite (`npm test`) | **23 / 23 PASS** |
| Missing capitals (non-Antarctica) | **0 / 176** |
| Subregion leaks as capitals | **0** |
| Cross-country JP/CN/TH phrase leaks (`LKA`, `MMR`, `AFG`, `PAK`, `IRN`, `SAU`, `BGD`, `NPL`) | **0** |
| Country tab records validated (`177 × 5`) | **885 / 885 PASS** |
| Asset integrity (`manifest.json`, 6 region banners, 5 topic SVGs, 11 country artworks) | **PASS** |
| Visual Chrome QA screenshots inspected | **PASS** (`IND`, `JPN`, `TUR`, `FRA`, `MMR`, `AFG`, `BRA`, tablet portrait) |

## Known Open Items (Tracked for `v1.1.1`)
1. **France (`fr-FR`) speech synthesis silence in Chrome:** `Thomas`, `Amélie`, and `Jacques` all synthesize audio via macOS `say` directly, and `rankVoicesForLang()` + synchronous `synth.speak()` + error fallback chain are in place, but playback still did not fire for France during user live testing. Tracked to diagnose exact Chrome `utter.onerror` / voice URI behavior next.
2. **Remaining 7 Pixar-style country artworks:** `aus/food.jpg`, `bra/{culture,food,wildlife}.jpg`, and `fra/{culture,food,wildlife}.jpg` are pending image-model quota reset (`HTTP 429`). JSON entries currently omit missing paths so zero broken images appear.
3. **Device TTS voices:** Local macOS voices aren't bundled for `si-LK`, `my-MM`, `fa-AF`/`fa-IR`, or `ur-PK`; those safely speak romanized text until pre-recorded or neural audio clips are evaluated.
