import {
  buildCalibratedSettings,
  CALIBRATION_PRESETS,
  HandCalibrator,
  loadSavedCalibration,
  saveCalibration,
} from './calibration.mjs';
import { cameraFrame, loadHandLandmarker } from './camera.mjs';
import { AirExploreController } from './gestures.mjs';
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

const DWELL_MS = 3000;
const DWELL_COOLDOWN_MS = 750;
const RING_CIRCUMFERENCE = 2 * Math.PI * 20; // r = 20 -> 125.66

const el = (id) => document.getElementById(id);
const canvas = el('globe');
const video = el('video');
const stage = el('stage');
const feedback = el('feedback');
const gestureStrip = el('gesture-strip');
const hoverReadout = el('hover-readout');
const gestureToolbar = el('gesture-toolbar');
const profileName = el('profile-name');
const calOverlay = el('calibration-overlay');
const calHint = el('cal-hint');
const calProgressFill = el('cal-progress-fill');
const calProgressBar = calOverlay.querySelector('.cal-progress');
const airCursorEl = el('air-cursor');
const airCursorLabel = el('air-cursor-label');
const dwellProgressEl = el('dwell-progress');

const modeExploreBtn = el('mode-explore');
const modeCameraBtn = el('mode-camera');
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
const countryStats = el('country-stats');
const statSubregion = el('stat-subregion');
const statPop = el('stat-pop');
const statIso = el('stat-iso');
const topicTabs = el('topic-tabs');
const factTopic = el('fact-topic');
const factPlace = el('fact-place');
const factText = el('fact-text');
const factSource = el('fact-source');
const revealPrompt = el('reveal-prompt');
const revealActions = el('reveal-actions');
const regionButtons = [...document.querySelectorAll('.region-btn')];

const emptyFrame = { timestampMs: 0, width: 1280, height: 720, hands: [] };
const labels = [{ text: 'Antarctica', lat: -80, lon: 0 }];

let activeCalibration = loadSavedCalibration() ?? CALIBRATION_PRESETS.default;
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
let countriesGeoJson = null;
let discoveryById = new Map();
let activeMode = 'explore'; // 'explore' | 'camera'
let selectedId = null;
let selectedIsRegion = false;
let selectedRegionKey = null;
let hoveredCountryId = null;
let activeFactId = null;
let animatingView = null;
let pulseStart = performance.now();

// 3-second dwell-to-click state
let hoveredUiEl = null;
let dwellStartAt = 0;
let dwellCooldownUntil = 0;
let dwellFiredTimeout = 0;

let stream;
let landmarker;
let cameraActive = false;
let cameraGeneration = 0;
let loopRaf = 0;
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

function formatPopulation(pop) {
  if (!pop || pop <= 0) return '—';
  if (pop >= 1_000_000_000) return `${(pop / 1_000_000_000).toFixed(2)}B`;
  if (pop >= 1_000_000) return `${(pop / 1_000_000).toFixed(1)}M`;
  if (pop >= 1_000) return `${Math.round(pop / 1_000)}K`;
  return String(pop);
}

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

function setDwellRing(progress) {
  const clamped = clamp(progress, 0, 1);
  dwellProgressEl.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - clamped));
}

function resetDwell() {
  dwellStartAt = 0;
  setDwellRing(0);
}

function setAirHoverElement(nextEl, now = performance.now()) {
  if (hoveredUiEl === nextEl) return;
  if (hoveredUiEl) hoveredUiEl.classList.remove('air-hover');
  hoveredUiEl = nextEl;
  resetDwell();
  if (hoveredUiEl) {
    hoveredUiEl.classList.add('air-hover');
    dwellStartAt = now;
  }
}

function flashDwellFired() {
  airCursorEl.classList.add('dwell-fired');
  clearTimeout(dwellFiredTimeout);
  dwellFiredTimeout = setTimeout(() => {
    airCursorEl.classList.remove('dwell-fired');
  }, 240);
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
  airController.setConfig(buildCalibratedSettings(activeCalibration));
}

function updateModeButtons() {
  const isCam = activeMode === 'camera';
  modeExploreBtn.classList.toggle('active', !isCam);
  modeExploreBtn.setAttribute('aria-pressed', String(!isCam));
  modeCameraBtn.classList.toggle('active', isCam);
  modeCameraBtn.setAttribute('aria-pressed', String(isCam));

  gestureToolbar.hidden = !isCam;
  gestureStrip.hidden = !isCam || calibrating;
  feedback.hidden = isCam && !calibrating;
  recenterBtn.hidden = calibrating;
  cameraBtn.textContent = cameraActive ? 'Stop' : 'Start';
}

function getMarkersForSelection() {
  const record = selectedRegionKey ? discoveryById.get(selectedRegionKey) : null;
  if (!record?.facts) return [];
  return record.facts.map((fact) => ({
    id: fact.id,
    lon: fact.coordinates[0],
    lat: fact.coordinates[1],
    label: fact.placeName,
  }));
}

function draw() {
  if (!renderer) return;
  const elapsed = (performance.now() - pulseStart) / 1000;
  const state = calibrating ? { ...exploreState, visible: false, pinches: [] } : exploreState;
  renderer.render(latestFrame, state, calibrating || activeMode === 'camera', {
    selectedRegionId: calibrating ? null : selectedId,
    hoveredRegionId: calibrating ? null : hoveredCountryId,
    selectedIsRegion,
    markers: calibrating ? [] : getMarkersForSelection(),
    activeMarkerId: calibrating ? null : activeFactId,
    labels: calibrating ? [] : labels,
    pulse: elapsed,
    showStars: !cameraActive && activeMode === 'explore',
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

function populateDiscoveryFacts(record) {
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
}

function highlightRegionButton(regionId) {
  for (const btn of regionButtons) {
    btn.classList.toggle('selected', btn.dataset.region === regionId);
  }
}

function openCountryPanel(country, shouldCenter = false) {
  if (!country) return;
  selectedId = country.id;
  selectedIsRegion = false;
  selectedRegionKey = country.regionId;
  highlightRegionButton(country.regionId);

  panel.hidden = false;
  panelRegion.textContent = country.continent || 'Country';
  panelTitle.textContent = country.name;
  countryStats.hidden = false;
  statSubregion.textContent = country.subregion || country.continent || '—';
  statPop.textContent = formatPopulation(country.population);
  statIso.textContent = country.iso || '—';

  const regionRecord = discoveryById.get(country.regionId);
  if (regionRecord) {
    panelHook.textContent = regionRecord.hook;
    populateDiscoveryFacts(regionRecord);
  } else {
    activeFactId = null;
    panelHook.textContent = `${country.name} is in ${country.subregion || country.continent}. Rich region stories for ${country.continent} are coming next!`;
    panelBody.hidden = true;
  }

  if (shouldCenter && country.center) {
    animateToLatLon(country.center[1], country.center[0]);
  }
  setStatus(`${country.name}${country.continent ? ` · ${country.continent}` : ''}`);
  draw();
}

function openRegionPanel(regionId, shouldCenter = true) {
  const featureProps = getRegionById(regionsGeoJson, regionId);
  if (!featureProps) return;
  selectedId = regionId;
  selectedIsRegion = true;
  selectedRegionKey = regionId;
  highlightRegionButton(regionId);

  panel.hidden = false;
  countryStats.hidden = true;
  panelRegion.textContent = featureProps.name;

  const record = discoveryById.get(regionId);
  if (record) {
    panelTitle.textContent = record.title;
    panelHook.textContent = record.hook;
    populateDiscoveryFacts(record);
    if (shouldCenter) animateToLatLon(record.viewpoint.lat, record.viewpoint.lon);
    setStatus(`${record.name}: ${record.title}`);
  } else {
    activeFactId = null;
    panelTitle.textContent = 'Coming soon';
    panelHook.textContent = `Tap any individual country in ${featureProps.name} on the globe to inspect its details! Full discovery stories arrive in Milestone 2.`;
    panelBody.hidden = true;
    if (shouldCenter && featureProps.center) {
      animateToLatLon(featureProps.center[1], featureProps.center[0]);
    }
    setStatus(`${featureProps.name} · Tap any country for details.`);
  }
  draw();
}

function closePanel() {
  panel.hidden = true;
  activeFactId = null;
  selectedId = null;
  selectedIsRegion = false;
  selectedRegionKey = null;
  highlightRegionButton(null);
  setStatus('Drag to turn · Scroll/pinch to zoom · Tap any country.');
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

function closeCalibration() {
  calibrating = false;
  calOverlay.hidden = true;
  updateModeButtons();
  draw();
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
          closeCalibration();
        }
        draw();
      } else {
        const res = airController.step(latestFrame);
        exploreState.pinches = res.pinches;

        // Check if cursor is hovering ANY interactive UI button/tab/link.
        let uiTarget = null;
        if (res.cursor.visible && res.mode !== 'zooming' && res.mode !== 'rotating') {
          uiTarget = findInteractiveAtViewport(
            res.cursor.x * window.innerWidth,
            res.cursor.y * window.innerHeight,
          );
        }
        setAirHoverElement(uiTarget, now);

        // Smooth 3-second Dwell-to-Click ring on UI elements!
        let dwellLabel = '';
        if (uiTarget && now >= dwellCooldownUntil) {
          if (!dwellStartAt) dwellStartAt = now;
          const elapsed = now - dwellStartAt;
          const progress = elapsed / DWELL_MS;
          setDwellRing(progress);
          const secsLeft = Math.max(1, Math.ceil((DWELL_MS - elapsed) / 1000));
          dwellLabel = `Hold ${secsLeft}s`;
          if (progress >= 1) {
            const target = uiTarget;
            dwellCooldownUntil = now + DWELL_COOLDOWN_MS;
            resetDwell();
            flashDwellFired();
            target.click();
          }
        } else {
          resetDwell();
        }

        // Only rotate Earth when NOT aiming at a UI element.
        if (res.rotate && !uiTarget) {
          exploreState.yaw = wrapYaw(exploreState.yaw + res.rotate.dx * 3.4);
          exploreState.pitch = clamp(exploreState.pitch + res.rotate.dy * 2.6, MIN_PITCH, MAX_PITCH);
        }

        // Two-hand pinch -> deep smooth zoom (26% to 280%).
        if (res.zoomDelta) {
          exploreState.diameter = clamp(exploreState.diameter + res.zoomDelta * 2.4, 0.26, 2.80);
        }

        let cursorHint = '';
        if (res.mode === 'zooming') {
          hoveredCountryId = null;
          setHoverPill(`Zoom ${Math.round(exploreState.diameter * 100)}%`);
          cursorHint = 'Pull apart to zoom in';
        } else if (uiTarget) {
          hoveredCountryId = null;
          setHoverPill('');
          cursorHint = dwellLabel || 'Selected';
        } else if (res.cursor.visible) {
          const hit = normalizedPointToLatLon(res.cursor.x, res.cursor.y);
          const country = hit ? findRegionAt(countriesGeoJson, hit.lat, hit.lon) : null;
          hoveredCountryId = country?.selectable ? country.id : null;
          setHoverPill(country ? country.name : '');
          if (res.mode === 'rotating') cursorHint = 'Turning Earth';
          else if (country?.selectable) cursorHint = `${country.name} · pinch`;
        } else {
          hoveredCountryId = null;
          setHoverPill('');
        }

        updateAirCursorUI(res.cursor, cursorHint);

        // Quick pinch still clicks immediately if user doesn't want to wait 3 seconds.
        if (res.select) {
          const targetBtn = findInteractiveAtViewport(
            res.select.x * window.innerWidth,
            res.select.y * window.innerHeight,
          );
          if (targetBtn) {
            dwellCooldownUntil = now + DWELL_COOLDOWN_MS;
            resetDwell();
            flashDwellFired();
            targetBtn.click();
          } else {
            const hit = normalizedPointToLatLon(res.select.x, res.select.y);
            const country = hit ? findRegionAt(countriesGeoJson, hit.lat, hit.lon) : null;
            if (country?.selectable) openCountryPanel(country, false);
          }
        }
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
    setStatus('Camera requires localhost or HTTPS. Explore mode works without a camera.');
    return;
  }
  const attempt = ++cameraGeneration;
  setStatus('Connecting camera & hand tracking…');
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
    loopRaf = requestAnimationFrame(cameraLoop);
  } catch (error) {
    if (attempt === cameraGeneration) {
      stopCamera();
      setStatus(`Camera could not start. ${error.message}`);
    }
  }
}

function switchMode(next) {
  if (next === 'explore') {
    stopCamera();
    closeCalibration();
  }
  cancelAnimationFrame(loopRaf);
  loopRaf = 0;
  activeMode = next;
  hoveredCountryId = null;
  setHoverPill('');
  hideAirCursor();

  if (next === 'explore') {
    setStatus('Drag to turn · Scroll/pinch to zoom · Tap any country.');
    draw();
  } else {
    airController.reset();
    if (!cameraActive) startCamera();
    else loopRaf = requestAnimationFrame(cameraLoop);
    draw();
  }
  updateModeButtons();
}

// Event wiring
modeExploreBtn.addEventListener('click', () => switchMode('explore'));
modeCameraBtn.addEventListener('click', () => switchMode('camera'));

cameraBtn.addEventListener('click', () => {
  if (cameraActive) {
    stopCamera();
    closeCalibration();
    switchMode('explore');
  } else {
    startCamera();
  }
});

recenterBtn.addEventListener('click', () => {
  closePanel();
  exploreState.diameter = 0.72;
  exploreState.x = 0.5;
  exploreState.y = 0.49;
  airController.reset();
  animateToLatLon(-24, 145);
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
  if (activeMode !== 'camera') switchMode('camera');
  if (!cameraActive) startCamera().then(() => { if (cameraActive) openCalibration(); });
  else openCalibration();
});
btnPresetChild.addEventListener('click', () => {
  activeCalibration = CALIBRATION_PRESETS.child;
  saveCalibration(activeCalibration);
  updateProfileUI();
  closeCalibration();
});
btnPresetDefault.addEventListener('click', () => {
  activeCalibration = CALIBRATION_PRESETS.default;
  saveCalibration(activeCalibration);
  updateProfileUI();
  closeCalibration();
});
calSkipBtn.addEventListener('click', closeCalibration);
calRestartBtn.addEventListener('click', openCalibration);
panelClose.addEventListener('click', closePanel);

for (const btn of regionButtons) {
  btn.addEventListener('click', () => openRegionPanel(btn.dataset.region, true));
}

// Unified pointer events for Explore mode (mouse, trackpad, touch)
canvas.addEventListener('pointerdown', (e) => {
  if (activeMode !== 'explore' || !countriesGeoJson) return;
  animatingView = null;
  pointerDown = true;
  pointerId = e.pointerId;
  pointerStart = { x: e.clientX, y: e.clientY };
  pointerLast = { x: e.clientX, y: e.clientY };
  pointerDragged = false;
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (activeMode !== 'explore' || !countriesGeoJson) return;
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
  const country = hit ? findRegionAt(countriesGeoJson, hit.lat, hit.lon) : null;
  const nextHover = country?.selectable ? country.id : null;
  setHoverPill(country ? `${country.name}${country.continent ? ` · ${country.continent}` : ''}` : '');
  canvas.classList.toggle('pointer-land', Boolean(country?.selectable));
  if (nextHover !== hoveredCountryId) {
    hoveredCountryId = nextHover;
    draw();
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (!pointerDown || e.pointerId !== pointerId) return;
  const wasDrag = pointerDragged;
  pointerDown = false;
  pointerId = null;
  canvas.classList.remove('dragging');
  if (!wasDrag && activeMode === 'explore' && countriesGeoJson) {
    const hit = canvasPointToLatLon(e.clientX, e.clientY);
    const country = hit ? findRegionAt(countriesGeoJson, hit.lat, hit.lon) : null;
    if (country?.selectable) openCountryPanel(country, false);
  }
});

canvas.addEventListener('pointercancel', () => {
  pointerDown = false;
  pointerId = null;
  canvas.classList.remove('dragging');
});

canvas.addEventListener('wheel', (e) => {
  if (activeMode !== 'explore' || !countriesGeoJson) return;
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.12 : 0.89;
  exploreState.diameter = clamp(exploreState.diameter * factor, 0.26, 2.80);
  draw();
}, { passive: false });

canvas.addEventListener('pointerleave', () => {
  if (pointerDown) return;
  hoveredCountryId = null;
  setHoverPill('');
  canvas.classList.remove('pointer-land');
  draw();
});

new ResizeObserver(draw).observe(stage);
window.addEventListener('pagehide', stopCamera);

async function loadBestTexture() {
  try {
    return await loadGlobeTexture(new URL('../assets/earth-4k.jpg', import.meta.url));
  } catch {
    return loadGlobeTexture(new URL('../assets/earth.jpg', import.meta.url));
  }
}

try {
  const [texture, regionsRes, countriesRes, oceaniaRes] = await Promise.all([
    loadBestTexture(),
    fetch(new URL('../data/geography/regions.geojson', import.meta.url)),
    fetch(new URL('../data/geography/countries.geojson', import.meta.url)),
    fetch(new URL('../data/discovery/regions/oceania.json', import.meta.url)),
  ]);
  if (!regionsRes.ok) throw new Error('Could not load regions.geojson');
  if (!countriesRes.ok) throw new Error('Could not load countries.geojson');
  if (!oceaniaRes.ok) throw new Error('Could not load oceania.json');
  regionsGeoJson = await regionsRes.json();
  countriesGeoJson = await countriesRes.json();
  const oceania = await oceaniaRes.json();
  discoveryById.set(oceania.id, oceania);

  const countryMask = buildRegionMask(countriesGeoJson, 1024, 512);
  renderer = new GlobeRenderer(canvas, texture, countryMask);
  renderer.setGeoJson(countriesGeoJson, regionsGeoJson);
  updateProfileUI();
  updateModeButtons();
  modeCameraBtn.disabled = false;
  setStatus('Drag to turn · Scroll/pinch to zoom · Tap any country.');
  draw();
} catch (error) {
  setStatus(`Could not initialize Globe Explorer. ${error.message}`);
}
