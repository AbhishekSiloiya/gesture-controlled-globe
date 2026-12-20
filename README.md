# Gesture Globe

An executable prototype for the webcam-controlled Earth in Chris Oh's reel. This project uses a browser camera, MediaPipe and a locally rendered, shaded 3D globe. The camera-free replay runs through the same gesture controller using synthetic landmarks. [Reference reel](https://www.instagram.com/reel/DgeOqvHK7aJ/) · [Reference implementation](https://github.com/chrisoh-zip/3d-globe)

## Run

1. Download the versioned ZIP from the project folder in Drive and extract it.
2. Open a terminal in the extracted `gesture-controlled-globe` folder and start the local server.

   macOS or Linux

   ```sh
   python3 -m http.server 8000 --bind 127.0.0.1
   ```

   Windows PowerShell

   ```powershell
   py -3 -m http.server 8000 --bind 127.0.0.1
   ```

3. Open [localhost:8000](http://127.0.0.1:8000/) in Chrome or Edge. Click **Play replay** for an eight-second camera-free demonstration. Use **Start camera** for live tracking and allow browser camera access. The live mode downloads the pinned MediaPipe module, WebAssembly and model. The Earth image and replay are bundled.
4. When finished, choose **Stop camera**. Stop the local server with **Ctrl+C**.

The Drive folder stores the source package and operating documents. The extracted project runs from localhost on a laptop. All frame processing happens in the browser. The app has no microphone input, recording, upload or backend.

## Input flow

```mermaid
flowchart TD
    cam["Webcam frame"] --> model["MediaPipe hand landmarks"]
    replay["Synthetic replay"] --> frame["Frame contract"]
    model --> frame
    config["Gesture settings"] --> logic["Gesture controller"]
    frame --> logic
    logic --> overlay["Globe and skeleton overlay"]
    texture["Earth texture"] --> overlay
```

See [INPUTS.md](./INPUTS.md) for the input contract, dependencies, configuration and validation.

## Verify

Run `npm test` with Node.js 20+ to check the gesture engine and camera input mapping. No npm install is needed for these tests. Then select **Play replay** and check summon, resize, spin, coast and catch in that order. For the live acceptance run, stand in even light with both hands fully in frame, repeat the same sequence, then select **Stop camera** and check that the camera indicator turns off.

If the replay works and the live mode fails, check browser camera permission and access to the MediaPipe URLs in the input register. If the globe fails to summon, enable **Show tracking** and confirm that both rings appear when you pinch. The default close-then-apart gesture uses distance scaled to frame height.

## GitHub handoff

Drive is the project workspace and versioned download location. After connecting a repository, use GitHub as the code source of truth and publish tested ZIP snapshots to Drive. Keep local recordings and credentials outside Git.

Create an empty private repository in the intended GitHub account or organisation. In the extracted project folder, replace `<repository-url>` with its actual HTTPS or SSH URL before running these commands.

```sh
git init -b main
git add .
git diff --cached --check
git commit -m "Initial Gesture Globe prototype"
git remote add origin <repository-url>
git push -u origin main
```

The ZIP contains the full source tree and `.gitignore`. Review the first commit before pushing. For subsequent releases, tag the tested commit, export a ZIP and use the tag in the filename.

```sh
git tag v0.1.0
git push origin v0.1.0
git archive --format=zip --prefix=gesture-controlled-globe/ --output=gesture-controlled-globe-v0.1.0.zip v0.1.0
```

## Project files

| Path | Purpose |
| --- | --- |
| `index.html`, `styles.css` | Browser controls, status and camera stage |
| `config.mjs` | Gesture tuning and smoothing |
| `src/camera.mjs` | MediaPipe loading and mirrored frame mapping |
| `src/gestures.mjs` | Shared controller for camera and replay |
| `src/renderer.mjs` | Orthographic sphere projection and hand overlay |
| `src/replay.mjs` | Synthetic sample frames for the no-camera demo |
| `src/app.mjs` | App startup, frame loops and camera shutdown |
| `assets/earth.jpg` | 2048 × 1024 Earth texture |
| `tests/gestures.test.mjs` | Automated controller and input tests |
