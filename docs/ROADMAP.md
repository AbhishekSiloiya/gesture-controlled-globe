# Roadmap & Phase Sync

This file tracks every phase of **Gesture Globe** and is kept in sync between GitHub (`AbhishekSiloiya/gesture-controlled-globe`) and the Google Drive project folder.

## Dual-Sync Workflow (GitHub + Google Drive)
- **GitHub** (`Source/`): code source of truth, version history, tags, automated tests (`npm test`), and `docs/`.
- **Google Drive** (parent project folder): shared workspace, product brief, synced `README.md` / `ROADMAP.md`, and tagged ZIP snapshots after each milestone.
- **Rule:** Whenever code scope, architecture, or a phase changes, update `docs/ROADMAP.md` and `README.md` in Git, push to GitHub, and mirror the updated docs + snapshot ZIP into Google Drive.

## Phases

| Phase | Status | Tag / Snapshot | Scope & Deliverables |
| --- | --- | --- | --- |
| v0.1.0 · Gesture prototype | Done | `v0.1.0` | Orthographic Earth (NASA Blue Marble), two-hand summon/resize/spin/coast/catch, MediaPipe camera adapter, 8s synthetic replay, 8 unit tests. |
| v1.0 · Milestone 1 (Oceania + Calibration) | **Ready to test** | `v1.0.0-m1` | Full-screen WebGL 4K Earth (vivid lifted oceans, Fresnel halo, smooth Retina vector region outlines), Oceania discovery panel (5 sourced facts + reveal pins), Antarctica label, floating frosted HUD + region dock, **3-step hand calibration**, **full-screen Air Hand UI Controller** (point & pinch any button, tab, region chip, or globe continent; 2-hand pinch-to-zoom 26%–280%), `Two-Hand Spin` mode, native fullscreen toggle, 14 automated tests. |
| v1.0 · Milestone 2 (Six Regions) | Planned | `v1.0.0` | Add sourced discovery panels for Africa, Asia, Europe, North America, and South America, plus lead images with credits/licences and keyboard polish. |
| v1.1 · TV & Camera Pilot | Planned | `v1.1.0` | Test wired laptop→TV and tablet→TV setups, tune child/adult hand calibration thresholds from real sessions, hit ≥8/10 deliberate selections target. |
| Stage 2 · Air Guitar | Planned | TBD | Separate feature module reusing the calibrated camera adapter: 1 adjustable plucked string → 6 strings + chords → optional hum-and-suggest compose mode. |
