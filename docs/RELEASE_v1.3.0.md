# Release Notes — `v1.3.0` (Rich Structured Copy & TV-Readable Typography)

**Date:** 2026-12-21  
**Branch:** `release/v1.3.0` → merged to `main`  
**Tag:** `v1.3.0`  
**Live HTTPS URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)

## Summary

`v1.3.0` upgrades the right-hand discovery panel copy across **all 177 countries × 5 tabs (885 records)** plus all **6 regional packs (30 records)** with **bigger, TV-readable typography** and **multi-aspect structured bullet points** (`highlights`) — highlighting regional diversity instead of single isolated facts.

## Key Changes

### Multi-Aspect Country Content (`data/discovery/`)
- **6 flagship packs (`IND`, `JPN`, `TUR`, `AUS`, `BRA`, `FRA`):** Hand-crafted multi-region highlights (e.g., **India · Food** covers *North India, South India, East & West,* and *Spice heritage*; **India · Wildlife** covers *Bengal tigers, Elephants & rhinos, Asiatic lions & snow leopards,* and *National bird*; **India · Language** covers *Hindi & English, diverse regional scripts,* and *everyday greetings*).
- **41 additional hand-crafted countries** inside `all-countries.json` (`FJI`, `CHN`, `USA`, `GBR`, `CAN`, `IDN`, `THA`, `KOR`, `NZL`, `DEU`, `ESP`, `ITA`, `GRC`, `EGY`, `KEN`, `ZAF`, `MEX`, `PER`, `ARG`, `NOR`, `ISL`, `LKA`, `NPL`, `RUS`, `VNM`, `PHL`, `MYS`, `PAK`, `BGD`, `SWE`, `FIN`, `CHE`, `NLD`, `MDG`, `CRI`, `COL`, `SAU`, `ARE`, `TZA`, `MAR`, `NGA`).
- **130 structured atlas countries** enriched from verified `mledoze/countries`, `country-extras.json`, and `countries.geojson` metadata — every tab now pairs a warmer lead sentence with **3 structured `{ label, detail }` bullets** (languages, greetings, capital/currency/neighbors, subregion food, coastal/inland habitats, latitude/hemisphere climate).
- **All 6 regional discovery packs** (`africa`, `asia`, `europe`, `north-america`, `south-america`, `oceania`) also upgraded with 3 structured bullets per tab.
- **Backward compatible:** Preserves every existing `fact.text`, `coordinates`, `sourceUrl`, and Pixar-style `image` field.

### Bigger Fonts & Bullet Card UI (`index.html`, `src/app.mjs`, `styles.css`)
- Added `<ul class="fact-highlights" id="fact-highlights">` rendered safely via `textContent`.
- **Bigger fonts:** Lead summary `.fact-text` bumped to **`1.05rem` bold** (`0.98rem` at 720p); bullet rows `.hl-body` at **`0.94rem`** (`0.9rem` at 720p); phrase tiles at **`0.95rem` / `0.78rem`**.
- Gently widened `.panel` (`550px` desktop / `530px` at 720p) with glowing topic-colored bullet dots for crisp scanning from across a living room.

## Verification & QE Report

- **Syntax checks:** `node --check` passed on `config.mjs` and all `src/*.mjs`.
- **Strict QE & unit tests:** `npm test` — **26 / 26 passed** (enforces `>= 3` unique, well-formed `highlights` bullets across all **885 country records** + **30 regional records**, plus India multi-region and Fiji spot checks).
- **Whitespace:** `git diff --check` clean.
- **Headless Chrome visual QA:** Verified `IND · Food` (`1440×900`, 4 bullets + Pixar art), `IND · Wildlife` (`1440×900`, 4 bullets + Pixar art), `IND · Language` (`1280×720`, 3 bullets + audio tiles via `▼ More`), and `FJI · Culture` (`1024×768`, 3 bullets, zero scroll).

## Open / Deferred Items

- **Carried forward:** Diagnose Chrome `fr-FR` silent TTS playback for France; generate remaining 7 Pixar-style artworks (`aus/food`, `bra/*`, `fra/*`) once quota resets; optional pre-recorded greeting audio clips (`si-LK`, `my-MM`, `fa-IR`, `ur-PK`).
