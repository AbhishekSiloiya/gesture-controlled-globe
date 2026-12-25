// Lightweight mobile/TV performance & tracking primitives adapted from AR-Games (zero-build ES module).

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/**
 * Hard pixel budget for WebGL + 2D overlay canvases so large 2x/3x tablets
 * stay smooth during AirPlay/HDMI mirroring.
 */
export function renderQuality(isMobile, grade, width, height, dpr) {
  const safeDpr = Math.max(0.1, dpr || 1);
  if (!isMobile) {
    return { grade: 0, lean: false, ratio: Math.min(2, safeDpr), maxPixels: Infinity };
  }
  const level = clamp(Math.round(grade || 0), 0, 2);
  const maxPixels = level >= 2 ? 576_000 : level === 1 ? 921_600 : 1_100_000;
  const dprCap = level >= 2 ? 0.8 : level === 1 ? 1.0 : 1.15;
  const budgetRatio = Math.sqrt(maxPixels / Math.max(1, width * height));
  const ratio = clamp(Math.min(safeDpr, dprCap, budgetRatio), 0.5, dprCap);
  return { grade: level, lean: level > 0, ratio, maxPixels };
}

/** Auto-steps mobile render quality down only after sustained slow frames. */
export function nextQualityGrade(grade, slowSeconds) {
  const level = clamp(Math.round(grade || 0), 0, 2);
  if (level >= 2) return 2;
  return slowSeconds > (level === 0 ? 2 : 4) ? level + 1 : level;
}

/**
 * Leaves at least 50% main-thread breathing room for rendering, touch, and TV mirroring.
 * Cold shader compilation gets a bounded extra pause on the first run.
 */
export function inlinePacer(maxHz = 15) {
  let next = -Infinity;
  let first = true;
  const minInterval = 1000 / Math.max(1, maxHz);
  return {
    due(now) {
      return now >= next;
    },
    finish(start, inferenceMs) {
      const ms = Math.max(0, inferenceMs || 0);
      next = first && ms > 500 ? start + ms + 200 : start + Math.max(minInterval, ms * 2);
      first = false;
    },
    reset() {
      next = -Infinity;
      first = true;
    },
  };
}

/** One ticket per real video frame, independent of display refresh rate. */
export function cameraFrames(video) {
  let stopped = false;
  let seq = 0;
  let taken = -1;
  let time = NaN;
  let width = 0;
  let height = 0;
  let id = 0;
  const observed = typeof video?.requestVideoFrameCallback === 'function'
    && typeof video?.cancelVideoFrameCallback === 'function';
  const callback = () => {
    if (stopped) return;
    seq += 1;
    id = video.requestVideoFrameCallback(callback);
  };
  if (observed) id = video.requestVideoFrameCallback(callback);
  return {
    take() {
      if (stopped || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false;
      const changed = width !== video.videoWidth
        || height !== video.videoHeight
        || (observed ? taken !== seq : time !== video.currentTime);
      if (!changed) return false;
      width = video.videoWidth;
      height = video.videoHeight;
      taken = seq;
      time = video.currentTime;
      return true;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (observed) video.cancelVideoFrameCallback(id);
    },
  };
}

const smoothingAlpha = (dtSec, cutoffHz) => {
  const tau = 1 / (2 * Math.PI * Math.max(0.01, cutoffHz));
  return 1 / (1 + tau / Math.max(0.001, dtSec));
};

/**
 * 1D/2D One-Euro filter: rock-steady at rest (low cutoff), snappy during fast sweeps.
 */
export function createOneEuroFilter({ minCutoff = 1.6, beta = 6.5, dCutoff = 2.5 } = {}) {
  let x = null;
  let y = null;
  let dx = 0;
  let dy = 0;
  return {
    reset() {
      x = null;
      y = null;
      dx = 0;
      dy = 0;
    },
    filter(nextX, nextY, dtMs) {
      if (x === null || y === null || !dtMs || dtMs <= 0) {
        x = nextX;
        y = nextY;
        dx = 0;
        dy = 0;
        return { x, y };
      }
      const dtSec = clamp(dtMs / 1000, 0.004, 0.25);
      const rawDx = (nextX - x) / dtSec;
      const rawDy = (nextY - y) / dtSec;
      const aD = smoothingAlpha(dtSec, dCutoff);
      dx += aD * (rawDx - dx);
      dy += aD * (rawDy - dy);
      const speed = Math.hypot(dx, dy);
      const cutoff = minCutoff + beta * speed;
      const a = smoothingAlpha(dtSec, cutoff);
      x += a * (nextX - x);
      y += a * (nextY - y);
      return { x, y };
    },
  };
}
