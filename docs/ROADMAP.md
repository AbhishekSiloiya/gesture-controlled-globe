# Roadmap & Phase Sync

This file tracks every phase of **Gesture Globe** and is kept in sync between GitHub (`AbhishekSiloiya/gesture-controlled-globe`) and the Google Drive project folder.

- **Live HTTPS URL:** [https://abhisheksiloiya.github.io/gesture-controlled-globe/](https://abhisheksiloiya.github.io/gesture-controlled-globe/)
- **Key learnings & bug log:** [LEARNINGS.md](./LEARNINGS.md)
- **Original product brief:** [PRODUCT_BRIEF.md](./PRODUCT_BRIEF.md)

## Dual-Sync Workflow (GitHub + Google Drive)
- **GitHub** (`Source/`): code source of truth, version history, tags, automated tests (`npm test`), `docs/`, and live **GitHub Pages** deploy.
- **Google Drive** (parent project folder): shared workspace, mirrored `README.md`, `ROADMAP.md`, `LEARNINGS.md`, product brief, and milestone ZIP snapshots.
- **Rule:** Whenever scope, architecture, or a phase changes, update `docs/ROADMAP.md`, `docs/LEARNINGS.md`, and `README.md` in Git, push to GitHub, and mirror those docs into Google Drive.

## Completed Baseline

| Phase | Status | Tag / Snapshot | Scope & Deliverables |
| --- | --- | --- | --- |
| v0.1.0 · Gesture prototype | Done | `v0.1.0` | Orthographic Earth (2K NASA Blue Marble), two-hand gesture controller, MediaPipe camera adapter, 8s synthetic replay, 8 unit tests. |
| v1.0 · Milestone 1 (Baseline) | **Live** | `v1.0.0-m1.2` (`ea930d2`) | Full-screen WebGL **4K Earth** (vivid lifted oceans, Fresnel halo, smooth Retina vector borders), **177 selectable countries** (`countries.geojson`) with instant stats (`Region`, `Population`, `Code`), **Oceania** 5-fact discovery panel + reveal pins, streamlined **Explore \| Camera** modes, sleek visual gesture strip, **3-second circular dwell-to-click ring** over all UI buttons (plus instant pinch-click), 3-step **hand calibration**, deep zoom (`26%–280%`), public HTTPS GitHub Pages deploy, **15 automated tests**. |

## Next Proposed Phases

| Phase | Goal | Key Ideas |
| --- | --- | --- |
| **Phase 2A · All 6 Regions + Rich Country Stories** | Make every continent & popular country feel alive | Add curated 5-fact discovery panels for Africa, Asia, Europe, North America, and South America (30 sourced facts total); add capital cities, flags, pronunciation/fun facts, and **Wikimedia Commons** lead photos (with credits/licence manifest); add automated schema check across all 6 JSON files. |
| **Phase 2B · Visual Polish & Navigation** | Help kids find places effortlessly | Add crisp on-globe country/city labels that appear dynamically as you zoom in; subtle search / "Random country" surprise button; smooth **inertia/momentum** when dragging or releasing Earth; optional day/night or cloud toggle; subtle sound feedback on dwell click / region discovery (muted by default with an Enable Sound pill). |
| **Phase 2C · Guided Play & Family TV Pilot** | Turn exploration into playful learning | Short "Find the Country / Reef / Star Story" mini-quests (great for kids standing in front of a TV!); **multi-user hand profiles** (e.g. "Dad" vs "Child" saved side by side for 1-tap switching); **tablet/TV field test** targeting ≥8/10 deliberate selections with calibrated dwell timing (`1.5s / 2s / 3s` slider). |
| **Phase 3 · Air Guitar (Separate Module)** | Second hands-in-the-air experience | Reuse the calibrated camera adapter & dwell UI: prototype **1 adjustable Web Audio plucked string** → expand to **6 strings + chords** → optional local microphone **hum-and-suggest** mode. Keep as a separate route/folder so Globe Explorer stays fast and focused. |
