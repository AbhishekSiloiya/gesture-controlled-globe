import { settings } from '../config.mjs';

const length = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function fingersRaised(points, aspect) {
  const wrist = points[0];
  return [[8, 6], [12, 10]].every(([tip, joint]) =>
    points[tip].y < points[joint].y &&
    length(points[tip], wrist, aspect) > 1.08 * length(points[joint], wrist, aspect)
  );
}

export class GlobeController {
  constructor(config = settings) {
    this.config = config;
    this.reset();
  }

  setConfig(nextConfig) {
    this.config = nextConfig;
  }

  reset() {
    this.state = { mode: 'waiting', visible: false, x: 0.5, y: 0.5, diameter: 0.25, yaw: 0, speed: 0, pinches: [] };
    this.pinching = new Set();
    this.previousTime = null;
    this.pointer = null;
    this.pose = null;
  }

  /** Show Earth immediately (used when switching directly into Two-Hand Spin). */
  showGlobe({ diameter = 0.72, yaw = 0 } = {}) {
    this.reset();
    this.state.visible = true;
    this.state.mode = 'resting';
    this.state.diameter = diameter;
    this.state.yaw = yaw;
  }

  step({ timestampMs, width, height, hands }) {
    const state = this.state;
    if (this.previousTime !== null && timestampMs <= this.previousTime) return state;
    const dt = this.previousTime === null ? 0 : (timestampMs - this.previousTime) / 1000;
    this.previousTime = timestampMs;
    const aspect = width / height;
    const c = this.config;

    const pinches = hands.flatMap(({ id, landmarks: p }) => {
      const palm = Math.max(c.palmFloor, length(p[0], p[9], aspect));
      const threshold = this.pinching.has(id) ? c.pinchExit : c.pinchEnter;
      return length(p[4], p[8], aspect) / palm < threshold
        ? [{ id, ...middle(p[4], p[8]) }] : [];
    });
    this.pinching = new Set(pinches.map(({ id }) => id));
    state.pinches = pinches;

    if (pinches.length === 2) {
      this.pointer = null;
      this.pose = null;
      state.speed = 0;
      const [a, b] = pinches;
      const gap = length(a, b, aspect);
      if (!state.visible && gap < c.summonNear) state.mode = 'armed';
      if (!state.visible && !(state.mode === 'armed' && gap > c.summonFar)) return state;
      const blend = state.visible ? 1 - Math.exp(-c.resizeSmoothing * Math.min(dt, 0.1)) : 1;
      const centre = middle(a, b);
      state.x += blend * (centre.x - state.x);
      state.y += blend * (centre.y - state.y);
      const diameter = clamp(c.scale * gap, c.minDiameter, c.maxDiameter);
      state.diameter += blend * (diameter - state.diameter);
      state.visible = true;
      state.mode = 'resizing';
      return state;
    }

    if (!state.visible) {
      state.mode = 'waiting';
      return state;
    }

    const pincher = pinches[0]?.id;
    const pointer = pincher && hands.find(({ id, landmarks }) =>
      id !== pincher && fingersRaised(landmarks, aspect));
    if (pointer) {
      const x = middle(pointer.landmarks[8], pointer.landmarks[12]).x * aspect;
      if (state.speed === 0) state.speed = -c.baseSpin;
      if (this.pointer?.id === pointer.id && this.pose?.pincher === pincher && dt > 0 && dt <= 0.15) {
        const dx = x - this.pointer.x;
        if (dx > -c.maxSwipeStep && dx / dt < -c.minSwipeSpeed) {
          state.speed = Math.max(-c.maxSpin, c.swipeGain * dx / dt);
        }
      }
      this.pointer = { id: pointer.id, x };
      this.pose = { pincher, time: timestampMs };
    } else {
      this.pointer = null;
    }

    const held = this.pose && pincher === this.pose.pincher &&
      timestampMs - this.pose.time <= c.poseGraceMs;
    if (held) {
      state.yaw += state.speed * Math.min(dt, 0.1);
      state.mode = 'spinning';
    } else if (state.speed !== 0) {
      const stopTime = Math.log(Math.abs(state.speed) / c.stopSpeed) / c.coastDrag;
      const elapsed = Math.min(dt, Math.max(0, stopTime));
      const decay = Math.exp(-c.coastDrag * elapsed);
      state.yaw += state.speed * (1 - decay) / c.coastDrag;
      state.speed = dt >= stopTime ? 0 : state.speed * decay;
      state.mode = state.speed === 0 ? 'resting' : 'coasting';
    } else {
      state.mode = 'resting';
    }
    return state;
  }
}

/**
 * Unified Air Explorer controller:
 * - Always reports pinch rings for BOTH hands so users get clear visual feedback.
 * - 1 hand pointing: smoothly moves the air cursor to hover regions.
 * - 1 hand pinch + move past dragThreshold: grabs and rotates Earth smoothly (natural direction).
 * - 1 hand quick pinch + release without dragging: emits 'select' at the cursor position.
 * - 2 hands both pinching: smoothly zooms (deltaGap > 0 zooms in, < 0 zooms out).
 * - Losing the hand cancels any active grab cleanly (no accidental select).
 */
export class AirExploreController {
  constructor(config = settings) {
    this.config = config;
    this.dragThreshold = 0.036;
    this.pointSmoothing = 0.22;
    this.dragSmoothing = 0.34;
    this.reset();
  }

  setConfig(nextConfig) {
    this.config = nextConfig;
  }

  reset() {
    this.cursor = { visible: false, x: 0.5, y: 0.5, pinching: false };
    this.pinchingIds = new Set();
    this.isPinching = false;
    this.grabStart = null;
    this.lastCursor = null;
    this.lastZoomGap = null;
    this.dragging = false;
    this.wasZooming = false;
    this.activeHandId = null;
  }

  step({ width, height, hands }) {
    const aspect = width / height;
    const c = this.config;

    // Detect pinches on ALL visible hands so both pinch rings are always visible.
    const pinches = (hands || []).flatMap(({ id, landmarks: p }) => {
      const palm = Math.max(c.palmFloor, length(p[0], p[9], aspect));
      const threshold = this.pinchingIds.has(id) ? c.pinchExit : c.pinchEnter;
      return length(p[4], p[8], aspect) / palm < threshold
        ? [{ id, ...middle(p[4], p[8]) }]
        : [];
    });
    this.pinchingIds = new Set(pinches.map(({ id }) => id));

    if (!hands || hands.length === 0) {
      // Hand lost — cancel grab cleanly without firing select.
      this.cursor.visible = false;
      this.cursor.pinching = false;
      this.isPinching = false;
      this.grabStart = null;
      this.lastCursor = null;
      this.lastZoomGap = null;
      this.dragging = false;
      this.wasZooming = false;
      this.activeHandId = null;
      return { cursor: { ...this.cursor }, rotate: null, zoomDelta: 0, select: null, pinches: [], mode: 'idle' };
    }

    // Two-hand pinch -> smooth zoom in/out!
    if (pinches.length === 2) {
      const gap = length(pinches[0], pinches[1], aspect);
      const zoomDelta = this.lastZoomGap === null ? 0 : gap - this.lastZoomGap;
      this.lastZoomGap = gap;
      this.isPinching = false;
      this.grabStart = null;
      this.lastCursor = null;
      this.dragging = false;
      this.wasZooming = true;
      const center = middle(pinches[0], pinches[1]);
      this.cursor = { visible: true, x: center.x, y: center.y, pinching: true };
      return { cursor: { ...this.cursor }, rotate: null, zoomDelta, select: null, pinches, mode: 'zooming' };
    }

    this.lastZoomGap = null;

    // Prefer the hand that is currently pinching, otherwise keep tracking the active hand.
    const hand = (pinches[0] && hands.find((h) => h.id === pinches[0].id))
      ?? hands.find((h) => h.id === this.activeHandId)
      ?? hands[0];
    this.activeHandId = hand.id;

    const nowPinching = this.pinchingIds.has(hand.id);
    const activePinch = pinches.find((p) => p.id === hand.id);
    const rawPoint = nowPinching && activePinch
      ? { x: activePinch.x, y: activePinch.y }
      : { x: hand.landmarks[8].x, y: hand.landmarks[8].y };

    const alpha = nowPinching ? this.dragSmoothing : this.pointSmoothing;
    if (!this.cursor.visible || this.wasZooming) {
      this.cursor.x = rawPoint.x;
      this.cursor.y = rawPoint.y;
    } else {
      this.cursor.x += alpha * (rawPoint.x - this.cursor.x);
      this.cursor.y += alpha * (rawPoint.y - this.cursor.y);
    }
    this.cursor.visible = true;
    this.cursor.pinching = nowPinching;

    // Don't accidentally trigger a select right after releasing a two-hand zoom.
    if (this.wasZooming) {
      this.wasZooming = nowPinching;
      this.isPinching = nowPinching;
      return { cursor: { ...this.cursor }, rotate: null, zoomDelta: 0, select: null, pinches, mode: 'pointing' };
    }

    let rotate = null;
    let select = null;
    let mode = 'pointing';

    if (nowPinching && !this.isPinching) {
      this.grabStart = { x: this.cursor.x, y: this.cursor.y };
      this.lastCursor = { x: this.cursor.x, y: this.cursor.y };
      this.dragging = false;
      mode = 'grabbing';
    } else if (nowPinching && this.isPinching && this.grabStart) {
      const moved = length(this.cursor, this.grabStart, aspect);
      if (!this.dragging && moved >= this.dragThreshold) {
        this.dragging = true;
        // Re-anchor lastCursor on drag engage so there is zero initial jump.
        this.lastCursor = { x: this.cursor.x, y: this.cursor.y };
      }
      if (this.dragging && this.lastCursor) {
        rotate = {
          dx: this.cursor.x - this.lastCursor.x,
          dy: this.cursor.y - this.lastCursor.y,
        };
        mode = 'rotating';
      } else {
        mode = 'grabbing';
      }
      this.lastCursor = { x: this.cursor.x, y: this.cursor.y };
    } else if (!nowPinching && this.isPinching) {
      if (!this.dragging) {
        select = { x: this.cursor.x, y: this.cursor.y };
      }
      this.grabStart = null;
      this.lastCursor = null;
      this.dragging = false;
      mode = 'pointing';
    }

    this.isPinching = nowPinching;
    return { cursor: { ...this.cursor }, rotate, zoomDelta: 0, select, pinches, mode };
  }
}
