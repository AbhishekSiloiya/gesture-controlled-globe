import { cameraFrame, loadHandLandmarker } from './camera.mjs';
import { GlobeController } from './gestures.mjs';
import { GlobeRenderer, loadGlobeTexture } from './renderer.mjs';
import { replayFrame } from './replay.mjs';

const [canvas, video, mode, feedback, replay, camera, reset, tracking] =
  ['globe', 'video', 'mode', 'feedback', 'replay', 'camera', 'reset', 'tracking']
    .map((id) => document.getElementById(id));
const stage = canvas.parentElement;
const controller = new GlobeController();
const emptyFrame = { timestampMs: 0, width: 1280, height: 720, hands: [] };
const previewState = { ...controller.state, visible: true, diameter: 0.72, yaw: 0.15 };
const instructions = {
  waiting: 'Bring two pinches together.',
  armed: 'Pull the pinches apart to summon Earth.',
  resizing: 'Move both pinches together to translate. Change the gap to resize.',
  spinning: 'Swipe left with two fingers to set the spin speed.',
  coasting: 'Earth is coasting. Use two pinches to catch it.',
  resting: 'Pinch with both hands to move Earth again.',
};

let renderer;
let stream;
let landmarker;
let source = 'preview';
let generation = 0;
let animation = 0;
let startedAt = 0;
let lastVideoTime = -1;
let latestFrame = emptyFrame;
let feedbackText = '';

function draw() {
  renderer?.render(latestFrame, source === 'preview' ? previewState : controller.state, tracking.checked);
}

function status(message) {
  if (feedbackText !== message) {
    feedbackText = message;
    feedback.textContent = message;
  }
}

function changeSource(next) {
  generation += 1;
  cancelAnimationFrame(animation);
  source = next;
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  if (landmarker) landmarker.close();
  landmarker = undefined;
  video.srcObject = null;
  video.hidden = true;
  stage.style.removeProperty('aspect-ratio');
  camera.textContent = next === 'camera' || next === 'loading' ? 'Stop camera' : 'Start camera';
  controller.reset();
  latestFrame = emptyFrame;
  draw();
  return generation;
}

function showPreview(message = 'Choose replay or enable your camera.') {
  changeSource('preview');
  mode.textContent = 'Preview';
  status(message);
}

function replayLoop(now) {
  const elapsed = Math.min(now - startedAt, 7900);
  latestFrame = replayFrame(elapsed);
  const state = controller.step(latestFrame);
  mode.textContent = 'Replay · ' + state.mode;
  status(latestFrame.hint);
  draw();
  if (elapsed < 7900) animation = requestAnimationFrame(replayLoop);
}

function liveLoop(now) {
  try {
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      latestFrame = cameraFrame(landmarker.detectForVideo(video, now), video.videoWidth, video.videoHeight, now);
      const state = controller.step(latestFrame);
      mode.textContent = 'Camera · ' + state.mode;
      status(latestFrame.hands.length === 0 && state.mode === 'waiting'
        ? 'Show both hands to the camera.' : instructions[state.mode]);
      draw();
    }
    animation = requestAnimationFrame(liveLoop);
  } catch (error) {
    showPreview('Tracking stopped. ' + error.message);
  }
}

replay.addEventListener('click', () => {
  changeSource('replay');
  startedAt = performance.now();
  animation = requestAnimationFrame(replayLoop);
});

camera.addEventListener('click', async () => {
  if (source === 'camera' || source === 'loading') {
    showPreview('Camera stopped.');
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    showPreview('Camera access requires localhost or HTTPS. Replay is available here.');
    return;
  }
  const attempt = changeSource('loading');
  mode.textContent = 'Connecting camera';
  status('Allow camera access, then wait for the tracking model to load.');
  try {
    const opened = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    if (attempt !== generation) {
      opened.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = opened;
    const model = await loadHandLandmarker();
    if (attempt !== generation) {
      model.close();
      return;
    }
    landmarker = model;
    video.srcObject = stream;
    await video.play();
    if (attempt !== generation) return;
    video.hidden = false;
    stage.style.aspectRatio = video.videoWidth + ' / ' + video.videoHeight;
    source = 'camera';
    mode.textContent = 'Camera';
    lastVideoTime = -1;
    animation = requestAnimationFrame(liveLoop);
  } catch (error) {
    if (attempt === generation) showPreview('Camera could not start. ' + error.message);
  }
});

reset.addEventListener('click', () => {
  if (source === 'camera') {
    controller.reset();
    draw();
  } else {
    showPreview();
  }
});
tracking.addEventListener('change', draw);
new ResizeObserver(draw).observe(stage);
window.addEventListener('pagehide', () => changeSource('preview'));

try {
  const texture = await loadGlobeTexture(new URL('../assets/earth.jpg', import.meta.url));
  renderer = new GlobeRenderer(canvas, texture);
  [replay, camera, reset].forEach((button) => { button.disabled = false; });
  showPreview();
} catch (error) {
  status('Could not load the Earth texture. ' + error.message);
}
