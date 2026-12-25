import { sound } from './audio.mjs';
import {
  buildCalibratedSettings,
  CALIBRATION_PRESETS,
  HandCalibrator,
  loadSavedCalibration,
  saveCalibration,
} from './calibration.mjs';
import { cameraFrame, isMobileDevice, loadHandLandmarker, recommendedVideoConstraints, tuneCameraExposure } from './camera.mjs';
import { AirExploreController, TABLET_TRACKING_TIMEOUT_MS, TabletCameraController } from './gestures.mjs';
import { cameraFrames, inlinePacer, nextQualityGrade } from './perf.mjs';
import {
  applyPinchSensitivity,
  DEFAULT_USER_SETTINGS,
  loadUserSettings,
  saveUserSettings,
} from './settings.mjs';
import {
  clamp,
  MAX_PITCH,
  MIN_PITCH,
  orientationForLatLon,
  screenToLatLon,
  shortestYawDelta,
  wrapYaw,
} from './projection.mjs';
import { buildRegionMask, findNearestCountryAt, findRegionAt, getRegionById } from './regions.mjs';
import { GlobeRenderer, loadGlobeTexture } from './renderer.mjs';

const DWELL_STORAGE_KEY = 'gesture-globe-dwell-ms-v2';
const DWELL_COOLDOWN_MS = 750;
const DWELL_GRACE_MS = 350;
const COUNTRY_DWELL_MOVE_PX = 48;
const RING_CIRCUMFERENCE = 2 * Math.PI * 20;
const REGION_IDS = ['africa', 'asia', 'europe', 'north-america', 'south-america', 'oceania'];

const el = (id) => document.getElementById(id);
const canvas = el('globe');
const glCanvasEl = el('globe-gl');
const video = el('video');
const stage = el('stage');
const feedback = el('feedback');
const gestureStrip = el('gesture-strip');
const dwellHintChip = el('dwell-hint-chip');
const hoverReadout = el('hover-readout');
const perfPill = el('perf-pill');
const cameraReachBox = el('camera-reach-box');
const settingsBtn = el('btn-settings');
const settingsSheet = el('settings-sheet');
const settingsCloseBtn = el('settings-close');
const settingsResetBtn = el('settings-reset');
const settingsDiag = el('settings-diag');
const setRotateInput = el('set-rotate');
const setZoomInput = el('set-zoom');
const setPinchInput = el('set-pinch');
const setReachInput = el('set-reach');
const valRotate = el('val-rotate');
const valZoom = el('val-zoom');
const valPinch = el('val-pinch');
const valReach = el('val-reach');
const gestureToolbar = el('gesture-toolbar');
const hud = document.querySelector('.hud-top');
const bottomControls = el('bottom-controls');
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
const tabletCameraBtn = el('tablet-camera-toggle');
const tabletZoom = el('tablet-zoom');
const tabletZoomButtons = [...tabletZoom.querySelectorAll('button')];
const surpriseBtn = el('surprise');
const soundToggleBtn = el('sound-toggle');
const cameraBtn = el('camera');
const recenterBtn = el('recenter');
const fullscreenBtn = el('fullscreen');
const btnCalibrate = el('btn-calibrate');
const btnPresetChild = el('btn-preset-child');
const btnPresetDefault = el('btn-preset-default');
const calSkipBtn = el('cal-skip');
const calRestartBtn = el('cal-restart');
const dwellButtons = [...document.querySelectorAll('.mini-btn[data-dwell]')];

const panel = el('panel');
const panelScroll = el('panel-scroll');
const panelScrollBar = el('panel-scroll-bar');
const panelScrollUp = el('panel-scroll-up');
const panelScrollDown = el('panel-scroll-down');
const panelRegion = el('panel-region');
const panelTitle = el('panel-title');
const panelBody = el('panel-body');
const panelClose = el('panel-close');
const heroImage = el('hero-image');
const heroFlag = el('hero-flag');
const heroBadge = el('hero-badge');
const clockYou = el('clock-you');
const clockThere = el('clock-there');
const clockThereLabel = el('clock-there-label');
const clockDiff = el('clock-diff');
const countryStats = el('country-stats');
const statCapital = el('stat-capital');
const statPop = el('stat-pop');
const topicTabs = el('topic-tabs');
const factTopic = el('fact-topic');
const factPlace = el('fact-place');
const factPlaceBtn = el('fact-place-btn');
const topicArtWrap = el('topic-art-wrap');
const topicArt = el('topic-art');
const factText = el('fact-text');
const factHighlights = el('fact-highlights');
const factSource = el('fact-source');
const phrasesGrid = el('phrases-grid');
const climateWidget = el('climate-widget');
const climateRange = el('climate-range');
const climateTempBar = el('climate-temp-bar');
const climateSunVal = el('climate-sun-val');
const climateSunBar = el('climate-sun-bar');
const climateRainVal = el('climate-rain-val');
const climateRainBar = el('climate-rain-bar');
const climateSeason = el('climate-season');
const regionButtons = [...document.querySelectorAll('.region-btn')];

const emptyFrame = { timestampMs: 0, width: 1280, height: 720, hands: [] };
const continentLabels = [
  { text: 'Africa', lat: 4, lon: 20 },
  { text: 'Asia', lat: 44, lon: 88 },
  { text: 'Europe', lat: 53, lon: 15 },
  { text: 'North America', lat: 45, lon: -102 },
  { text: 'South America', lat: -15, lon: -58 },
  { text: 'Oceania', lat: -25, lon: 136 },
  { text: 'Antarctica', lat: -80, lon: 0, always: true },
];

function loadDwellMs() {
  try {
    const val = Number(localStorage.getItem(DWELL_STORAGE_KEY));
    if (val === 1500 || val === 2000 || val === 3000) return val;
  } catch { /* ignore */ }
  return 2000;
}

let userSettings = loadUserSettings();
let dwellMs = loadDwellMs();
let activeCalibration = loadSavedCalibration() ?? CALIBRATION_PRESETS.default;
const airController = new AirExploreController(applyPinchSensitivity(buildCalibratedSettings(activeCalibration), userSettings.pinchSensitivity));
const tabletController = new TabletCameraController(applyPinchSensitivity(buildCalibratedSettings(activeCalibration), userSettings.pinchSensitivity));
const calibrator = new HandCalibrator();

function defaultDiameter() {
  if (window.innerWidth <= 0 || window.innerHeight <= 0) return 0.78;
  const aspect = window.innerWidth / window.innerHeight;
  return aspect < 1 ? clamp(aspect * 0.86, 0.56, 0.78) : 0.80;
}

const initialView = orientationForLatLon(-24, 145);
const exploreState = {
  visible: true,
  x: 0.5,
  y: 0.49,
  diameter: defaultDiameter(),
  yaw: initialView.yaw,
  pitch: initialView.pitch,
  pinches: [],
};

// Smooth 60fps targets so camera rotation & zoom glide evenly between webcam detections.
const camTarget = {
  yaw: exploreState.yaw,
  pitch: exploreState.pitch,
  diameter: exploreState.diameter,
};

function syncCamTargets() {
  camTarget.yaw = exploreState.yaw;
  camTarget.pitch = exploreState.pitch;
  camTarget.diameter = exploreState.diameter;
}

let renderer;
let regionsGeoJson = null;
let countriesGeoJson = null;
let countryExtras = {};
let infographics = { topics: {}, regions: {} };
let discoveryById = new Map();
let countryPacks = new Map();
let activeMode = 'explore'; // 'explore' | 'camera'
let selectedId = null;
let selectedIsRegion = false;
let selectedRegionKey = null;
let selectedCountryExtra = null;
let selectedPlaceCoords = null;
let activeClockTarget = null;
let clockInterval = 0;
let hoveredCountryId = null;
let activeFactId = null;
let animatingView = null;
let inertia = { vyaw: 0, vpitch: 0, lastAt: 0 };
let pulseStart = performance.now();

// Dwell-to-click state (shared by UI buttons AND small/large countries!)
let hoveredUiEl = null;
let dwellStartAt = 0;
let dwellGraceAt = 0;
let dwellCountryId = null;
let countryDwellStartAt = 0;
let countryDwellGraceAt = 0;
let dwellCooldownUntil = 0;
let dwellFiredTimeout = 0;

let stream;
let landmarker;
let cameraActive = false;
let cameraGeneration = 0;
let loopRaf = 0;
let pulseTimer = 0;
let wheelSettleTimer = 0;
let lastVideoTime = -1;
let lastDetectAt = 0;
let lastPulseDrawAt = 0;
let wasCamMoving = false;
let latestFrame = emptyFrame;
let calibrating = false;
let statusMessage = '';
let tabletCameraSelected = false;
let tabletTurn = null;
let lastCameraFrameAt = 0;
let tabletDwellTarget = null;
let tabletDwellStartedAt = 0;
let tabletDwellGraceAt = 0;
let tabletDwellFired = false;
let tabletDwellPoint = null;

const isMobile = isMobileDevice();
if (typeof document !== 'undefined') {
  document.body.classList.toggle('is-mobile', isMobile);
}
const PULSE_INTERVAL_MS = isMobile ? 110 : 55; // low-cost marker pulse when globe is idle

// AR-Games-style pacing, frame ticket, adaptive quality & opt-in ?perf=1 diagnostics
const showPerfHud = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).has('perf');
const detectPacer = inlinePacer(isMobile ? 15 : 24);
let frameTicket = null;
const perfStats = {
  delegate: '—',
  cameraInfo: '—',
  modelMs: 0,
  fps: 0,
  numHands: isMobile ? 2 : 2,
  grade: 0,
  slowSeconds: 0,
  lastHudAt: 0,
  lastFrameAt: 0,
};
if (typeof window !== 'undefined') {
  window.__globePerf = perfStats;
  if (showPerfHud && perfPill) perfPill.hidden = false;
}

function updatePerfHud(now) {
  const dpr = renderer ? renderer.renderRatio.toFixed(2) : '—';
  const summary = cameraActive
    ? `${Math.round(perfStats.fps)}fps · ${perfStats.delegate} · ${Math.round(perfStats.modelMs)}ms · h${perfStats.numHands} · dpr${dpr} g${perfStats.grade} · ${perfStats.cameraInfo}`
    : `Camera idle · dpr${dpr}`;
  if (settingsDiag && !settingsSheet.hidden) settingsDiag.textContent = summary;
  if (!showPerfHud || !perfPill || now - perfStats.lastHudAt < 250) return;
  perfStats.lastHudAt = now;
  perfPill.textContent = summary;
}

async function syncLandmarkerHands() {
  if (!landmarker?.setOptions) return;
  const targetHands = isTabletCamera() ? 1 : 2;
  if (perfStats.numHands === targetHands) return;
  try {
    await landmarker.setOptions({ numHands: targetHands });
    perfStats.numHands = targetHands;
  } catch { /* ignore if backend does not support live option updates */ }
}

// Pointer drag state (with velocity tracking for smooth inertia)
let pointerDown = false;
let pointerId = null;
let pointerStart = null;
let pointerLast = null;
let pointerLastTime = 0;
let pointerDragged = false;
let dragVelYaw = 0;
let dragVelPitch = 0;
let tabletTouchUntil = 0;

function isTabletCamera() {
  return activeMode === 'camera' && tabletCameraSelected;
}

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
  dwellGraceAt = 0;
  dwellCountryId = null;
  countryDwellStartAt = 0;
  countryDwellGraceAt = 0;
  setDwellRing(0);
}

/**
 * Exact polygon hit first, then gentle zoom-aware magnetic snap so tiny islands
 * like Fiji, Iceland, and Sri Lanka are easy to target with a hand cursor or tap.
 */
function findCountrySmart(lat, lon, snapScale = 1.0) {
  const exact = findRegionAt(countriesGeoJson, lat, lon);
  if (exact) return exact;
  // Scale angular snap radius inversely with zoom so visual tolerance stays calm & constant.
  const snapDeg = clamp((3.8 / Math.max(0.45, exploreState.diameter)) * snapScale, 1.4, 6.2);
  return findNearestCountryAt(countriesGeoJson, lat, lon, snapDeg);
}

function updateDwellUI() {
  const label = dwellMs === 1500 ? '1.5s' : `${dwellMs / 1000}s`;
  dwellHintChip.textContent = `◎ Hold ${label}`;
  for (const btn of dwellButtons) {
    const isActive = Number(btn.dataset.dwell) === dwellMs;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  }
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
  airCursorEl.classList.toggle('label-left', isTabletCamera() && cursor.x > 0.63);
  if (hint) {
    airCursorLabel.textContent = hint;
    airCursorLabel.hidden = false;
  } else {
    airCursorLabel.hidden = true;
  }
}

function applyUserSettings(persist = true) {
  if (persist) userSettings = saveUserSettings(userSettings);
  const config = applyPinchSensitivity(buildCalibratedSettings(activeCalibration), userSettings.pinchSensitivity);
  airController.setConfig(config);
  tabletController.setConfig(config);
  const mx = userSettings.reachMargin;
  const my = Math.max(0.04, mx - 0.02);
  // Desktop standard camera applies a gentler margin unless explicitly increased
  airController.setTuning({
    edgeMarginX: isMobile || mx !== DEFAULT_USER_SETTINGS.reachMargin ? mx * 0.75 : 0,
    edgeMarginY: isMobile || mx !== DEFAULT_USER_SETTINGS.reachMargin ? my * 0.75 : 0,
  });
  tabletController.setTuning({
    edgeMarginX: mx,
    edgeMarginY: my,
    rotateScale: userSettings.rotateSensitivity,
  });
  if (setRotateInput) setRotateInput.value = String(userSettings.rotateSensitivity);
  if (setZoomInput) setZoomInput.value = String(userSettings.zoomSensitivity);
  if (setPinchInput) setPinchInput.value = String(userSettings.pinchSensitivity);
  if (setReachInput) setReachInput.value = String(userSettings.reachMargin);
  if (valRotate) valRotate.textContent = `${userSettings.rotateSensitivity.toFixed(1)}×`;
  if (valZoom) valZoom.textContent = `${userSettings.zoomSensitivity.toFixed(1)}×`;
  if (valPinch) valPinch.textContent = `${userSettings.pinchSensitivity.toFixed(2).replace(/0$/, '')}×`;
  if (valReach) valReach.textContent = `${Math.round(userSettings.reachMargin * 100)}%`;
  if (cameraReachBox) {
    cameraReachBox.style.inset = `${Math.round(my * 100)}% ${Math.round(mx * 100)}%`;
    cameraReachBox.hidden = settingsSheet.hidden || !cameraActive;
  }
}

function setSettingsOpen(open) {
  settingsSheet.hidden = !open;
  settingsBtn.setAttribute('aria-expanded', String(open));
  settingsBtn.classList.toggle('active', open);
  if (cameraReachBox) cameraReachBox.hidden = !open || !cameraActive;
  if (open) updatePerfHud(performance.now());
}

function updateProfileUI() {
  profileName.textContent = activeCalibration?.label ?? 'Standard hand';
  applyUserSettings(false);
}

function updateModeButtons() {
  const isCam = activeMode === 'camera';
  const tablet = isTabletCamera();
  modeExploreBtn.classList.toggle('active', !isCam);
  modeExploreBtn.setAttribute('aria-pressed', String(!isCam));
  modeCameraBtn.classList.toggle('active', isCam);
  modeCameraBtn.setAttribute('aria-pressed', String(isCam));
  tabletCameraBtn.hidden = !isCam || !isMobile || calibrating;
  tabletCameraBtn.setAttribute('aria-pressed', String(tablet));
  tabletZoom.hidden = !tablet || calibrating;
  document.body.classList.toggle('tablet-camera', tablet);
  document.body.classList.toggle('is-calibrating', calibrating);
  document.body.classList.toggle('is-tracking', tablet && cameraActive && !calibrating);

  gestureToolbar.hidden = !isCam;
  gestureStrip.hidden = !isCam || calibrating;
  feedback.hidden = isCam && !calibrating && (!tablet || cameraActive);
  recenterBtn.hidden = calibrating;
  cameraBtn.textContent = cameraActive ? 'Stop' : 'Start';
  panelScrollUp.textContent = tablet ? 'Back' : '▲ Up';
  panelScrollDown.textContent = tablet ? 'Next' : '▼ More';
  panelScrollUp.setAttribute('aria-label', tablet ? 'Previous page of country details' : 'Scroll panel up');
  panelScrollDown.setAttribute('aria-label', tablet ? 'Next page of country details' : 'Scroll panel down');
  updateTabletLayout();
  updatePanelScrollControls();
}

function updateTabletLayout() {
  if (!isTabletCamera()) return;
  const top = Math.ceil(hud.getBoundingClientRect().bottom + 8);
  const bottom = Math.ceil(document.documentElement.clientHeight - bottomControls.getBoundingClientRect().top + 8);
  document.body.style.setProperty('--tablet-panel-top', `${top}px`);
  document.body.style.setProperty('--tablet-panel-bottom', `${bottom}px`);
}

function getMarkersForSelection() {
  let record = null;
  if (!selectedIsRegion && selectedId && countriesGeoJson) {
    const feat = countriesGeoJson.features.find((f) => f.properties.id === selectedId);
    const iso = feat?.properties?.iso;
    if (iso && countryPacks.has(iso)) record = countryPacks.get(iso);
  }
  if (!record && selectedRegionKey) {
    record = discoveryById.get(selectedRegionKey);
  }
  if (!record?.facts) return [];
  return record.facts.map((fact) => ({
    id: fact.id,
    lon: fact.coordinates[0],
    lat: fact.coordinates[1],
    label: fact.placeName,
  }));
}

function updatePanelScrollControls() {
  if (!panelScroll || !panelScrollBar || panel.hidden) {
    if (panelScrollBar) panelScrollBar.hidden = true;
    return;
  }
  const footerHeight = isTabletCamera() ? panelScrollBar.offsetHeight : 0;
  const overflows = panelScroll.scrollHeight - panelScroll.clientHeight - footerHeight > 4;
  panelScrollBar.hidden = !overflows;
  if (overflows) {
    const maxScroll = panelScroll.scrollHeight - panelScroll.clientHeight;
    panelScrollUp.disabled = panelScroll.scrollTop <= 2;
    panelScrollDown.disabled = panelScroll.scrollTop >= maxScroll - 2;
  }
}

function draw(interacting = false) {
  if (!renderer) return;
  const elapsed = (performance.now() - pulseStart) / 1000;
  const state = calibrating ? { ...exploreState, visible: false, pinches: [] } : exploreState;
  renderer.render(latestFrame, state, calibrating || (activeMode === 'camera' && !isTabletCamera()), {
    selectedRegionId: calibrating ? null : selectedId,
    hoveredRegionId: calibrating ? null : hoveredCountryId,
    selectedIsRegion,
    markers: calibrating ? [] : getMarkersForSelection(),
    activeMarkerId: calibrating ? null : activeFactId,
    labels: calibrating ? [] : continentLabels,
    pulse: elapsed,
    showStars: !cameraActive && activeMode === 'explore',
    interacting,
  });
}

function stopInertia() {
  inertia.vyaw = 0;
  inertia.vpitch = 0;
}

function animateToLatLon(lat, lon, targetDiameter = null, durationMs = 560) {
  stopInertia();
  const target = orientationForLatLon(lat, lon);
  if (activeMode === 'camera') {
    camTarget.yaw = target.yaw;
    camTarget.pitch = target.pitch;
    if (targetDiameter !== null) camTarget.diameter = targetDiameter;
    return;
  }
  animatingView = {
    startYaw: exploreState.yaw,
    deltaYaw: shortestYawDelta(exploreState.yaw, target.yaw),
    startPitch: exploreState.pitch,
    targetPitch: target.pitch,
    startDiameter: exploreState.diameter,
    targetDiameter: targetDiameter ?? exploreState.diameter,
    startedAt: performance.now(),
    durationMs,
  };
  ensureExploreRaf();
}

function clearExploreTimers() {
  if (loopRaf) cancelAnimationFrame(loopRaf);
  loopRaf = 0;
  if (pulseTimer) clearTimeout(pulseTimer);
  pulseTimer = 0;
}

function scheduleIdlePulse() {
  if (pulseTimer || loopRaf || activeMode !== 'explore' || !activeFactId) return;
  pulseTimer = setTimeout(() => {
    pulseTimer = 0;
    if (activeMode !== 'explore' || !activeFactId || pointerDown || animatingView) return;
    lastPulseDrawAt = performance.now();
    draw(false);
    scheduleIdlePulse();
  }, PULSE_INTERVAL_MS);
}

function ensureExploreRaf() {
  if (activeMode !== 'explore') return;
  if (pulseTimer) {
    clearTimeout(pulseTimer);
    pulseTimer = 0;
  }
  if (loopRaf) return;
  const tick = (now) => {
    loopRaf = 0;
    let isMoving = false;

    if (animatingView) {
      const t = Math.min(1, (now - animatingView.startedAt) / animatingView.durationMs);
      const eased = 1 - (1 - t) ** 3;
      exploreState.yaw = wrapYaw(animatingView.startYaw + animatingView.deltaYaw * eased);
      exploreState.pitch = animatingView.startPitch + (animatingView.targetPitch - animatingView.startPitch) * eased;
      exploreState.diameter = animatingView.startDiameter + (animatingView.targetDiameter - animatingView.startDiameter) * eased;
      if (t < 1) isMoving = true;
      else animatingView = null;
    } else if (Math.abs(inertia.vyaw) > 0.015 || Math.abs(inertia.vpitch) > 0.015) {
      const dt = Math.min(0.05, Math.max(0.001, (now - inertia.lastAt) / 1000));
      inertia.lastAt = now;
      exploreState.yaw = wrapYaw(exploreState.yaw + inertia.vyaw * dt);
      exploreState.pitch = clamp(exploreState.pitch + inertia.vpitch * dt, MIN_PITCH, MAX_PITCH);
      const decay = Math.exp(-3.4 * dt);
      inertia.vyaw *= decay;
      inertia.vpitch *= decay;
      isMoving = true;
    } else {
      stopInertia();
    }

    draw(isMoving);
    if (isMoving && activeMode === 'explore') {
      loopRaf = requestAnimationFrame(tick);
    } else if (activeFactId && activeMode === 'explore') {
      scheduleIdlePulse();
    }
  };
  loopRaf = requestAnimationFrame(tick);
}

function dayNightIcon(hour) {
  return hour >= 6 && hour < 19 ? '☀️' : '🌙';
}

function tzOffsetMinutes(tz, date) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const h = get('hour') === 24 ? 0 : get('hour');
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), h, get('minute'));
    const dateUtcMinute = Math.floor(date.getTime() / 60000) * 60000;
    return Math.round((asUtc - dateUtcMinute) / 60000);
  } catch {
    return null;
  }
}

function formatClock(date, offsetMin) {
  const shifted = new Date(date.getTime() + offsetMin * 60000);
  const hh = shifted.getUTCHours();
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return { text: `${String(hh).padStart(2, '0')}:${mm}`, hour: hh };
}

function updateLiveClocks() {
  if (panel.hidden || !activeClockTarget) return;
  const now = new Date();
  const userOffsetMin = -now.getTimezoneOffset();
  const you = formatClock(now, userOffsetMin);
  clockYou.textContent = `${dayNightIcon(you.hour)} ${you.text}`;

  let targetOffsetMin = activeClockTarget.tz ? tzOffsetMinutes(activeClockTarget.tz, now) : null;
  if (targetOffsetMin === null) {
    targetOffsetMin = Math.round((activeClockTarget.lon ?? 0) / 15) * 60;
  }
  const there = formatClock(now, targetOffsetMin);
  clockThere.textContent = `${dayNightIcon(there.hour)} ${there.text}`;
  clockThereLabel.textContent = activeClockTarget.label || 'There';

  const diffMin = targetOffsetMin - userOffsetMin;
  if (diffMin === 0) {
    clockDiff.textContent = 'Same time as you!';
  } else {
    const absH = Math.abs(diffMin) / 60;
    const formatted = Number.isInteger(absH) ? `${absH}h` : `${absH.toFixed(1)}h`;
    clockDiff.textContent = diffMin > 0 ? `${formatted} ahead of you` : `${formatted} behind you`;
  }
}

function startClockLoop() {
  clearInterval(clockInterval);
  updateLiveClocks();
  clockInterval = setInterval(updateLiveClocks, 1000);
}

const NOVELTY_VOICE_RE = /albert|bad news|bahh|bells|boing|bubbles|cellos|eddy|flo|fred|good news|grandma|grandpa|jester|junior|kathy|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox/i;
const PREFERRED_VOICE_RE = /kyoko|lekha|tingting|yelda|kanya|yuna|luciana|melina|nora|alva|zosia|am[eé]lie|thomas|jacques|anna|alice|m[oó]nica|paulina|diego|samantha|daniel|karen|moira|tessa|majed|maged|vani|damayanti|linh|sara/i;
let activeUtterance = null;

function rankVoicesForLang(lang) {
  if (!lang || !('speechSynthesis' in window)) return [];
  const voices = window.speechSynthesis.getVoices();
  if (!voices?.length) return [];
  const target = lang.toLowerCase();
  const base = target.split('-')[0];
  return voices
    .map((v) => {
      const vLang = (v.lang || '').toLowerCase().replace('_', '-');
      const exact = vLang === target;
      const prefix = vLang.startsWith(`${base}-`) || vLang === base;
      if (!exact && !prefix) return { v, score: -1 };
      let score = exact ? 100 : 60;
      if (v.localService) score += 45; // local macOS voices never fail with network errors
      if (PREFERRED_VOICE_RE.test(v.name || '')) score += 40;
      if (/natural|enhanced|premium|neural/i.test(v.name || '')) score += 20;
      if (NOVELTY_VOICE_RE.test(v.name || '')) score -= 140;
      return { v, score };
    })
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.v);
}

function pickVoiceForLang(lang) {
  return rankVoicesForLang(lang)[0] ?? null;
}

// Preload system voices cleanly (Chrome populates them asynchronously).
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', () => {
    window.speechSynthesis.getVoices();
  });
}

function speakPhrase(romanized, nativeText = null, lang = null, tileEl = null) {
  try {
    if (!('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) synth.cancel();
    if (synth.paused) synth.resume();

    const cleanRoman = String(romanized || '').replace(/[’‘]/g, "'");
    const cleanNative = nativeText ? String(nativeText).replace(/[’‘]/g, "'") : null;
    // Try ranked matching voices (local first), then fall back unconditionally to default voice.
    const candidates = [...rankVoicesForLang(lang).slice(0, 3), null];

    const attempt = (idx) => {
      if (idx >= candidates.length) {
        if (tileEl) tileEl.classList.remove('speaking');
        return;
      }
      const voice = candidates[idx];
      const speakText = voice && cleanNative ? cleanNative : cleanRoman;
      const utter = new SpeechSynthesisUtterance(speakText);
      activeUtterance = utter;
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang || lang || '';
      } else if (lang) {
        utter.lang = lang;
      }
      utter.rate = 0.88;
      utter.volume = 1.0;

      if (tileEl) {
        tileEl.classList.add('speaking');
        tileEl.title = voice ? `Speaking with ${voice.name} (${voice.lang})` : `Speaking ${cleanRoman}`;
      }
      const done = () => {
        if (tileEl) tileEl.classList.remove('speaking');
        if (activeUtterance === utter) activeUtterance = null;
      };
      utter.onend = done;
      utter.onerror = (ev) => {
        // Ignore deliberate cancellation when the user clicks a different phrase.
        if (ev?.error === 'canceled' || ev?.error === 'interrupted') {
          done();
          return;
        }
        attempt(idx + 1);
      };
      synth.speak(utter);
    };

    attempt(0);
  } catch { /* ignore */ }
}

function renderFact(record, factId) {
  const fact = record.facts.find((f) => f.id === factId) ?? record.facts[0];
  if (!fact) return;
  activeFactId = fact.id;
  selectedPlaceCoords = fact.coordinates;

  const topicMeta = infographics.topics?.[fact.topic] ?? { color: '#9ff2cb', icon: '' };
  const regionMeta = infographics.regions?.[record.id] ?? {};
  panel.style.setProperty('--topic-accent', topicMeta.color);

  factTopic.textContent = `${record.name} · ${fact.topic}`;
  factPlace.textContent = fact.placeName;
  factText.textContent = fact.text;
  factSource.textContent = `Source: ${fact.sourceLabel} ↗`;
  factSource.href = fact.sourceUrl;

  if (Array.isArray(fact.highlights) && fact.highlights.length) {
    factHighlights.innerHTML = '';
    for (const item of fact.highlights) {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'hl-dot';
      dot.setAttribute('aria-hidden', 'true');
      const body = document.createElement('div');
      body.className = 'hl-body';
      if (item.label) {
        const strong = document.createElement('strong');
        strong.textContent = `${item.label}: `;
        body.appendChild(strong);
      }
      const span = document.createElement('span');
      span.textContent = item.detail || String(item);
      body.appendChild(span);
      li.appendChild(dot);
      li.appendChild(body);
      factHighlights.appendChild(li);
    }
    factHighlights.hidden = false;
  } else {
    factHighlights.innerHTML = '';
    factHighlights.hidden = true;
  }

  // Country-specific Pixar-style 3D character illustration card (graceful fallback if image not present).
  if (fact.image) {
    topicArt.onerror = () => {
      topicArtWrap.hidden = true;
      updatePanelScrollControls();
    };
    topicArt.onload = () => {
      topicArtWrap.hidden = false;
      updatePanelScrollControls();
    };
    topicArt.src = fact.image;
    topicArt.alt = `${record.name} — ${fact.topic}: ${fact.placeName}`;
  } else {
    topicArt.removeAttribute('src');
    topicArtWrap.hidden = true;
  }

  // Dynamic infographic widget: strictly country-specific phrases when viewing a country!
  // NEVER fall back to continent phrases (e.g. Japanese/Hindi/Mandarin/Thai) on another country!
  const climateMeta = record.climate ?? regionMeta;
  if (fact.topic === 'Language') {
    const list = selectedIsRegion
      ? (regionMeta.phrases ?? [])
      : (selectedCountryExtra?.phrases ?? []);
    if (list.length) {
      phrasesGrid.innerHTML = '';
      for (const entry of list.slice(0, 4)) {
        const [local, english, nativeText, lang] = entry;
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'phrase-tile';
        const showNative = nativeText && nativeText !== local;
        tile.innerHTML = `<span class="phrase-top"><span class="phrase-local"></span><span class="phrase-say" aria-hidden="true">🔊</span></span><span class="phrase-en"></span>`;
        tile.querySelector('.phrase-local').textContent = showNative ? `${nativeText} · ${local}` : local;
        tile.querySelector('.phrase-en').textContent = lang ? `${english} (${lang.split('-')[0].toUpperCase()})` : english;
        tile.addEventListener('click', () => speakPhrase(local, nativeText, lang, tile));
        phrasesGrid.appendChild(tile);
      }
      phrasesGrid.hidden = false;
    } else {
      phrasesGrid.hidden = true;
    }
    climateWidget.hidden = true;
  } else if (fact.topic === 'Climate' && climateMeta.tempRange) {
    const [minC, maxC] = climateMeta.tempRange;
    climateRange.textContent = `${minC}°C to ${maxC}°C`;
    const spanPct = clamp(((maxC - minC) / 60) * 100, 35, 100);
    climateTempBar.style.width = `${spanPct}%`;
    climateSunVal.textContent = `${climateMeta.sunPct ?? 70}%`;
    climateSunBar.style.width = `${climateMeta.sunPct ?? 70}%`;
    climateRainVal.textContent = `${climateMeta.rainPct ?? 50}%`;
    climateRainBar.style.width = `${climateMeta.rainPct ?? 50}%`;
    climateSeason.textContent = climateMeta.seasonLabel || '';
    climateWidget.hidden = false;
    phrasesGrid.hidden = true;
  } else {
    phrasesGrid.hidden = true;
    climateWidget.hidden = true;
  }

  for (const tab of topicTabs.querySelectorAll('.v-tab')) {
    const isActive = tab.dataset.factId === fact.id;
    tab.classList.toggle('active', isActive);
    tab.setAttribute('aria-selected', String(isActive));
  }
  panelScroll.scrollTop = 0;
  updatePanelScrollControls();
  requestAnimationFrame(updatePanelScrollControls);
  draw();
  if (activeMode === 'explore') ensureExploreRaf();
}

function populateDiscoveryFacts(record) {
  panelBody.hidden = false;
  topicTabs.innerHTML = '';
  for (const fact of record.facts) {
    const meta = infographics.topics?.[fact.topic] ?? { color: '#9ff2cb', icon: '' };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.className = 'v-tab';
    btn.dataset.factId = fact.id;
    btn.style.setProperty('--tab-color', meta.color);
    if (meta.icon) {
      const img = document.createElement('img');
      img.src = meta.icon;
      img.alt = '';
      btn.appendChild(img);
    }
    const span = document.createElement('span');
    span.textContent = fact.topic;
    btn.appendChild(span);
    btn.addEventListener('click', () => {
      sound.playOpenRegion();
      renderFact(record, fact.id);
      animateToLatLon(fact.coordinates[1], fact.coordinates[0]);
    });
    topicTabs.appendChild(btn);
  }
  renderFact(record, record.facts[0].id);
}

function applyHeroBanner(regionId, flag, eyebrow, title, isCountry = false) {
  const regionMeta = infographics.regions?.[regionId] ?? {};
  const accent = regionMeta.accent ?? '#9ff2cb';
  panel.style.setProperty('--region-accent', accent);
  const banner = el('hero-banner');
  banner.classList.toggle('is-country-hero', isCountry);

  // Show regional illustrated artwork for continent views; keep country views clean & tailored
  // so unrelated countries (e.g. Turkey / Indonesia) don't show a giant panda!
  if (!isCountry && regionMeta.image) {
    heroImage.onload = updatePanelScrollControls;
    heroImage.src = regionMeta.image;
    heroImage.alt = `${eyebrow} illustrated scene`;
    heroImage.hidden = false;
  } else {
    heroImage.removeAttribute('src');
    heroImage.hidden = true;
  }
  panelRegion.textContent = eyebrow;
  heroFlag.textContent = flag || '';
  panelTitle.textContent = title;
  heroBadge.textContent = isCountry
    ? `${eyebrow} Explorer`
    : (regionMeta.funBadge || '');
}

function highlightRegionButton(regionId) {
  for (const btn of regionButtons) {
    btn.classList.toggle('selected', btn.dataset.region === regionId);
  }
}

function openCountryPanel(country, shouldCenter = false, targetZoom = null) {
  if (!country) return;
  selectedId = country.id;
  selectedIsRegion = false;
  selectedRegionKey = country.regionId;
  const extra = countryExtras[country.iso] ?? {};
  selectedCountryExtra = extra;
  highlightRegionButton(country.regionId);

  panel.hidden = false;
  applyHeroBanner(country.regionId, extra.flag, country.continent || 'Country', country.name, true);

  countryStats.hidden = false;
  statCapital.textContent = extra.clockLabel || extra.capital || '—';
  statCapital.title = extra.capital || '';
  statPop.textContent = formatPopulation(country.population);

  activeClockTarget = {
    label: extra.clockLabel || extra.capital || country.name,
    tz: extra.tz || null,
    lon: country.center?.[0] ?? 0,
  };
  startClockLoop();

  const countryPack = countryPacks.get(country.iso);
  if (countryPack?.heroBadge) {
    heroBadge.textContent = countryPack.heroBadge;
  }
  const activeRecord = countryPack
    ? { ...countryPack, id: country.regionId }
    : discoveryById.get(country.regionId);
  if (activeRecord) {
    populateDiscoveryFacts(activeRecord);
  } else {
    activeFactId = null;
    panelBody.hidden = true;
  }

  if (shouldCenter && country.center) {
    animateToLatLon(country.center[1], country.center[0], targetZoom);
  }
  setStatus(`${extra.flag ? `${extra.flag} ` : ''}${country.name}${country.continent ? ` · ${country.continent}` : ''}`);
  draw();
}

function openRegionPanel(regionId, shouldCenter = true) {
  const featureProps = getRegionById(regionsGeoJson, regionId);
  if (!featureProps) return;
  selectedId = regionId;
  selectedIsRegion = true;
  selectedRegionKey = regionId;
  selectedCountryExtra = null;
  highlightRegionButton(regionId);

  const record = discoveryById.get(regionId);
  panel.hidden = false;
  countryStats.hidden = true;
  applyHeroBanner(regionId, '', featureProps.name, record?.title || featureProps.name);

  activeClockTarget = {
    label: featureProps.name,
    tz: null,
    lon: record?.viewpoint?.lon ?? featureProps.center?.[0] ?? 0,
  };
  startClockLoop();

  if (record) {
    populateDiscoveryFacts(record);
    if (shouldCenter) animateToLatLon(record.viewpoint.lat, record.viewpoint.lon, 0.82);
    setStatus(`${record.name}: ${record.title}`);
  }
  draw();
}

function closePanel() {
  clearInterval(clockInterval);
  activeClockTarget = null;
  selectedCountryExtra = null;
  selectedPlaceCoords = null;
  panel.hidden = true;
  panelScrollBar.hidden = true;
  activeFactId = null;
  selectedId = null;
  selectedIsRegion = false;
  selectedRegionKey = null;
  highlightRegionButton(null);
  setStatus('Drag to turn · Scroll/pinch to zoom · Tap any country.');
  draw();
}

function pickRandomCountry() {
  if (!countriesGeoJson?.features?.length) return;
  const selectable = countriesGeoJson.features
    .map((f) => f.properties)
    .filter((p) => p.selectable && p.id !== selectedId);
  // Bias slightly toward curated countries so greetings & capitals delight often!
  const curated = selectable.filter((p) => countryExtras[p.iso]?.capital);
  const pool = curated.length && Math.random() < 0.72 ? curated : selectable;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  if (!chosen) return;
  sound.playSurprise();
  openCountryPanel(chosen, true, Math.max(exploreState.diameter, 1.05));
}

function canvasPointToLatLon(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return screenToLatLon(
    (clientX - rect.left) * scaleX,
    (clientY - rect.top) * scaleY,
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

function isOverUiOverlay(vx, vy) {
  const hit = document.elementFromPoint(vx, vy);
  return Boolean(hit?.closest('#panel, #settings-sheet, .hud-top, .gesture-toolbar, .region-dock, .calibration-overlay'));
}

function findStickyControl(vx, vy, padding) {
  const target = findInteractiveAtViewport(vx, vy);
  if (target) return target;

  // A small gap beside the highlighted control should not restart a dwell.
  // An actual hit on another control still wins, and clipped content cannot be clicked.
  const previous = hoveredUiEl;
  if (!previous?.isConnected || previous.matches(':disabled') || !previous.getClientRects().length) return null;
  const bounds = previous.getBoundingClientRect();
  const scroll = previous.closest('.panel-scroll')?.getBoundingClientRect();
  if (scroll && (vy < scroll.top || vy > scroll.bottom)) return null;
  return vx >= bounds.left - padding && vx <= bounds.right + padding &&
    vy >= bounds.top - padding && vy <= bounds.bottom + padding ? previous : null;
}

function findTabletControl(vx, vy) {
  return findStickyControl(vx, vy, 18);
}

function resetTabletPointer() {
  tabletController.reset();
  tabletTurn = null;
  tabletDwellTarget = null;
  tabletDwellGraceAt = 0;
  tabletDwellPoint = null;
  hoveredCountryId = null;
  setHoverPill('');
  hideAirCursor();
  resetDwell();
}

function updateTabletPointer(now) {
  if (pointerDown || now < tabletTouchUntil) return false;

  const before = hoveredCountryId;
  const { cursor, turn } = tabletController.step(latestFrame, ({ x, y }) =>
    !isOverUiOverlay(x * window.innerWidth, y * window.innerHeight) && Boolean(normalizedPointToLatLon(x, y)));
  if (!cursor) {
    if (before !== null || !airCursorEl.hidden) resetTabletPointer();
    return before !== null;
  }
  if (turn && !tabletTurn) {
    camTarget.yaw = exploreState.yaw;
    camTarget.pitch = exploreState.pitch;
  }
  tabletTurn = turn;

  const vx = cursor.x * window.innerWidth;
  const vy = cursor.y * window.innerHeight;
  const control = cursor.pinching ? null : findTabletControl(vx, vy);
  const hit = !cursor.pinching && !control && !isOverUiOverlay(vx, vy)
    ? normalizedPointToLatLon(cursor.x, cursor.y) : null;
  const country = hit ? findCountrySmart(hit.lat, hit.lon, 1.15) : null;
  const countryId = country?.selectable ? country.id : null;
  hoveredCountryId = countryId;

  const target = control ?? (countryId !== selectedId ? countryId : null);
  const movedOnCountry = countryId && !control && tabletDwellPoint &&
    Math.hypot(vx - tabletDwellPoint.x, vy - tabletDwellPoint.y) > COUNTRY_DWELL_MOVE_PX;

  // Brief jitter off the target pauses the ring & keeps hover glow instead of restarting from zero!
  if (!target && !cursor.pinching && tabletDwellTarget && !tabletDwellFired) {
    if (!tabletDwellGraceAt) tabletDwellGraceAt = now;
    if (now - tabletDwellGraceAt < DWELL_GRACE_MS) {
      const progress = clamp((tabletDwellGraceAt - tabletDwellStartedAt) / dwellMs, 0, 1);
      setDwellRing(progress);
      updateAirCursorUI(cursor, 'Hold steady');
      return before !== hoveredCountryId;
    }
    tabletDwellTarget = null;
    tabletDwellGraceAt = 0;
    tabletDwellPoint = null;
  } else if (target === tabletDwellTarget && tabletDwellGraceAt) {
    // Returned within grace window — resume smoothly where we left off.
    tabletDwellStartedAt += (now - tabletDwellGraceAt);
    tabletDwellGraceAt = 0;
  }

  setAirHoverElement(control, now);

  if (target !== tabletDwellTarget || (movedOnCountry && !tabletDwellFired)) {
    tabletDwellTarget = target;
    tabletDwellGraceAt = 0;
    tabletDwellPoint = { x: vx, y: vy };
    tabletDwellStartedAt = Math.max(now, dwellCooldownUntil);
    tabletDwellFired = false;
  }

  let hint = turn ? 'Turning Earth' : country?.name ?? '';
  let progress = 0;
  if (target && !tabletDwellFired && now >= tabletDwellStartedAt) {
    const elapsed = now - tabletDwellStartedAt;
    progress = elapsed / dwellMs;
    const seconds = Math.max(1, Math.ceil((dwellMs - elapsed) / 1000));
    hint = control ? `Hold ${seconds}s` : `${country.name} · ${seconds}s`;
    if (progress >= 1) {
      tabletDwellFired = true;
      tabletDwellGraceAt = 0;
      dwellCooldownUntil = now + DWELL_COOLDOWN_MS;
      flashDwellFired();
      if (control) {
        sound.playDwellClick();
        control.click();
      } else {
        sound.playOpenRegion();
        openCountryPanel(country, false);
      }
      return true;
    }
  }
  setDwellRing(progress);
  updateAirCursorUI(cursor, hint);
  return before !== hoveredCountryId;
}

function stopCamera() {
  cameraGeneration += 1;
  clearExploreTimers();
  frameTicket?.stop();
  frameTicket = null;
  detectPacer.reset();
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  if (landmarker) landmarker.close();
  landmarker = undefined;
  cameraActive = false;
  lastDetectAt = 0;
  lastCameraFrameAt = 0;
  wasCamMoving = false;
  perfStats.delegate = '—';
  perfStats.modelMs = 0;
  perfStats.slowSeconds = 0;
  video.srcObject = null;
  video.hidden = true;
  latestFrame = emptyFrame;
  hideAirCursor();
  if (cameraReachBox) cameraReachBox.hidden = true;
  if (settingsDiag && !settingsSheet.hidden) settingsDiag.textContent = 'Camera idle';
  if (isTabletCamera()) resetTabletPointer();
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
  if (isTabletCamera()) resetTabletPointer();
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
    let needsDraw = false;
    const tablet = isTabletCamera();
    const frameStep = lastCameraFrameAt ? Math.min(50, now - lastCameraFrameAt) / 1000 : 0;
    lastCameraFrameAt = now;

    const rawFrameMs = perfStats.lastFrameAt ? now - perfStats.lastFrameAt : 0;
    perfStats.lastFrameAt = now;
    if (rawFrameMs > 0 && rawFrameMs < 500) {
      perfStats.fps += (1000 / rawFrameMs - perfStats.fps) * 0.1;
      if (isMobile) {
        if (rawFrameMs > 48) {
          perfStats.slowSeconds += rawFrameMs / 1000;
          const next = nextQualityGrade(perfStats.grade, perfStats.slowSeconds);
          if (next !== perfStats.grade) {
            perfStats.grade = next;
            perfStats.slowSeconds = 0;
            renderer?.setQualityGrade(next);
          }
        } else {
          perfStats.slowSeconds = Math.max(0, perfStats.slowSeconds - rawFrameMs / 2000);
        }
      }
    }

    const trackingTimeout = Math.max(TABLET_TRACKING_TIMEOUT_MS, perfStats.modelMs * 2 + 120);
    if (tablet && now - lastDetectAt >= trackingTimeout && tabletController.cursor) {
      needsDraw = hoveredCountryId !== null;
      resetTabletPointer();
    }

    if (detectPacer.due(now) && (frameTicket ? frameTicket.take() : (video.readyState >= 2 && video.currentTime !== lastVideoTime))) {
      lastVideoTime = video.currentTime;
      lastDetectAt = now;
      const t0 = performance.now();
      const detection = landmarker.detectForVideo(video, now);
      const modelMs = performance.now() - t0;
      detectPacer.finish(t0, modelMs);
      perfStats.modelMs = perfStats.modelMs ? perfStats.modelMs * 0.8 + modelMs * 0.2 : modelMs;
      latestFrame = cameraFrame(detection, video.videoWidth, video.videoHeight, now);
      needsDraw ||= !tablet || calibrating;

      if (calibrating) {
        const result = calibrator.update(latestFrame);
        updateCalibrationUI(result);
        if (result.step === 'done' && result.profile) {
          activeCalibration = result.profile;
          saveCalibration(activeCalibration);
          updateProfileUI();
          closeCalibration();
        }
      } else if (tablet) {
        needsDraw = updateTabletPointer(now) || needsDraw;
      } else {
        // Lock the background globe whenever the hand cursor is over the panel or any HUD dock.
        const prevX = airController.cursor.visible ? airController.cursor.x * window.innerWidth : null;
        const prevY = airController.cursor.visible ? airController.cursor.y * window.innerHeight : null;
        const overUiBefore = prevX !== null && prevY !== null && isOverUiOverlay(prevX, prevY);

        const res = airController.step(latestFrame, { lockGlobe: overUiBefore });
        exploreState.pinches = res.pinches;

        const vx = res.cursor.x * window.innerWidth;
        const vy = res.cursor.y * window.innerHeight;
        const overUi = res.cursor.visible && isOverUiOverlay(vx, vy);

        let uiTarget = null;
        if (res.cursor.visible && res.mode !== 'zooming' && res.mode !== 'rotating') {
          uiTarget = findStickyControl(vx, vy, 14);
        }

        let dwellLabel = '';
        let inUiGrace = false;
        if (!uiTarget && hoveredUiEl && dwellStartAt && res.cursor.visible && res.mode === 'pointing') {
          if (!dwellGraceAt) dwellGraceAt = now;
          if (now - dwellGraceAt < DWELL_GRACE_MS) {
            inUiGrace = true;
            const progress = clamp((dwellGraceAt - dwellStartAt) / dwellMs, 0, 1);
            setDwellRing(progress);
            dwellLabel = 'Hold steady';
          } else {
            dwellGraceAt = 0;
          }
        }
        if (!inUiGrace) {
          if (uiTarget && uiTarget === hoveredUiEl && dwellGraceAt) {
            dwellStartAt += (now - dwellGraceAt);
            dwellGraceAt = 0;
          }
          setAirHoverElement(uiTarget, now);
        }

        if (uiTarget && now >= dwellCooldownUntil) {
          // Reset country dwell when switching to a UI button.
          dwellCountryId = null;
          countryDwellStartAt = 0;
          countryDwellGraceAt = 0;
          if (!dwellStartAt) dwellStartAt = now;
          const elapsed = now - dwellStartAt;
          const progress = elapsed / dwellMs;
          setDwellRing(progress);
          const secsLeft = Math.max(1, Math.ceil((dwellMs - elapsed) / 1000));
          dwellLabel = `Hold ${secsLeft}s`;
          if (progress >= 1) {
            const target = uiTarget;
            dwellCooldownUntil = now + DWELL_COOLDOWN_MS;
            resetDwell();
            flashDwellFired();
            sound.playDwellClick();
            target.click();
          }
        } else if (!inUiGrace) {
          // Only reset UI button dwell — DO NOT wipe country hover-dwell state!
          dwellStartAt = 0;
          dwellGraceAt = 0;
        }

        // Drive smooth dt-normalized targets — scaled by user Rotate/Zoom sensitivity, locked while over UI.
        if (res.rotate && !overUi && !overUiBefore && !uiTarget) {
          camTarget.yaw = wrapYaw(camTarget.yaw + res.rotate.dx * 1.85 * userSettings.rotateSensitivity);
          camTarget.pitch = clamp(camTarget.pitch + res.rotate.dy * 1.45 * userSettings.rotateSensitivity, MIN_PITCH, MAX_PITCH);
        }

        if (res.zoomDelta && !overUi && !overUiBefore) {
          camTarget.diameter = clamp(camTarget.diameter + res.zoomDelta * 1.65 * userSettings.zoomSensitivity, 0.26, 2.80);
        }

        let cursorHint = '';
        if (res.mode === 'zooming' && !overUi && !overUiBefore) {
          hoveredCountryId = null;
          dwellCountryId = null;
          countryDwellStartAt = 0;
          setHoverPill(`Zoom ${Math.round(exploreState.diameter * 100)}%`);
          cursorHint = 'Pull apart to zoom';
        } else if (uiTarget || inUiGrace) {
          hoveredCountryId = null;
          dwellCountryId = null;
          countryDwellStartAt = 0;
          setHoverPill('');
          cursorHint = dwellLabel || 'Selected';
        } else if (overUi) {
          hoveredCountryId = null;
          dwellCountryId = null;
          countryDwellStartAt = 0;
          setHoverPill('');
          cursorHint = '';
        } else if (res.cursor.visible) {
          const hit = normalizedPointToLatLon(res.cursor.x, res.cursor.y);
          const country = hit ? findCountrySmart(hit.lat, hit.lon, 1.15) : null;
          const flag = country ? countryExtras[country.iso]?.flag : '';
          hoveredCountryId = country?.selectable ? country.id : null;
          setHoverPill(country ? `${flag ? `${flag} ` : ''}${country.name}` : '');

          if (res.mode === 'rotating') {
            dwellCountryId = null;
            countryDwellStartAt = 0;
            setDwellRing(0);
            cursorHint = 'Turning Earth';
          } else if (country?.selectable && country.id !== selectedId && now >= dwellCooldownUntil) {
            // Smooth hover-dwell ring on countries (with brief grace period so tiny wobbles don't reset!).
            if (dwellCountryId === country.id && countryDwellGraceAt) {
              countryDwellStartAt += (now - countryDwellGraceAt);
              countryDwellGraceAt = 0;
            } else if (dwellCountryId !== country.id) {
              dwellCountryId = country.id;
              countryDwellStartAt = now;
              countryDwellGraceAt = 0;
            }
            const elapsed = now - countryDwellStartAt;
            const progress = elapsed / dwellMs;
            setDwellRing(progress);
            const secsLeft = Math.max(1, Math.ceil((dwellMs - elapsed) / 1000));
            cursorHint = `${flag ? `${flag} ` : ''}${country.name} · ${secsLeft}s`;
            if (progress >= 1) {
              dwellCooldownUntil = now + DWELL_COOLDOWN_MS + 250;
              resetDwell();
              flashDwellFired();
              sound.playOpenRegion();
              openCountryPanel(country, false);
            }
          } else {
            if (dwellCountryId && countryDwellStartAt && !country?.selectable) {
              if (!countryDwellGraceAt) countryDwellGraceAt = now;
              if (now - countryDwellGraceAt < DWELL_GRACE_MS) {
                setDwellRing(clamp((countryDwellGraceAt - countryDwellStartAt) / dwellMs, 0, 1));
                cursorHint = 'Hold steady';
              } else {
                dwellCountryId = null;
                countryDwellStartAt = 0;
                countryDwellGraceAt = 0;
                setDwellRing(0);
              }
            } else {
              dwellCountryId = null;
              countryDwellStartAt = 0;
              countryDwellGraceAt = 0;
              setDwellRing(0);
              if (country?.selectable) {
                cursorHint = `${flag ? `${flag} ` : ''}${country.name}`;
              }
            }
          }
        } else {
          hoveredCountryId = null;
          dwellCountryId = null;
          countryDwellStartAt = 0;
          setHoverPill('');
        }

        updateAirCursorUI(res.cursor, cursorHint);

        if (res.select) {
          const targetBtn = findInteractiveAtViewport(
            res.select.x * window.innerWidth,
            res.select.y * window.innerHeight,
          );
          if (targetBtn) {
            dwellCooldownUntil = now + DWELL_COOLDOWN_MS;
            resetDwell();
            flashDwellFired();
            sound.playDwellClick();
            targetBtn.click();
          } else if (!isOverUiOverlay(res.select.x * window.innerWidth, res.select.y * window.innerHeight)) {
            const hit = normalizedPointToLatLon(res.select.x, res.select.y);
            const country = hit ? findCountrySmart(hit.lat, hit.lon, 1.25) : null;
            if (country?.selectable) {
              dwellCooldownUntil = now + DWELL_COOLDOWN_MS;
              resetDwell();
              flashDwellFired();
              sound.playOpenRegion();
              // Double-pinch zooms straight into small countries like Fiji or Thailand!
              const zoomTo = res.doubleSelect ? Math.max(exploreState.diameter, 1.45) : null;
              openCountryPanel(country, Boolean(res.doubleSelect), zoomTo);
              if (res.doubleSelect) syncCamTargets();
            }
          }
        }
      }
    }

    if (!cameraActive) return;

    // Tablet turns are rates applied per display frame. Releasing the pinch stops immediately.
    let isMoving = false;
    if (!calibrating) {
      if (tabletTurn && (tabletTurn.yaw || tabletTurn.pitch)) {
        camTarget.yaw = exploreState.yaw = wrapYaw(exploreState.yaw + tabletTurn.yaw * frameStep);
        const pitch = clamp(exploreState.pitch + tabletTurn.pitch * frameStep, MIN_PITCH, MAX_PITCH);
        isMoving = tabletTurn.yaw !== 0 || pitch !== exploreState.pitch;
        camTarget.pitch = exploreState.pitch = pitch;
        needsDraw ||= isMoving;
      }
      const yawDiff = shortestYawDelta(exploreState.yaw, camTarget.yaw);
      const pitchDiff = camTarget.pitch - exploreState.pitch;
      const diamDiff = camTarget.diameter - exploreState.diameter;
      if (Math.abs(yawDiff) > 0.0005 || Math.abs(pitchDiff) > 0.0005 || Math.abs(diamDiff) > 0.0005) {
        // dt-normalized smoothing so 30fps tablets feel just as snappy & close as 60fps laptops!
        const dtSec = frameStep > 0 ? frameStep : 1 / 60;
        const rotAlpha = 1 - Math.exp(-dtSec * 16);
        const zoomAlpha = 1 - Math.exp(-dtSec * 14);
        exploreState.yaw = wrapYaw(exploreState.yaw + yawDiff * rotAlpha);
        exploreState.pitch = clamp(exploreState.pitch + pitchDiff * rotAlpha, MIN_PITCH, MAX_PITCH);
        exploreState.diameter = clamp(exploreState.diameter + diamDiff * zoomAlpha, 0.26, 2.80);
        isMoving = true;
        needsDraw = true;
      }
      if (activeFactId && !needsDraw && now - lastPulseDrawAt >= PULSE_INTERVAL_MS) {
        lastPulseDrawAt = now;
        needsDraw = true;
      }
    }

    // One crisp settle frame after motion stops on mobile/tablet.
    if (wasCamMoving && !isMoving) needsDraw = true;
    wasCamMoving = isMoving;

    if (needsDraw) draw(isMoving || (tablet && pointerDown));
    updatePerfHud(now);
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
      video: recommendedVideoConstraints(isMobile),
      audio: false,
    });
    if (attempt !== cameraGeneration) {
      opened.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = opened;
    const targetHands = isTabletCamera() ? 1 : 2;
    const { landmarker: model, delegate } = await loadHandLandmarker({ isMobile, numHands: targetHands });
    if (attempt !== cameraGeneration) {
      model.close();
      return;
    }
    landmarker = model;
    perfStats.delegate = delegate;
    perfStats.numHands = targetHands;
    detectPacer.reset();
    video.srcObject = stream;
    await video.play();
    if (attempt !== cameraGeneration) return;
    perfStats.cameraInfo = await tuneCameraExposure(stream);
    frameTicket?.stop();
    frameTicket = cameraFrames(video);
    video.hidden = false;
    cameraActive = true;
    lastVideoTime = -1;
    perfStats.lastFrameAt = 0;
    updateModeButtons();
    if (cameraReachBox && !settingsSheet.hidden) cameraReachBox.hidden = false;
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
  if (isTabletCamera() || (next === 'camera' && tabletCameraSelected)) {
    resetTabletPointer();
    pointerDown = false;
    pointerId = null;
    tabletTouchUntil = 0;
    canvas.classList.remove('dragging');
  }
  if (next === 'explore') {
    stopCamera();
    closeCalibration();
  }
  clearExploreTimers();
  stopInertia();
  syncCamTargets();
  activeMode = next;
  hoveredCountryId = null;
  setHoverPill('');
  hideAirCursor();

  if (next === 'explore') {
    setStatus('Drag to turn · Scroll/pinch to zoom · Tap any country.');
    draw(false);
    if (activeFactId) scheduleIdlePulse();
  } else {
    airController.reset();
    if (!cameraActive) startCamera();
    else loopRaf = requestAnimationFrame(cameraLoop);
    draw(false);
  }
  updateModeButtons();
}

// Event wiring
modeExploreBtn.addEventListener('click', () => switchMode('explore'));
modeCameraBtn.addEventListener('click', () => switchMode('camera'));
tabletCameraBtn.addEventListener('click', () => {
  tabletCameraSelected = !tabletCameraSelected;
  resetTabletPointer();
  airController.reset();
  syncCamTargets();
  updateModeButtons();
  void syncLandmarkerHands();
  draw();
});
for (const button of tabletZoomButtons) {
  button.addEventListener('click', () => {
    const step = 0.22 * userSettings.zoomSensitivity;
    const factor = button.dataset.zoom === 'in' ? 1 + step : 1 / (1 + step);
    camTarget.diameter = clamp(camTarget.diameter * factor, 0.26, 2.80);
    if (!cameraActive) {
      exploreState.diameter = camTarget.diameter;
      draw();
    }
  });
}
settingsBtn.addEventListener('click', () => setSettingsOpen(settingsSheet.hidden));
settingsCloseBtn.addEventListener('click', () => setSettingsOpen(false));
settingsResetBtn.addEventListener('click', () => {
  userSettings = { ...DEFAULT_USER_SETTINGS };
  applyUserSettings(true);
});
setRotateInput.addEventListener('input', () => {
  userSettings.rotateSensitivity = Number(setRotateInput.value);
  applyUserSettings(true);
});
setZoomInput.addEventListener('input', () => {
  userSettings.zoomSensitivity = Number(setZoomInput.value);
  applyUserSettings(true);
});
setPinchInput.addEventListener('input', () => {
  userSettings.pinchSensitivity = Number(setPinchInput.value);
  applyUserSettings(true);
});
setReachInput.addEventListener('input', () => {
  userSettings.reachMargin = Number(setReachInput.value);
  applyUserSettings(true);
});
surpriseBtn.addEventListener('click', pickRandomCountry);

soundToggleBtn.addEventListener('click', () => {
  const next = !sound.enabled;
  sound.setEnabled(next);
  soundToggleBtn.classList.toggle('active', next);
  soundToggleBtn.setAttribute('aria-pressed', String(next));
  soundToggleBtn.setAttribute('aria-label', next ? 'Mute sound' : 'Enable sound');
});

factPlaceBtn.addEventListener('click', () => {
  if (!selectedPlaceCoords) return;
  sound.playOpenRegion();
  animateToLatLon(selectedPlaceCoords[1], selectedPlaceCoords[0], Math.max(exploreState.diameter, 1.15));
});

for (const btn of dwellButtons) {
  btn.addEventListener('click', () => {
    dwellMs = Number(btn.dataset.dwell);
    try { localStorage.setItem(DWELL_STORAGE_KEY, String(dwellMs)); } catch { /* ignore */ }
    updateDwellUI();
  });
}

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
  airController.reset();
  if (isTabletCamera()) resetTabletPointer();
  if (activeMode === 'camera') {
    const home = orientationForLatLon(-24, 145);
    camTarget.yaw = home.yaw;
    camTarget.pitch = home.pitch;
    camTarget.diameter = defaultDiameter();
  } else {
    animateToLatLon(-24, 145, defaultDiameter());
  }
  draw();
});

fullscreenBtn.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { /* ignore */ }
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
function scrollCountryDetails(direction) {
  const height = panelScroll.clientHeight;
  const tablet = isTabletCamera();
  const step = tablet ? height - Math.min(32, height * 0.25) : Math.max(140, Math.round(height * 0.65));
  panelScroll.scrollBy({ top: direction * step, behavior: tablet ? 'auto' : 'smooth' });
}
panelScrollUp.addEventListener('click', () => scrollCountryDetails(-1));
panelScrollDown.addEventListener('click', () => scrollCountryDetails(1));
panelScroll.addEventListener('scroll', updatePanelScrollControls, { passive: true });

for (const btn of regionButtons) {
  btn.addEventListener('click', () => {
    sound.playOpenRegion();
    openRegionPanel(btn.dataset.region, true);
  });
}

// Keyboard shortcuts for effortless laptop/TV navigation
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (e.key === 'Escape' && !settingsSheet.hidden) setSettingsOpen(false);
  else if (e.key === 'Escape' && !panel.hidden) closePanel();
  else if (e.key === 'r' || e.key === 'R') recenterBtn.click();
  else if (e.key === 's' || e.key === 'S') pickRandomCountry();
  else if (e.key === 'ArrowLeft') { stopInertia(); exploreState.yaw = wrapYaw(exploreState.yaw + 0.14); draw(); }
  else if (e.key === 'ArrowRight') { stopInertia(); exploreState.yaw = wrapYaw(exploreState.yaw - 0.14); draw(); }
  else if (e.key === 'ArrowUp') { stopInertia(); exploreState.pitch = clamp(exploreState.pitch + 0.10, MIN_PITCH, MAX_PITCH); draw(); }
  else if (e.key === 'ArrowDown') { stopInertia(); exploreState.pitch = clamp(exploreState.pitch - 0.10, MIN_PITCH, MAX_PITCH); draw(); }
});

// Tablet Camera accepts direct touch while the air pointer is suspended.
canvas.addEventListener('pointerdown', (e) => {
  if (!countriesGeoJson) return;
  if (activeMode !== 'explore') {
    if (!isTabletCamera() || e.pointerType !== 'touch' || pointerDown || calibrating) return;
    const clearHighlight = hoveredCountryId !== null;
    resetTabletPointer();
    syncCamTargets();
    if (clearHighlight) draw();
  }
  animatingView = null;
  stopInertia();
  pointerDown = true;
  pointerId = e.pointerId;
  pointerStart = { x: e.clientX, y: e.clientY };
  pointerLast = { x: e.clientX, y: e.clientY };
  pointerLastTime = performance.now();
  dragVelYaw = 0;
  dragVelPitch = 0;
  pointerDragged = false;
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  const tablet = isTabletCamera();
  if (!countriesGeoJson || (activeMode !== 'explore' && !(tablet && e.pointerId === pointerId))) return;
  if (pointerDown && e.pointerId === pointerId) {
    const now = performance.now();
    const totalMove = Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y);
    if (totalMove > 6) pointerDragged = true;
    const dx = e.clientX - pointerLast.x;
    const dy = e.clientY - pointerLast.y;
    const dt = Math.max(0.004, (now - pointerLastTime) / 1000);
    pointerLast = { x: e.clientX, y: e.clientY };
    pointerLastTime = now;
    if (pointerDragged) {
      canvas.classList.add('dragging');
      const rect = canvas.getBoundingClientRect();
      const scale = Math.max(180, rect.height * exploreState.diameter * 0.5);
      const dyaw = (dx / scale) * userSettings.rotateSensitivity;
      const dpitch = (dy / scale) * userSettings.rotateSensitivity;
      exploreState.yaw = wrapYaw(exploreState.yaw + dyaw);
      exploreState.pitch = clamp(exploreState.pitch + dpitch, MIN_PITCH, MAX_PITCH);
      if (tablet) syncCamTargets();
      dragVelYaw = dragVelYaw * 0.55 + (dyaw / dt) * 0.45;
      dragVelPitch = dragVelPitch * 0.55 + (dpitch / dt) * 0.45;
      draw(true);
    }
    return;
  }

  const hit = canvasPointToLatLon(e.clientX, e.clientY);
  const country = hit ? findCountrySmart(hit.lat, hit.lon, 0.85) : null;
  const flag = country ? countryExtras[country.iso]?.flag : '';
  const nextHover = country?.selectable ? country.id : null;
  setHoverPill(country ? `${flag ? `${flag} ` : ''}${country.name}${country.continent ? ` · ${country.continent}` : ''}` : '');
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
  const tablet = isTabletCamera();
  if (tablet) tabletTouchUntil = performance.now() + 450;
  if (wasDrag && activeMode === 'explore') {
    inertia.vyaw = clamp(dragVelYaw, -4.5, 4.5);
    inertia.vpitch = clamp(dragVelPitch, -2.5, 2.5);
    inertia.lastAt = performance.now();
    ensureExploreRaf();
  } else if (!wasDrag && (activeMode === 'explore' || tablet) && countriesGeoJson) {
    const hit = canvasPointToLatLon(e.clientX, e.clientY);
    const country = hit ? findCountrySmart(hit.lat, hit.lon, 0.95) : null;
    if (country?.selectable) {
      sound.playOpenRegion();
      openCountryPanel(country, false);
    }
  } else if (tablet) {
    draw();
  }
});

canvas.addEventListener('pointercancel', (e) => {
  if (isTabletCamera() && e.pointerId !== pointerId) return;
  pointerDown = false;
  pointerId = null;
  canvas.classList.remove('dragging');
  if (isTabletCamera()) {
    tabletTouchUntil = performance.now() + 450;
    draw();
  }
});

canvas.addEventListener('dblclick', (e) => {
  if (activeMode !== 'explore' || !countriesGeoJson) return;
  const hit = canvasPointToLatLon(e.clientX, e.clientY);
  const country = hit ? findCountrySmart(hit.lat, hit.lon, 1.0) : null;
  if (country?.selectable) {
    sound.playOpenRegion();
    openCountryPanel(country, true, Math.max(exploreState.diameter, 1.45));
  }
});

canvas.addEventListener('wheel', (e) => {
  if (activeMode !== 'explore' || !countriesGeoJson) return;
  e.preventDefault();
  const step = 0.12 * userSettings.zoomSensitivity;
  const factor = e.deltaY < 0 ? 1 + step : 1 / (1 + step);
  exploreState.diameter = clamp(exploreState.diameter * factor, 0.26, 2.80);
  draw(true);
  clearTimeout(wheelSettleTimer);
  wheelSettleTimer = setTimeout(() => {
    wheelSettleTimer = 0;
    draw(false);
  }, 120);
}, { passive: false });

canvas.addEventListener('pointerleave', () => {
  if (pointerDown) return;
  hoveredCountryId = null;
  setHoverPill('');
  canvas.classList.remove('pointer-land');
  draw();
});

new ResizeObserver(() => {
  draw(false);
  updatePanelScrollControls();
}).observe(stage);
new ResizeObserver(updatePanelScrollControls).observe(panel);
const tabletLayoutObserver = new ResizeObserver(() => {
  if (!isTabletCamera()) return;
  updateTabletLayout();
  updatePanelScrollControls();
});
tabletLayoutObserver.observe(hud);
tabletLayoutObserver.observe(bottomControls);
window.addEventListener('pagehide', stopCamera);

async function loadBestTexture() {
  try {
    return await loadGlobeTexture(new URL('../assets/earth-4k.jpg', import.meta.url));
  } catch {
    return loadGlobeTexture(new URL('../assets/earth.jpg', import.meta.url));
  }
}

try {
  const [texture, regionsRes, countriesRes, extrasRes, infoRes, ...regionRecords] = await Promise.all([
    loadBestTexture(),
    fetch(new URL('../data/geography/regions.geojson', import.meta.url)),
    fetch(new URL('../data/geography/countries.geojson', import.meta.url)),
    fetch(new URL('../data/geography/country-extras.json', import.meta.url)),
    fetch(new URL('../data/discovery/infographics.json', import.meta.url)),
    ...REGION_IDS.map((id) =>
      fetch(new URL(`../data/discovery/regions/${id}.json`, import.meta.url))
        .then((r) => {
          if (!r.ok) throw new Error(`Could not load ${id}.json`);
          return r.json();
        })),
  ]);
  if (!regionsRes.ok) throw new Error('Could not load regions.geojson');
  if (!countriesRes.ok) throw new Error('Could not load countries.geojson');
  if (!extrasRes.ok) throw new Error('Could not load country-extras.json');
  if (!infoRes.ok) throw new Error('Could not load infographics.json');

  regionsGeoJson = await regionsRes.json();
  countriesGeoJson = await countriesRes.json();
  countryExtras = await extrasRes.json();
  infographics = await infoRes.json();
  for (const record of regionRecords) discoveryById.set(record.id, record);

  // Load verified all-country content FIRST (covers all 177 countries × 5 tabs — zero continent fallback!),
  // then overlay dedicated flagship country packs (IND, JPN, TUR, AUS, BRA, FRA) with Pixar-style artwork.
  try {
    const allRes = await fetch(new URL('../data/discovery/all-countries.json', import.meta.url));
    if (allRes.ok) {
      const allPacks = await allRes.json();
      for (const [iso, pack] of Object.entries(allPacks)) {
        countryPacks.set(iso, pack);
      }
    }
  } catch { /* ignore */ }

  try {
    const idxRes = await fetch(new URL('../data/discovery/countries/index.json', import.meta.url));
    if (idxRes.ok) {
      const { countries: packIsos = [] } = await idxRes.json();
      const loaded = await Promise.all(
        packIsos.map((iso) =>
          fetch(new URL(`../data/discovery/countries/${iso.toLowerCase()}.json`, import.meta.url))
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)),
      );
      for (const pack of loaded) {
        if (pack?.iso) countryPacks.set(pack.iso, pack);
      }
    }
  } catch { /* fallback gracefully to all-countries / regional packs */ }

  const maskW = isMobile ? 512 : 1024;
  const maskH = isMobile ? 256 : 512;
  const countryMask = buildRegionMask(countriesGeoJson, maskW, maskH);
  renderer = new GlobeRenderer(canvas, texture, countryMask, { isMobile, glCanvas: glCanvasEl });
  renderer.setGeoJson(countriesGeoJson, regionsGeoJson);
  updateProfileUI();
  updateDwellUI();
  updateModeButtons();
  modeCameraBtn.disabled = false;
  setStatus('Drag to turn · Scroll/pinch to zoom · Tap any country.');
  draw();

  // Support optional deep-link query params (?country=JPN or ?region=oceania&topic=Climate).
  const params = new URLSearchParams(window.location.search);
  const countryParam = params.get('country')?.toUpperCase();
  const regionParam = params.get('region')?.toLowerCase();
  const topicParam = params.get('topic');
  if (countryParam) {
    const feat = countriesGeoJson.features.find((f) => f.properties.iso === countryParam);
    if (feat) openCountryPanel(feat.properties, true, 1.0);
  } else if (regionParam && discoveryById.has(regionParam)) {
    openRegionPanel(regionParam, true);
  }
  if (topicParam && selectedRegionKey) {
    const rec = (countryParam && countryPacks.get(countryParam))
      ? { ...countryPacks.get(countryParam), id: selectedRegionKey }
      : discoveryById.get(selectedRegionKey);
    const match = rec?.facts?.find((f) => f.topic.toLowerCase() === topicParam.toLowerCase());
    if (match) renderFact(rec, match.id);
  }
} catch (error) {
  setStatus(`Could not initialize Globe Explorer. ${error.message}`);
}
