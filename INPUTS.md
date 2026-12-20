# Gesture Globe input register

## Inputs to prepare

| Input | Required for | Format / source | How to verify |
| --- | --- | --- | --- |
| Build reference | Design and acceptance | Chris Oh's Instagram reel, transcript and public source | Confirm close-then-apart summon and one-pinch plus two-finger spin before tuning. [Reference source](https://github.com/chrisoh-zip/3d-globe) |
| Camera feed | Live mode | One user-facing video stream via browser camera access. Preferred capture size 1280 × 720, with the actual dimensions read at runtime. | Camera preview appears mirrored. Both hands fit inside the frame in even light. |
| Hand Landmarker JavaScript and WASM | Live mode | Pinned MediaPipe Tasks Vision `0.10.21`. Loaded from jsDelivr on camera start. | Model initialises and live tracking status appears. [Module](https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs) · [WASM](https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm/) |
| Hand Landmarker model | Live mode | Google's pretrained float16 Hand Landmarker v1 bundle. Two-hand VIDEO detection. | Skeletons follow two hands independently. [Model](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) |
| Earth texture | Replay and live mode | `assets/earth.jpg`, 2048 × 1024 RGB JPEG. A 2:1 global map resampled from NASA's February Blue Marble: Next Generation base map. | Preview renders on load. Landmarks can move in front of the globe overlay. [NASA source](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/) |
| Gesture settings | Replay and live mode | `config.mjs`. Pinch thresholds, summon distance, scale, smoothing, swipe gain, speed limits and coast decay. | Tune one value at a time. Replay and `npm test` should still pass. |
| Synthetic replay | Replay and tests | `src/replay.mjs` generates frame samples with the same shape as the live adapter. | A full run demonstrates summon, resize, swipe, release and catch without sensor input. |
| Acceptance environment | First live run | Laptop, recent desktop Chrome or Edge, localhost or HTTPS, a webcam and camera permission. | Record OS, browser, camera and pass/fail. Frames are processed locally. |

## Runtime frame contract

| Field | Type and units | Meaning |
| --- | --- | --- |
| `timestampMs` | Number in milliseconds, strictly increasing within a run | Clock for velocity, smoothing, gesture grace and coasting |
| `width`, `height` | Positive numbers in source pixels | Frame aspect ratio. The controller uses `x × width / height` for aspect-corrected distance and velocity. |
| `hands` | Array of zero, one or two objects | Each has distinct `id` and an ordered `landmarks` array of 21 points. Empty array means tracking returned no hands. |
| `landmarks[n]` | Object with `x`, `y`, `z` | Mirrored, normalised image position. X increases to the right and Y downward. Z is supplied by the detector for diagnostics. Gesture rules use X and Y. |
| Controller output | `visible`, `mode`, `x`, `y`, `diameter`, `yaw`, `speed`, `pinches` | Position is normalised to frame width/height, diameter to frame height, yaw in radians and speed in radians per second. |

The camera adapter mirrors landmark X once to match the mirrored preview. MediaPipe provides the 21 ordered hand landmarks. The controller uses wrist **0**, thumb tip **4**, index middle joint **6**, index tip **8**, middle-finger base **9**, middle-finger middle joint **10**, and middle fingertip **12**. [MediaPipe landmark specification](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web)

## Defaults to calibrate

| Control | Default |
| --- | --- |
| Pinch | Engage when thumb-to-index gap divided by palm size drops below 0.35. Keep it engaged below 0.50. |
| Summon | Close both pinch centres within 0.18 frame heights, then pull them more than 0.25 frame heights apart. |
| Resize | Centre at the midpoint of both pinches. Target diameter is 0.85 times their separation, clamped to 0.10–0.85 frame heights. |
| Spin and release | One pinch plus two raised fingers. Use leftward fingertip motion to set speed, capped at 9 rad/s. The default held spin is 1.2 rad/s. Release begins exponential coasting with a low-speed cutoff. The raised-finger pose has a 200 ms dropout allowance if the same pinch stays held. |

## First-run record

| Check | Result to record |
| --- | --- |
| Replay | Summon, resize, spin, coast and catch visible |
| Live tracking | Camera and browser, both hands detected, sufficient light |
| Gesture repeatability | Successful sequences out of three. Record any missed pinch, false summon, spin miss or drop. |
| Cleanup | Browser camera indicator clears after Stop camera |
| Version | ZIP filename or Git commit |
