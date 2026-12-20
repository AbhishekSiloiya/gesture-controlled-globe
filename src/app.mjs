import {
  buildCalibratedSettings,
  CALIBRATION_PRESETS,
  HandCalibrator,
  loadSavedCalibration,
  saveCalibration,
} from './calibration.mjs';
import { cameraFrame, loadHandLandmarker } from './camera.mjs';
import { AirExploreController, GlobeController } from './gestures.mjs';
import {
  clamp,
  MAX_PITCH,
  MIN_PITCH,
  orientationForLatLon,
  screenToLatLon,
  shortestYawDelta,
  wrapYaw,
} from './projection.mjs';
import { buildRegionMask, findRegionAt, getRegionById } from './regions.mjs';
import { GlobeRenderer, loadGlobeTexture } from './renderer.mjs';
import { replayFrame } from './replay.mjs';

const el = (id) => document.getElementById(id);
const canvas = el('globe');
const video = el('video');
const stage = el('stage');
const workspace = el('workspace');
const modeBadge = el('mode-badge');
const feedback = el('feedback');
const hoverReadout = el('hover-readout');
const gestureToolbar = el('gesture-toolbar');
const profileName = el('profile-name');
const calOverlay = el('calibration-overlay');
const calHint = el('cal-hint');
const calProgressFill = el('cal-progress-fill');
const calProgressBar = calOverlay.querySelector('.cal-progress');

const modeExploreBtn = el('mode-explore');
const modeAirBtn = el('mode-air');
const stylePointBtn = el('style-point');
const styleSpinBtn = el('style-spin');
const replayBtn = el('replay');
const cameraBtn = el('camera');
const recenterBtn = el('recenter');
const btnCalibrate = el('btn-calibrate');
const btnPresetChild = el('btn-preset-child');
const btnPresetDefault = el('btn-preset-default');
const calSkipBtn = el('cal-skip');
const calRestartBtn = el('cal-restart');

const panel = el('panel');
const panelRegion = el('panel-region');
const panelTitle = el('panel-title');
const panelHook = el('panel-hook');
const panelBody = el('panel-body');
const panelClose = el('panel-close');
const topicTabs = el('topic-tabs');
const factTopic = el('fact-topic');
const factPlace = el('fact-place');
const factText = el('fact-text');
const factSource = el('fact-source');
const revealPrompt = el('reveal-prompt');
const revealActions = el('reveal-actions');
const regionButtons = [...document.querySelectorAll('.region-btn')];

const emptyFrame = { timestampMs: 0, width: 1280, height: 720, hands: [] };
const classicInstructions = {
  waiting: 'Bring two pinches together.',
  armed: 'Pull the pinches apart to summon Earth.',
  resizing: 'Move both pinches together to translate. Change the gap to resize.',
  spinning: 'Swipe left with two fingers to set the spin speed.',
  coasting: 'Earth is coasting. Use two pinches to catch it.',
  resting: 'Pinch with both hands to move Earth again.',
};
const labels = [{ text: 'Antarctica', lat: -80, lon: 0 }];

let activeCalibration = loadSavedCalibration() ?? CALIBRATION_PRESETS.default;
const classicController = new GlobeController(buildCalibratedSettings(activeCalibration));
const airController = new AirExploreController(buildCalibratedSettings(activeCalibration));
const calibrator = new HandCalibrator();

const initialView = orientationForLatLon(-24, 145);
const exploreState = {
  visible: true,
  x: 0.5,
  y: 0.5,
  diameter: 0.80,
  yaw: initialView.yaw,
  pitch: initialView.pitch,
  pinches: [],
};

let renderer;
let regionsGeoJson = null;
let discoveryById = new Map();
let activeMode = 'explore'; // 'explore' | 'air' | 'classic' | 'replay'
let selectedRegionId = null;
let hoveredRegionId = null;
let activeFactId = null;
let animatingView = null;
let pulseStart = performance.now();

let stream;
let landmarker;
let cameraActive = false;
let cameraGeneration = 0;
let loopRaf = 0;
let startedAt = 0;
let lastVideoTime = -1;
let latestFrame = emptyFrame;
let latestCursor = null;
let calibrating = false;
let statusMessage = '';

// Pointer drag state for Explore mode
let pointerDown = false;
let pointerId = null;
let pointerStart = null;
let pointerLast = null;
let pointerDragged = false;

function setStatus(message) {
  if (statusMessage !== message) {
    statusMessage = message;
    feedback.textContent = message;
  }
}

function updateProfileUI() {
  profileName.textContent = activeCalibration?.label ?? 'Standard hand';
  const cfg = buildCalibratedSettings(activeCalibration);
  classicController.setConfig(cfg);
  airController.setConfig(cfg);
}

function updateModeButtons() {
  const isCameraMode = activeMode === 'air' || activeMode === 'classic';
  const mapping = [
    [modeExploreBtn, activeMode === 'explore'],
    [modeAirBtn, isCameraMode],
    [replayBtn, activeMode === 'replay'],
  ];
  for (const [btn, isActive] of mapping) {
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  }
  stylePointBtn.classList.toggle('active', activeMode === 'air');
  stylePointBtn.setAttribute('aria-pressed', String(activeMode === 'air'));
  styleSpinBtn.classList.toggle('active', activeMode === 'classic');
  styleSpinBtn.setAttribute('aria-pressed', String(activeMode === 'classic'));

  gestureToolbar.hidden = !isCameraMode;
  recenterBtn.hidden = calibrating;
  cameraBtn.textContent = cameraActive ? 'Stop camera' : 'Start camera';
}

function getMarkersForSelection() {
  const record = selectedRegionId ? discoveryById.get(selectedRegionId) : null;
  if (!record?.facts) return [];
  return record.facts.map((fact) => ({
    id: fact.id,
    lon: fact.coordinates[0],
    lat: fact.coordinates[1],
    label: fact.placeName,
  }));
}

function currentGlobeState() {
  if (activeMode === 'classic' || activeMode === 'replay') {
    return classicController.state;
  }
  return exploreState;
}

function draw() {
  if (!renderer) return;
  const elapsed = (performance.now() - pulseStart) / 1000;
  const baseState = currentGlobeState();
  // While calibrating hands, hide the globe so the webcam & hand skeleton are 100% visible.
  const state = calibrating ? { ...baseState, visible: false, pinches: [] } : baseState;
  const showTracking = calibrating || activeMode !== 'explore';
  renderer.render(latestFrame, state, showTracking, {
    selectedRegionId: calibrating ? null : selectedRegionId,
    hoveredRegionId: calibrating ? null : hoveredRegionId,
    markers: calibrating ? [] : getMarkersForSelection(),
    activeMarkerId: calibrating ? null : activeFactId,
    labels: calibrating ? [] : labels,
    cursor: activeMode === 'air' && !calibrating ? latestCursor : null,
    pulse: elapsed,
    showStars: activeMode === 'explore' || activeMode === 'replay',
  });
}

function animateToLatLon(lat, lon, durationMs = 520) {
  const target = orientationForLatLon(lat, lon);
  animatingView = {
    startYaw: exploreState.yaw,
    deltaYaw: shortestYawDelta(exploreState.yaw, target.yaw),
    startPitch: exploreState.pitch,
    targetPitch: target.pitch,
    startedAt: performance.now(),
    durationMs,
  };
  ensureExploreRaf();
}

function ensureExploreRaf() {
  if (loopRaf || activeMode !== 'explore') return;
  const tick = (now) => {
    loopRaf = 0;
    let keepGoing = false;
    if (animatingView) {
      const t = Math.min(1, (now - animatingView.startedAt) / animatingView.durationMs);
      const eased = 1 - (1 - t) ** 3;
      exploreState.yaw = wrapYaw(animatingView.startYaw + animatingView.deltaYaw * eased);
      exploreState.pitch = animatingView.startPitch + (animatingView.targetPitch - animatingView.startPitch) * eased;
      if (t < 1) keepGoing = true;
      else animatingView = null;
    }
    if (activeFactId) keepGoing = true;
    draw();
    if (keepGoing && activeMode === 'explore') {
      loopRaf = requestAnimationFrame(tick);
    }
  };
  loopRaf = requestAnimationFrame(tick);
}

function renderFact(record, factId) {
  const fact = record.facts.find((f) => f.id === factId) ?? record.facts[0];
  if (!fact) return;
  activeFactId = fact.id;
  factTopic.textContent = fact.topic;
  factPlace.textContent = fact.placeName;
  factText.textContent = fact.text;
  factSource.textContent = `Source: ${fact.sourceLabel} ↗`;
  factSource.href = fact.sourceUrl;

  for (const tab of topicTabs.querySelectorAll('.topic-tab')) {
    const isActive = tab.dataset.factId === fact.id;
    tab.classList.toggle('active', isActive);
    tab.setAttribute('aria-selected', String(isActive));
  }
  draw();
  if (activeMode === 'explore') ensureExploreRaf();
}

function openRegionPanel(regionId, shouldCenter = false) {
  const featureProps = getRegionById(regionsGeoJson, regionId);
  if (!featureProps) return;
  selectedRegionId = regionId;
  for (const btn of regionButtons) {
    btn.classList.toggle('selected', btn.dataset.region === regionId);
  }

  const record = discoveryById.get(regionId);
  panelRegion.textContent = featureProps.name;
  panel.hidden = false;
  workspace.classList.add('has-panel');

  if (record) {
    panelTitle.textContent = record.title;
    panelHook.textContent = record.hook;
    panelBody.hidden = false;

    topicTabs.innerHTML = '';
    for (const fact of record.facts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'topic-tab';
      btn.dataset.factId = fact.id;
      btn.textContent = fact.topic;
      btn.addEventListener('click', () => {
        renderFact(record, fact.id);
        animateToLatLon(fact.coordinates[1], fact.coordinates[0]);
      });
      topicTabs.appendChild(btn);
    }

    revealPrompt.textContent = record.reveal.prompt;
    revealActions.innerHTML = '';
    for (const target of record.reveal.targets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'small-btn';
      btn.textContent = target.label;
      btn.addEventListener('click', () => {
        const fact = record.facts.find((f) => f.id === target.factId);
        if (!fact) return;
        renderFact(record, fact.id);
        animateToLatLon(fact.coordinates[1], fact.coordinates[0]);
      });
      revealActions.appendChild(btn);
    }

    renderFact(record, record.facts[0].id);
    if (shouldCenter) animateToLatLon(record.viewpoint.lat, record.viewpoint.lon);
    setStatus(`Exploring ${record.name}: ${record.title}. Close the panel to keep turning Earth.`);
  } else {
    activeFactId = null;
    panelTitle.textContent = 'Coming in Milestone 2';
    panelHook.textContent = `${featureProps.name} is selectable on the globe! Its five sourced discovery facts are planned next after testing Oceania.`;
    panelBody.hidden = true;
    if (shouldCenter && featureProps.center) {
      animateToLatLon(featureProps.center[1], featureProps.center[0]);
    }
    setStatus(`Selected ${featureProps.name}. Oceania has the full discovery panel in Milestone 1.`);
  }
  draw();
}

function closePanel() {
  panel.hidden = true;
  workspace.classList.remove('has-panel');
  activeFactId = null;
  selectedRegionId = null;
  for (const btn of regionButtons) btn.classList.remove('selected');
  setStatus('Drag to rotate Earth, or tap a continent to explore.');
  draw();
}

function canvasPointToLatLon(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const px = (clientX - rect.left) * ratio;
  const py = (clientY - rect.top) * ratio;
  return screenToLatLon(px, py, canvas.width, canvas.height, exploreState);
}

function normalizedPointToLatLon(nx, ny) {
  if (!canvas.width || !canvas.height) return null;
  return screenToLatLon(nx * canvas.width, ny * canvas.height, canvas.width, canvas.height, exploreState);
}

function stopCamera() {
  cameraGeneration += 1;
  cancelAnimationFrame(loopRaf);
  loopRaf = 0;
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  if (landmarker) landmarker.close();
  landmarker = undefined;
  cameraActive = false;
  video.srcObject = null;
  video.hidden = true;
  stage.style.removeProperty('aspect-ratio');
  latestFrame = emptyFrame;
  latestCursor = null;
  updateModeButtons();
}

function updateCalibrationUI(result) {
  calHint.textContent = result.hint;
  const pct = Math.round(result.progress * 100);
  calProgressFill.style.width = `${pct}%`;
  calProgressBar.setAttribute('aria-valuenow', String(pct));
  const order = ['open', 'pinch', 'span'];
  const currentIdx = order.indexOf(result.step);
  for (const node of calOverlay.querySelectorAll('.cal-step')) {
    const idx = order.indexOf(node.dataset.step);
    node.classList.toggle('done', result.step === 'done' || idx < currentIdx);
    node.classList.toggle('active', idx === currentIdx);
  }
}

function openCalibration() {
  calibrator.reset();
  calibrating = true;
  calOverlay.hidden = false;
  modeBadge.textContent = 'Mapping hands · show your hands clearly';
  updateModeButtons();
  updateCalibrationUI({
    step: 'open',
    progress: 0,
    hint: 'Step 1 of 3: Hold your open hand in view so we can measure your palm size.',
  });
  draw();
}

function closeCalibration(message = null) {
  calibrating = false;
  calOverlay.hidden = true;
  if (activeMode === 'air') {
    modeBadge.textContent = cameraActive ? 'Point & Select · ready' : 'Point & Select · start camera';
  } else if (activeMode === 'classic') {
    modeBadge.textContent = cameraActive ? 'Two-Hand Spin · waiting' : 'Two-Hand Spin · start camera';
  }
  updateModeButtons();
  if (message) setStatus(message);
  draw();
}

function replayLoop(now) {
  const elapsed = Math.min(now - startedAt, 7900);
  latestFrame = replayFrame(elapsed);
  const state = classicController.step(latestFrame);
  modeBadge.textContent = `Replay · ${state.mode}`;
  setStatus(latestFrame.hint);
  draw();
  if (elapsed < 7900 && activeMode === 'replay') {
    loopRaf = requestAnimationFrame(replayLoop);
  } else {
    loopRaf = 0;
  }
}

function cameraLoop(now) {
  if (!cameraActive) return;
  try {
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      latestFrame = cameraFrame(landmarker.detectForVideo(video, now), video.videoWidth, video.videoHeight, now);

      if (calibrating) {
        const result = calibrator.update(latestFrame);
        updateCalibrationUI(result);
        if (result.step === 'done' && result.profile) {
          activeCalibration = result.profile;
          saveCalibration(activeCalibration);
          updateProfileUI();
          closeCalibration(`Hands mapped (${activeCalibration.label})! Ready to use gestures.`);
        }
        draw();
      } else if (activeMode === 'air') {
        const res = airController.step(latestFrame);
        exploreState.pinches = res.pinches;

        // Natural grab direction (same as mouse/touch drag):
        // move hand right -> globe turns right; move hand down -> globe tilts down.
        if (res.rotate) {
          exploreState.yaw = wrapYaw(exploreState.yaw + res.rotate.dx * 3.4);
          exploreState.pitch = clamp(exploreState.pitch + res.rotate.dy * 2.6, MIN_PITCH, MAX_PITCH);
        }

        // Two-hand pinch -> generous smooth zoom in/out (28% to 260%)!
        if (res.zoomDelta) {
          exploreState.diameter = clamp(exploreState.diameter + res.zoomDelta * 2.2, 0.28, 2.60);
        }

        let cursorHint = '';
        if (res.mode === 'zooming') {
          hoveredRegionId = null;
          hoverReadout.textContent = `Zoom ${Math.round(exploreState.diameter * 100)}%`;
          cursorHint = 'Pull apart to zoom in · closer to zoom out';
        } else if (res.cursor.visible) {
          const hit = normalizedPointToLatLon(res.cursor.x, res.cursor.y);
          const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
          hoveredRegionId = reg?.selectable ? reg.id : null;
          hoverReadout.textContent = reg ? reg.name : '';
          if (res.mode === 'rotating') {
            cursorHint = 'Turning Earth…';
          } else if (reg?.selectable) {
            cursorHint = `${reg.name} · quick pinch to open`;
          } else if (reg) {
            cursorHint = reg.name;
          }
        } else {
          hoveredRegionId = null;
          hoverReadout.textContent = '';
        }

        latestCursor = { ...res.cursor, hint: cursorHint };

        if (res.select) {
          const hit = normalizedPointToLatLon(res.select.x, res.select.y);
          const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
          if (reg?.selectable) openRegionPanel(reg.id, false);
        }
        modeBadge.textContent = `Point & Select · ${res.mode}`;
        setStatus(
          latestFrame.hands.length === 0
            ? 'Show one hand to point, or pinch with both hands to zoom.'
            : 'Point to aim · Quick pinch to open · Pinch & move to turn · 2-hand pinch to zoom.',
        );
        draw();
      } else if (activeMode === 'classic') {
        const state = classicController.step(latestFrame);
        modeBadge.textContent = `Two-Hand Spin · ${state.mode}`;
        setStatus(
          latestFrame.hands.length === 0 && state.mode === 'waiting'
            ? 'Show both hands to the camera.'
            : classicInstructions[state.mode],
        );
        draw();
      }
    }
    loopRaf = requestAnimationFrame(cameraLoop);
  } catch (error) {
    stopCamera();
    modeBadge.textContent = 'Camera stopped';
    setStatus(`Tracking stopped. ${error.message}`);
  }
}

async function startCamera() {
  if (cameraActive) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('Camera access requires localhost or HTTPS. Replay and Explore work without a camera.');
    return;
  }
  const attempt = ++cameraGeneration;
  modeBadge.textContent = 'Connecting camera…';
  setStatus('Allow camera access, then wait for MediaPipe tracking to load.');
  try {
    const opened = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    if (attempt !== cameraGeneration) {
      opened.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = opened;
    const model = await loadHandLandmarker();
    if (attempt !== cameraGeneration) {
      model.close();
      return;
    }
    landmarker = model;
    video.srcObject = stream;
    await video.play();
    if (attempt !== cameraGeneration) return;
    video.hidden = false;
    cameraActive = true;
    lastVideoTime = -1;
    updateModeButtons();
    if (!loadSavedCalibration()) {
      openCalibration();
    }
    loopRaf = requestAnimationFrame(cameraLoop);
  } catch (error) {
    if (attempt === cameraGeneration) {
      stopCamera();
      setStatus(`Camera could not start. ${error.message}`);
    }
  }
}

function switchMode(next) {
  if (next !== 'air' && next !== 'classic') {
    stopCamera();
    closeCalibration();
  }
  cancelAnimationFrame(loopRaf);
  loopRaf = 0;
  activeMode = next;
  hoveredRegionId = null;
  hoverReadout.textContent = '';
  latestCursor = null;

  if (next === 'explore') {
    modeBadge.textContent = 'Explore · Drag to turn, tap land';
    setStatus('Drag to rotate Earth, or tap a continent to explore.');
    draw();
  } else if (next === 'replay') {
    classicController.reset();
    startedAt = performance.now();
    modeBadge.textContent = 'Replay · starting';
    loopRaf = requestAnimationFrame(replayLoop);
  } else if (next === 'air') {
    airController.reset();
    modeBadge.textContent = cameraActive ? 'Point & Select · ready' : 'Point & Select · starting camera';
    setStatus('Point with one finger to aim, pinch & drag to rotate, release to select.');
    if (cameraActive) loopRaf = requestAnimationFrame(cameraLoop);
    draw();
  } else if (next === 'classic') {
    classicController.showGlobe({ diameter: 0.78, yaw: exploreState.yaw });
    modeBadge.textContent = cameraActive ? 'Two-Hand Spin · ready' : 'Two-Hand Spin · starting camera';
    setStatus('Pinch both hands to resize & move; hold one pinch + swipe left with two fingers to spin.');
    if (cameraActive) loopRaf = requestAnimationFrame(cameraLoop);
    draw();
  }
  updateModeButtons();
}

// Event wiring
modeExploreBtn.addEventListener('click', () => switchMode('explore'));
modeAirBtn.addEventListener('click', () => {
  switchMode('air');
  if (!cameraActive) startCamera();
});
stylePointBtn.addEventListener('click', () => {
  switchMode('air');
  if (!cameraActive) startCamera();
});
styleSpinBtn.addEventListener('click', () => {
  switchMode('classic');
  if (!cameraActive) startCamera();
});
replayBtn.addEventListener('click', () => switchMode('replay'));

cameraBtn.addEventListener('click', () => {
  if (cameraActive) {
    stopCamera();
    closeCalibration('Camera stopped.');
    draw();
  } else {
    startCamera();
  }
});

recenterBtn.addEventListener('click', () => {
  closePanel();
  if (activeMode === 'classic') {
    classicController.showGlobe({ diameter: 0.78, yaw: initialView.yaw });
  } else {
    exploreState.diameter = 0.80;
    exploreState.x = 0.5;
    exploreState.y = 0.5;
    airController.reset();
    animateToLatLon(-24, 145);
  }
  draw();
});

btnCalibrate.addEventListener('click', () => {
  if (activeMode === 'explore' || activeMode === 'replay') switchMode('air');
  if (!cameraActive) startCamera().then(() => { if (cameraActive) openCalibration(); });
  else openCalibration();
});
btnPresetChild.addEventListener('click', () => {
  activeCalibration = CALIBRATION_PRESETS.child;
  saveCalibration(activeCalibration);
  updateProfileUI();
  closeCalibration('Using smaller hand size! Point to aim, pinch & drag to turn Earth.');
});
btnPresetDefault.addEventListener('click', () => {
  activeCalibration = CALIBRATION_PRESETS.default;
  saveCalibration(activeCalibration);
  updateProfileUI();
  closeCalibration('Using standard hand size! Point to aim, pinch & drag to turn Earth.');
});
calSkipBtn.addEventListener('click', () => closeCalibration('Skipped mapping — you can tap "Map hands" anytime.'));
calRestartBtn.addEventListener('click', () => openCalibration());

panelClose.addEventListener('click', closePanel);

for (const btn of regionButtons) {
  btn.addEventListener('click', () => {
    if (activeMode === 'classic' || activeMode === 'replay') switchMode('explore');
    openRegionPanel(btn.dataset.region, true);
  });
}

// Unified pointer events for Explore mode (mouse, trackpad, touch)
canvas.addEventListener('pointerdown', (e) => {
  if (activeMode !== 'explore' || !regionsGeoJson) return;
  animatingView = null;
  pointerDown = true;
  pointerId = e.pointerId;
  pointerStart = { x: e.clientX, y: e.clientY };
  pointerLast = { x: e.clientX, y: e.clientY };
  pointerDragged = false;
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (activeMode !== 'explore' || !regionsGeoJson) return;
  if (pointerDown && e.pointerId === pointerId) {
    const totalMove = Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y);
    if (totalMove > 6) pointerDragged = true;
    const dx = e.clientX - pointerLast.x;
    const dy = e.clientY - pointerLast.y;
    pointerLast = { x: e.clientX, y: e.clientY };
    if (pointerDragged) {
      canvas.classList.add('dragging');
      const rect = canvas.getBoundingClientRect();
      const scale = Math.max(180, rect.height * exploreState.diameter * 0.5);
      exploreState.yaw = wrapYaw(exploreState.yaw + dx / scale);
      exploreState.pitch = clamp(exploreState.pitch + dy / scale, MIN_PITCH, MAX_PITCH);
      draw();
    }
    return;
  }

  const hit = canvasPointToLatLon(e.clientX, e.clientY);
  const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
  const nextHover = reg?.selectable ? reg.id : null;
  hoverReadout.textContent = reg ? reg.name : '';
  canvas.classList.toggle('pointer-land', Boolean(reg?.selectable));
  if (nextHover !== hoveredRegionId) {
    hoveredRegionId = nextHover;
    draw();
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (!pointerDown || e.pointerId !== pointerId) return;
  const wasDrag = pointerDragged;
  pointerDown = false;
  pointerId = null;
  canvas.classList.remove('dragging');
  if (!wasDrag && activeMode === 'explore' && regionsGeoJson) {
    const hit = canvasPointToLatLon(e.clientX, e.clientY);
    const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
    if (reg?.selectable) {
      openRegionPanel(reg.id, false);
    }
  }
});

canvas.addEventListener('pointercancel', () => {
  pointerDown = false;
  pointerId = null;
  canvas.classList.remove('dragging');
});

canvas.addEventListener('wheel', (e) => {
  if (activeMode !== 'explore' || !regionsGeoJson) return;
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.12 : 0.89;
  exploreState.diameter = clamp(exploreState.diameter * factor, 0.28, 2.60);
  draw();
}, { passive: false });

canvas.addEventListener('pointerleave', () => {
  if (pointerDown) return;
  hoveredRegionId = null;
  hoverReadout.textContent = '';
  canvas.classList.remove('pointer-land');
  draw();
});

new ResizeObserver(draw).observe(stage);
window.addEventListener('pagehide', stopCamera);

// Boot
try {
  const [texture, geoRes, oceaniaRes] = await Promise.all([
    loadGlobeTexture(new URL('../assets/earth.jpg', import.meta.url)),
    fetch(new URL('../data/geography/regions.geojson', import.meta.url)),
    fetch(new URL('../data/discovery/regions/oceania.json', import.meta.url)),
  ]);
  if (!geoRes.ok) throw new Error('Could not load regions.geojson');
  if (!oceaniaRes.ok) throw new Error('Could not load oceania.json');
  regionsGeoJson = await geoRes.json();
  const oceania = await oceaniaRes.json();
  discoveryById.set(oceania.id, oceania);

  const regionMask = buildRegionMask(regionsGeoJson, 1024, 512);
  renderer = new GlobeRenderer(canvas, texture, regionMask);
  updateProfileUI();
  updateModeButtons();
  [modeAirBtn, replayBtn].forEach((btn) => { btn.disabled = false; });
  setStatus('Drag to rotate Earth, or tap Oceania (or any region button) to explore.');
  draw();
} catch (error) {
  setStatus(`Could not initialize Globe Explorer. ${error.message}`);
}
