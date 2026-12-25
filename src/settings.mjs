// Persistent user-adjustable controls for globe sensitivity, pinch ease, and camera reach zone.

const STORAGE_KEY = 'gesture-globe-settings-v1';

export const DEFAULT_USER_SETTINGS = {
  rotateSensitivity: 1.2, // 0.4 .. 2.5 (applies to mouse/touch drag & hand rotation)
  zoomSensitivity: 1.2,   // 0.4 .. 2.5 (applies to wheel, 2-hand pinch & zoom buttons)
  pinchSensitivity: 1.0,  // 0.6 .. 1.6 (>1 = easier pinch trigger at TV distance)
  reachMargin: 0.18,      // 0.04 .. 0.30 (higher = smaller inner camera box reaches screen edges)
};

export const SETTING_LIMITS = {
  rotateSensitivity: [0.4, 2.5],
  zoomSensitivity: [0.4, 2.5],
  pinchSensitivity: [0.6, 1.6],
  reachMargin: [0.04, 0.30],
};

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function normalizeUserSettings(raw = {}, fallback = DEFAULT_USER_SETTINGS) {
  const pick = (key) => {
    const [min, max] = SETTING_LIMITS[key];
    const n = Number(raw?.[key]);
    return Number.isFinite(n) ? Number(clamp(n, min, max).toFixed(2)) : fallback[key];
  };
  return {
    rotateSensitivity: pick('rotateSensitivity'),
    zoomSensitivity: pick('zoomSensitivity'),
    pinchSensitivity: pick('pinchSensitivity'),
    reachMargin: pick('reachMargin'),
  };
}

export function loadUserSettings(storage = globalThis.localStorage, defaults = DEFAULT_USER_SETTINGS) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return { ...defaults };
    return normalizeUserSettings(JSON.parse(raw), defaults);
  } catch {
    return { ...defaults };
  }
}

export function saveUserSettings(next, storage = globalThis.localStorage) {
  const clean = normalizeUserSettings(next);
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch { /* ignore storage quota errors */ }
  return clean;
}

/**
 * Computes effective pinch thresholds from a calibrated base config + user pinchSensitivity.
 * Higher pinchSensitivity (> 1) makes pinches engage more gently (helpful on tablets / far from TV).
 */
export function applyPinchSensitivity(baseConfig, pinchSensitivity = 1.0) {
  const scale = clamp(Number(pinchSensitivity) || 1, 0.6, 1.6);
  const delta = (scale - 1) * 0.20;
  return {
    ...baseConfig,
    pinchEnter: clamp(baseConfig.pinchEnter + delta, 0.16, 0.50),
    pinchExit: clamp(baseConfig.pinchExit + delta, 0.24, 0.64),
  };
}

/** Maps a raw camera point inside the inner margin box cleanly to 0..1 screen coordinates. */
export function mapReachPoint(point, marginX = 0, marginY = marginX) {
  const mx = clamp(marginX, 0, 0.35);
  const my = clamp(marginY, 0, 0.35);
  const spanX = Math.max(0.25, 1 - mx * 2);
  const spanY = Math.max(0.25, 1 - my * 2);
  return {
    x: clamp((point.x - mx) / spanX, 0, 0.9999),
    y: clamp((point.y - my) / spanY, 0, 0.9999),
  };
}
