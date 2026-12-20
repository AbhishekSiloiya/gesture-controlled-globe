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
const feedback = el('feedback');
const hoverReadout = el('hover-readout');
const gestureToolbar = el('gesture-toolbar');
const profileName = el('profile-name');
const calOverlay = el('calibration-overlay');
const calHint = el('cal-hint');
const calProgressFill = el('cal-progress-fill');
const calProgressBar = calOverlay.querySelector('.cal-progress');
const airCursorEl = el('air-cursor');
const airCursorLabel = el('air-cursor-label');

const modeExploreBtn = el('mode-explore');
const modeAirBtn = el('mode-air');
const stylePointBtn = el('style-point');
const styleSpinBtn = el('style-spin');
const replayBtn = el('replay');
const cameraBtn = el('camera');
const recenterBtn = el('recenter');
const fullscreenBtn = el('fullscreen');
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
  armed: 'Pull pinches apart to summon Earth.',
  resizing: 'Move both pinches to resize & reposition Earth.',
  spinning: 'Swipe left with two fingers to spin faster.',
  coasting: 'Coasting — pinch with both hands to catch.',
  resting: 'Pinch both hands to resize, or hold one pinch + two fingers to spin.',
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
  y: 0.49,
  diameter: 0.72,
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
let hoveredUiEl = null;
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

function setHoverPill(text) {
  hoverReadout.textContent = text;
  hoverReadout.hidden = !text;
}

function setAirHoverElement(nextEl) {
  if (hoveredUiEl === nextEl) return;
  if (hoveredUiEl) hoveredUiEl.classList.remove('air-hover');
  hoveredUiEl = nextEl;
  if (hoveredUiEl) hoveredUiEl.classList.add('air-hover');
}

function hideAirCursor() {
  airCursorEl.hidden = true;
  airCursorLabel.hidden = true;
  setAirHoverElement(null);
}

function updateAirCursorUI(cursor, hint = '') {
  if (!cursor || !cursor.visible) {
    hideAirCursor();
    return;
  }
  const vx = cursor.x * window.innerWidth;
  const vy = cursor.y * window.innerHeight;
  airCursorEl.hidden = false;
  airCursorEl.style.transform = `translate3d(${vx}px, ${vy}px, 0)`;
  airCursorEl.classList.toggle('pinching', Boolean(cursor.pinching));
  if (hint) {
    airCursorLabel.textContent = hint;
    airCursorLabel.hidden = false;
  } else {
    airCursorLabel.hidden = true;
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
  for (const [btn, isActive] of [
    [modeExploreBtn, activeMode === 'explore'],
    [modeAirBtn, isCameraMode],
    [replayBtn, activeMode === 'replay'],
  ]) {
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
  return activeMode === 'classic' || activeMode === 'replay'
    ? classicController.state
    : exploreState;
}

function draw() {
  if (!renderer) return;
  const elapsed = (performance.now() - pulseStart) / 1000;
  const baseState = currentGlobeState();
  const state = calibrating ? { ...baseState, visible: false, pinches: [] } : baseState;
  const showTracking = calibrating || activeMode !== 'explore';
  renderer.render(latestFrame, state, showTracking, {
    selectedRegionId: calibrating ? null : selectedRegionId,
    hoveredRegionId: calibrating ? null : hoveredRegionId,
    markers: calibrating ? [] : getMarkersForSelection(),
    activeMarkerId: calibrating ? null : activeFactId,
    labels: calibrating ? [] : labels,
    pulse: elapsed,
    showStars: !cameraActive && (activeMode === 'explore' || activeMode === 'replay'),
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
    if (keepGoing && activeMode === 'explore') loopRaf = requestAnimationFrame(tick);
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
      btn.className = 'chip-btn';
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
    setStatus(`${record.name}: ${record.title}`);
  } else {
    activeFactId = null;
    panelTitle.textContent = 'Coming in Milestone 2';
    panelHook.textContent = `${featureProps.name} is selectable on the globe! Its five sourced discovery facts are coming next after testing Oceania.`;
    panelBody.hidden = true;
    if (shouldCenter && featureProps.center) {
      animateToLatLon(featureProps.center[1], featureProps.center[0]);
    }
    setStatus(`${featureProps.name} selected — full facts arrive in Milestone 2.`);
  }
  draw();
}

function closePanel() {
  panel.hidden = true;
  activeFactId = null;
  selectedRegionId = null;
  for (const btn of regionButtons) btn.classList.remove('selected');
  setStatus('Drag or pinch to turn Earth · Tap a region to explore.');
  draw();
}

function canvasPointToLatLon(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  return screenToLatLon(
    (clientX - rect.left) * ratio,
    (clientY - rect.top) * ratio,
    canvas.width,
    canvas.height,
    exploreState,
  );
}

function normalizedPointToLatLon(nx, ny) {
  if (!canvas.width || !canvas.height) return null;
  return screenToLatLon(nx * canvas.width, ny * canvas.height, canvas.width, canvas.height, exploreState);
}

function findInteractiveAtViewport(vx, vy) {
  // air-cursor has pointer-events: none so elementFromPoint sees right through it.
  const hit = document.elementFromPoint(vx, vy);
  return hit?.closest('button:not(:disabled), a[href]') ?? null;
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
  latestFrame = emptyFrame;
  hideAirCursor();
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
  hideAirCursor();
  setStatus('Map your hands — keep them clearly visible.');
  updateModeButtons();
  updateCalibrationUI({
    step: 'open',
    progress: 0,
    hint: 'Step 1 of 3: Hold your open hand in view so tracking adapts to your hand size.',
  });
  draw();
}

function closeCalibration(message = null) {
  calibrating = false;
  calOverlay.hidden = true;
  updateModeButtons();
  if (message) setStatus(message);
  draw();
}

function replayLoop(now) {
  const elapsed = Math.min(now - startedAt, 7900);
  latestFrame = replayFrame(elapsed);
  classicController.step(latestFrame);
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
          closeCalibration(`Mapped (${activeCalibration.label}) · Point to click UI or turn Earth!`);
        }
        draw();
      } else if (activeMode === 'air') {
        const res = airController.step(latestFrame);
        exploreState.pinches = res.pinches;

        // Check if the hand cursor is pointing at ANY interactive button/tab/link on screen.
        let uiTarget = null;
        if (res.cursor.visible && res.mode !== 'zooming' && res.mode !== 'rotating') {
          uiTarget = findInteractiveAtViewport(
            res.cursor.x * window.innerWidth,
            res.cursor.y * window.innerHeight,
          );
        }
        setAirHoverElement(uiTarget);

        // Only rotate Earth when NOT aiming at a UI button.
        if (res.rotate && !uiTarget) {
          exploreState.yaw = wrapYaw(exploreState.yaw + res.rotate.dx * 3.4);
          exploreState.pitch = clamp(exploreState.pitch + res.rotate.dy * 2.6, MIN_PITCH, MAX_PITCH);
        }

        // Two-hand pinch -> smooth deep zoom (26% to 280%).
        if (res.zoomDelta) {
          exploreState.diameter = clamp(exploreState.diameter + res.zoomDelta * 2.4, 0.26, 2.80);
        }

        let cursorHint = '';
        if (res.mode === 'zooming') {
          hoveredRegionId = null;
          setHoverPill(`Zoom ${Math.round(exploreState.diameter * 100)}%`);
          cursorHint = 'Pull apart to zoom in';
        } else if (uiTarget) {
          hoveredRegionId = null;
          setHoverPill('');
          cursorHint = 'Quick pinch to click';
        } else if (res.cursor.visible) {
          const hit = normalizedPointToLatLon(res.cursor.x, res.cursor.y);
          const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
          hoveredRegionId = reg?.selectable ? reg.id : null;
          setHoverPill(reg ? reg.name : '');
          if (res.mode === 'rotating') cursorHint = 'Turning Earth…';
          else if (reg?.selectable) cursorHint = `${reg.name} · pinch to open`;
        } else {
          hoveredRegionId = null;
          setHoverPill('');
        }

        updateAirCursorUI(res.cursor, cursorHint);

        // Quick pinch clicks UI buttons OR selects the continent underneath.
        if (res.select) {
          const targetBtn = findInteractiveAtViewport(
            res.select.x * window.innerWidth,
            res.select.y * window.innerHeight,
          );
          if (targetBtn) {
            targetBtn.click();
          } else {
            const hit = normalizedPointToLatLon(res.select.x, res.select.y);
            const reg = hit ? findRegionAt(regionsGeoJson, hit.lat, hit.lon) : null;
            if (reg?.selectable) openRegionPanel(reg.id, false);
          }
        }

        setStatus(
          latestFrame.hands.length === 0
            ? 'Show one hand to control screen & globe · 2 hands pinch to zoom.'
            : 'Point at buttons or land · Quick pinch clicks · Pinch & move turns · 2-hand pinch zooms.',
        );
        draw();
      } else if (activeMode === 'classic') {
        hideAirCursor();
        const state = classicController.step(latestFrame);
        setStatus(classicInstructions[state.mode]);
        draw();
      }
    }
    loopRaf = requestAnimationFrame(cameraLoop);
  } catch (error) {
    stopCamera();
    setStatus(`Tracking stopped. ${error.message}`);
  }
}

async function startCamera() {
  if (cameraActive) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('Camera requires localhost or HTTPS. Explore & Replay work without a camera.');
    return;
  }
  const attempt = ++cameraGeneration;
  setStatus('Allow camera access, then wait for hand tracking to load…');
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
    if (!loadSavedCalibration()) openCalibration();
    else setStatus('Point to control buttons or Earth · 2-hand pinch to zoom.');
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
  setHoverPill('');
  hideAirCursor();

  if (next === 'explore') {
    setStatus('Drag to turn · Scroll/pinch to zoom · Tap a region to explore.');
    draw();
  } else if (next === 'replay') {
    classicController.reset();
    startedAt = performance.now();
    loopRaf = requestAnimationFrame(replayLoop);
  } else if (next === 'air') {
    airController.reset();
    setStatus('Point at buttons or land · Quick pinch clicks · Pinch & move turns · 2-hand pinch zooms.');
    if (cameraActive) loopRaf = requestAnimationFrame(cameraLoop);
    draw();
  } else if (next === 'classic') {
    classicController.showGlobe({ diameter: 0.74, yaw: exploreState.yaw });
    setStatus('Pinch both hands to resize & move · Hold one pinch + swipe left with two fingers to spin.');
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
    classicController.showGlobe({ diameter: 0.74, yaw: initialView.yaw });
  } else {
    exploreState.diameter = 0.72;
    exploreState.x = 0.5;
    exploreState.y = 0.49;
    airController.reset();
    animateToLatLon(-24, 145);
  }
  draw();
});

fullscreenBtn.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    // Ignore if blocked by browser policy.
  }
});
document.addEventListener('fullscreenchange', () => {
  fullscreenBtn.textContent = document.fullscreenElement ? '⤢' : '⛶';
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
  closeCalibration('Child hand preset active · Point to click UI or turn Earth.');
});
btnPresetDefault.addEventListener('click', () => {
  activeCalibration = CALIBRATION_PRESETS.default;
  saveCalibration(activeCalibration);
  updateProfileUI();
  closeCalibration('Standard hand preset active · Point to click UI or turn Earth.');
});
calSkipBtn.addEventListener('click', () => closeCalibration('Skipped mapping — tap "Map hands" anytime.'));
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
  setHoverPill(reg ? reg.name : '');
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
    if (reg?.selectable) openRegionPanel(reg.id, false);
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
  exploreState.diameter = clamp(exploreState.diameter * factor, 0.26, 2.80);
  draw();
}, { passive: false });

canvas.addEventListener('pointerleave', () => {
  if (pointerDown) return;
  hoveredRegionId = null;
  setHoverPill('');
  canvas.classList.remove('pointer-land');
  draw();
});

new ResizeObserver(draw).observe(stage);
window.addEventListener('pagehide', stopCamera);

// Boot with crisp 4K Earth texture (fallback to bundled 2K texture if needed)
async function loadBestTexture() {
  try {
    return await loadGlobeTexture(new URL('../assets/earth-4k.jpg', import.meta.url));
  } catch {
    return loadGlobeTexture(new URL('../assets/earth.jpg', import.meta.url));
  }
}

try {
  const [texture, geoRes, oceaniaRes] = await Promise.all([
    loadBestTexture(),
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
  renderer.setGeoJson(regionsGeoJson);
  updateProfileUI();
  updateModeButtons();
  [modeAirBtn, replayBtn].forEach((btn) => { btn.disabled = false; });
  setStatus('Drag to turn · Scroll/pinch to zoom · Tap a region to explore.');
  draw();
} catch (error) {
  setStatus(`Could not initialize Globe Explorer. ${error.message}`);
}
