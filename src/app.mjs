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
const tracking = el('tracking');
const gestureToolbar = el('gesture-toolbar');
const profileName = el('profile-name');
const calOverlay = el('calibration-overlay');
const calHint = el('cal-hint');
const calProgressFill = el('cal-progress-fill');
const calProgressBar = calOverlay.querySelector('.cal-progress');

const modeExploreBtn = el('mode-explore');
const modeAirBtn = el('mode-air');
const modeClassicBtn = el('mode-classic');
const replayBtn = el('replay');
const cameraBtn = el('camera');
const resetBtn = el('reset');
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
  const mapping = [
    [modeExploreBtn, activeMode === 'explore'],
    [modeAirBtn, activeMode === 'air'],
    [modeClassicBtn, activeMode === 'classic'],
    [replayBtn, activeMode === 'replay'],
  ];
  for (const [btn, isActive] of mapping) {
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  }
  gestureToolbar.hidden = activeMode === 'explore';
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
  renderer.render(latestFrame, currentGlobeState(), tracking.checked && activeMode !== 'explore', {
    selectedRegionId,
    hoveredRegionId,
    markers: getMarkersForSelection(),
    activeMarkerId: activeFactId,
    labels,
    cursor: activeMode === 'air' ? latestCursor : null,
    pulse: elapsed,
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
  updateCalibrationUI({
    step: 'open',
    progress: 0,
    hint: 'Step 1 of 3: Hold your open hand still so we can measure your palm size.',
  });
}

function closeCalibration(message = null) {
  calibrating = false;
  calOverlay.hidden = true;
  if (message) setStatus(message);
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
        latestCursor = res.cursor;
        exploreState.pinches = res.pinches;
        if (res.rotate) {
          exploreState.yaw = wrapYaw(exploreState.yaw - res.rotate.dx * 3.8);
          exploreState.pitch = clamp(exploreState.pitch - res.rotate.dy * 2.8, MIN_PITCH, MAX_PITCH);
        }
        if (res.cursor.visible) {
          const hit = normalizedPointToLatLon(res.cursor.x, res.cursor.y);
          const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
          hoveredRegionId = reg?.selectable ? reg.id : null;
          hoverReadout.textContent = reg ? reg.name : '';
        } else {
          hoveredRegionId = null;
          hoverReadout.textContent = '';
        }
        if (res.select) {
          const hit = normalizedPointToLatLon(res.select.x, res.select.y);
          const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
          if (reg?.selectable) openRegionPanel(reg.id, false);
        }
        modeBadge.textContent = `Air Explorer · ${res.mode}`;
        setStatus(
          latestFrame.hands.length === 0
            ? 'Show one hand to move the air cursor.'
            : 'Point to aim, pinch & drag to rotate, release a still pinch to select.',
        );
        draw();
      } else if (activeMode === 'classic') {
        const state = classicController.step(latestFrame);
        modeBadge.textContent = `Classic · ${state.mode}`;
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
    modeBadge.textContent = cameraActive ? 'Air Explorer · ready' : 'Air Explorer · start camera';
    setStatus('Map your hands for best fit, then point & pinch to explore.');
    if (cameraActive) loopRaf = requestAnimationFrame(cameraLoop);
    draw();
  } else if (next === 'classic') {
    classicController.reset();
    modeBadge.textContent = cameraActive ? 'Classic · waiting' : 'Classic · start camera';
    setStatus('Start camera to summon, resize and spin Earth with two hands.');
    if (cameraActive) loopRaf = requestAnimationFrame(cameraLoop);
    draw();
  }
  updateModeButtons();
}

// Event wiring
modeExploreBtn.addEventListener('click', () => switchMode('explore'));
modeAirBtn.addEventListener('click', () => switchMode('air'));
modeClassicBtn.addEventListener('click', () => switchMode('classic'));
replayBtn.addEventListener('click', () => switchMode('replay'));

cameraBtn.addEventListener('click', () => {
  if (cameraActive) {
    stopCamera();
    closeCalibration();
    setStatus('Camera stopped.');
    draw();
  } else {
    startCamera();
  }
});

resetBtn.addEventListener('click', () => {
  if (activeMode === 'classic' || activeMode === 'replay') {
    classicController.reset();
  } else {
    airController.reset();
    animateToLatLon(-24, 145);
  }
  draw();
});

recenterBtn.addEventListener('click', () => {
  if (activeMode === 'explore' || activeMode === 'air') {
    animateToLatLon(-24, 145);
  }
});

btnCalibrate.addEventListener('click', () => {
  if (!cameraActive) startCamera().then(() => { if (cameraActive) openCalibration(); });
  else openCalibration();
});
btnPresetChild.addEventListener('click', () => {
  activeCalibration = CALIBRATION_PRESETS.child;
  saveCalibration(activeCalibration);
  updateProfileUI();
  setStatus('Using smaller-hand preset (gentler pinch & shorter summon span).');
});
btnPresetDefault.addEventListener('click', () => {
  activeCalibration = CALIBRATION_PRESETS.default;
  saveCalibration(activeCalibration);
  updateProfileUI();
  setStatus('Using standard hand preset.');
});
calSkipBtn.addEventListener('click', () => closeCalibration('Calibration skipped — you can map your hands anytime.'));
calRestartBtn.addEventListener('click', () => openCalibration());

tracking.addEventListener('change', draw);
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
  [modeAirBtn, modeClassicBtn, replayBtn].forEach((btn) => { btn.disabled = false; });
  setStatus('Drag to rotate Earth, or tap Oceania (or any region button) to explore.');
  draw();
} catch (error) {
  setStatus(`Could not initialize Globe Explorer. ${error.message}`);
}
