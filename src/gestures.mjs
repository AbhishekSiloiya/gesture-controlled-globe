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
 * One-hand Air Explorer controller (V1.1 pilot):
 * - Point with index fingertip to move the air cursor.
 * - Pinch and drag beyond dragThreshold to rotate yaw & pitch.
 * - Release pinch without dragging to emit a 'select' action at the cursor position.
 * - Losing the hand cleanly cancels any active grab (no accidental select).
 */
export class AirExploreController {
  constructor(config = settings) {
    this.config = config;
    this.dragThreshold = 0.03;
    this.smoothing = 0.35;
    this.reset();
  }

  setConfig(nextConfig) {
    this.config = nextConfig;
  }

  reset() {
    this.cursor = { visible: false, x: 0.5, y: 0.5, pinching: false };
    this.isPinching = false;
    this.grabStart = null;
    this.lastCursor = null;
    this.dragging = false;
    this.activeHandId = null;
  }

  step({ width, height, hands }) {
    const aspect = width / height;
    const c = this.config;
    const hand = hands.find((h) => h.id === this.activeHandId) ?? hands[0];

    if (!hand) {
      // Hand lost — cancel grab cleanly without firing select.
      this.cursor.visible = false;
      this.cursor.pinching = false;
      this.isPinching = false;
      this.grabStart = null;
      this.lastCursor = null;
      this.dragging = false;
      this.activeHandId = null;
      return { cursor: { ...this.cursor }, rotate: null, select: null, pinches: [], mode: 'idle' };
    }

    this.activeHandId = hand.id;
    const p = hand.landmarks;
    const palm = Math.max(c.palmFloor, length(p[0], p[9], aspect));
    const ratio = length(p[4], p[8], aspect) / palm;
    const threshold = this.isPinching ? c.pinchExit : c.pinchEnter;
    const nowPinching = ratio < threshold;
    const rawPoint = nowPinching ? middle(p[4], p[8]) : { x: p[8].x, y: p[8].y };

    if (!this.cursor.visible) {
      this.cursor.x = rawPoint.x;
      this.cursor.y = rawPoint.y;
    } else {
      this.cursor.x += this.smoothing * (rawPoint.x - this.cursor.x);
      this.cursor.y += this.smoothing * (rawPoint.y - this.cursor.y);
    }
    this.cursor.visible = true;
    this.cursor.pinching = nowPinching;

    let rotate = null;
    let select = null;
    let mode = 'pointing';

    if (nowPinching && !this.isPinching) {
      // Pinch started.
      this.grabStart = { x: this.cursor.x, y: this.cursor.y };
      this.lastCursor = { x: this.cursor.x, y: this.cursor.y };
      this.dragging = false;
      mode = 'grabbing';
    } else if (nowPinching && this.isPinching && this.grabStart) {
      const moved = length(this.cursor, this.grabStart, aspect);
      if (moved >= this.dragThreshold) this.dragging = true;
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
      // Pinch released.
      if (!this.dragging) {
        select = { x: this.cursor.x, y: this.cursor.y };
      }
      this.grabStart = null;
      this.lastCursor = null;
      this.dragging = false;
      mode = 'pointing';
    }

    this.isPinching = nowPinching;
    const pinches = nowPinching ? [{ id: hand.id, x: this.cursor.x, y: this.cursor.y }] : [];
    return { cursor: { ...this.cursor }, rotate, select, pinches, mode };
  }
}
