export const TAU = 2 * Math.PI;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const MIN_PITCH = -78 * DEG;
export const MAX_PITCH = 78 * DEG;

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function wrapLonDeg(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function wrapYaw(yaw) {
  return ((((yaw + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
}

export function orientationForLatLon(latDeg, lonDeg) {
  return {
    yaw: wrapYaw(-lonDeg * DEG),
    pitch: clamp(latDeg * DEG, MIN_PITCH, MAX_PITCH),
  };
}

export function shortestYawDelta(fromYaw, toYaw) {
  return wrapYaw(toYaw - fromYaw);
}

/**
 * Inverse orthographic projection: maps a canvas pixel (px, py) to { lat, lon }
 * in degrees using the exact same orientation (yaw, pitch) and framing (x, y, diameter)
 * as GlobeRenderer. Returns null when the point lies outside the globe disk.
 */
export function screenToLatLon(px, py, width, height, state) {
  if (!state.visible || !width || !height || state.diameter <= 0) return null;
  const radius = (state.diameter * height) / 2;
  const cx = state.x * width;
  const cy = state.y * height;
  const x = (px - cx) / radius;
  const y = (cy - py) / radius;
  const r2 = x * x + y * y;
  if (r2 > 1) return null;

  const z = Math.sqrt(Math.max(0, 1 - r2));
  const pitch = state.pitch ?? 0.15;
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const y0 = y * cosP + z * sinP;
  const z0 = z * cosP - y * sinP;
  const lat = Math.asin(clamp(y0, -1, 1)) * RAD;
  const dLon = Math.atan2(x, z0) * RAD;
  const centerLon = -state.yaw * RAD;
  return { lat, lon: wrapLonDeg(centerLon + dLon) };
}

/**
 * Forward orthographic projection: maps { lat, lon } in degrees to canvas pixels
 * { x, y, z, visible }. Points on the far hemisphere have visible: false (z <= 0).
 */
export function latLonToScreen(latDeg, lonDeg, width, height, state) {
  const lat = latDeg * DEG;
  const centerLon = -state.yaw;
  const dLon = lonDeg * DEG - centerLon;
  const cosLat = Math.cos(lat);
  const x0 = cosLat * Math.sin(dLon);
  const y0 = Math.sin(lat);
  const z0 = cosLat * Math.cos(dLon);

  const pitch = state.pitch ?? 0.15;
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const x = x0;
  const y = y0 * cosP - z0 * sinP;
  const z = y0 * sinP + z0 * cosP;

  const radius = (state.diameter * height) / 2;
  const cx = state.x * width;
  const cy = state.y * height;
  return {
    x: cx + x * radius,
    y: cy - y * radius,
    z,
    visible: Boolean(state.visible) && z > 0.02,
  };
}
