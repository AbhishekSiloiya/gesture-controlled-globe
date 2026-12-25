import { settings } from '../config.mjs';
import { createOneEuroFilter } from './perf.mjs';
import { mapReachPoint } from './settings.mjs';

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
    this.dragThreshold = 0.058;
    this.pointSmoothing = 0.22;
    this.dragSmoothing = 0.28;
    this.deadzone = 0.003;
    this.zoomSmoothing = 0.28;
    this.zoomDeadzone = 0.003;
    this.doublePinchMs = 750;
    this.confirmFrames = 2; // filters 1-frame blips without swallowing brisk taps
    this.minPinchMs = 0;    // 2 confirmed frames already guarantee a real tap
    this.maxPinchMs = 1200; // generous window for deliberate kid taps
    this.tapPinchTolerance = 0.06; // slightly more forgiving thumb-index touch at TV distance
    this.edgeMarginX = 0;
    this.edgeMarginY = 0;
    this.reset();
  }

  setConfig(nextConfig) {
    this.config = nextConfig;
  }

  setTuning({ edgeMarginX = 0, edgeMarginY = edgeMarginX } = {}) {
    this.edgeMarginX = clamp(edgeMarginX, 0, 0.30);
    this.edgeMarginY = clamp(edgeMarginY, 0, 0.30);
  }

  reset() {
    this.cursor = { visible: false, x: 0.5, y: 0.5, pinching: false };
    this.pinchingIds = new Set();
    this.pinchStreak = new Map();
    this.isPinching = false;
    this.pinchStartedAt = 0;
    this.grabHandId = null;
    this.grabStart = null;
    this.lastCursor = null;
    this.smoothedZoomGap = null;
    this.lastZoomGap = null;
    this.lastSelectTime = 0;
    this.lastSelectPos = null;
    this.dragging = false;
    this.wasZooming = false;
    this.activeHandId = null;
  }

  step({ width, height, hands, timestampMs = Date.now() }, { lockGlobe = false } = {}) {
    const aspect = width / height;
    const c = this.config;

    // Raw pinch detection per hand with hysteresis + gentle TV-distance tolerance.
    const rawPinches = (hands || []).flatMap(({ id, landmarks: p }) => {
      const palm = Math.max(c.palmFloor, length(p[0], p[9], aspect));
      const enter = Math.min(0.48, c.pinchEnter + this.tapPinchTolerance);
      const exit = Math.min(0.62, c.pinchExit + this.tapPinchTolerance);
      const threshold = this.pinchingIds.has(id) ? exit : enter;
      return length(p[4], p[8], aspect) / palm < threshold
        ? [{ id, ...middle(p[4], p[8]) }]
        : [];
    });

    const rawIds = new Set(rawPinches.map(({ id }) => id));
    const confirmedPinches = [];
    for (const p of rawPinches) {
      const streak = (this.pinchStreak.get(p.id) ?? 0) + 1;
      this.pinchStreak.set(p.id, streak);
      if (this.pinchingIds.has(p.id) || streak >= this.confirmFrames) {
        confirmedPinches.push(p);
      }
    }
    for (const id of [...this.pinchStreak.keys()]) {
      if (!rawIds.has(id)) this.pinchStreak.delete(id);
    }
    this.pinchingIds = new Set(confirmedPinches.map(({ id }) => id));

    if (!hands || hands.length === 0) {
      this.cursor.visible = false;
      this.cursor.pinching = false;
      this.isPinching = false;
      this.pinchStartedAt = 0;
      this.grabHandId = null;
      this.grabStart = null;
      this.lastCursor = null;
      this.smoothedZoomGap = null;
      this.lastZoomGap = null;
      this.dragging = false;
      this.wasZooming = false;
      this.activeHandId = null;
      return { cursor: { ...this.cursor }, rotate: null, zoomDelta: 0, select: null, doubleSelect: false, pinches: [], mode: 'idle' };
    }

    // Two-hand pinch -> smooth zoom. Require safe inner margin to START, then stay forgiving near edges
    // so hands reaching out during a big zoom don't abruptly drop tracking!
    const margin = this.wasZooming ? 0.01 : 0.04;
    const inBounds = (pt) => pt.x > margin && pt.x < 1 - margin && pt.y > margin && pt.y < 1 - margin;
    if (confirmedPinches.length === 2 && !lockGlobe && inBounds(confirmedPinches[0]) && inBounds(confirmedPinches[1])) {
      const rawGap = length(confirmedPinches[0], confirmedPinches[1], aspect);
      if (this.smoothedZoomGap === null) {
        this.smoothedZoomGap = rawGap;
        this.lastZoomGap = rawGap;
      } else {
        this.smoothedZoomGap += this.zoomSmoothing * (rawGap - this.smoothedZoomGap);
      }
      const rawDelta = this.smoothedZoomGap - this.lastZoomGap;
      const zoomDelta = Math.abs(rawDelta) >= this.zoomDeadzone ? rawDelta : 0;
      if (zoomDelta !== 0) this.lastZoomGap = this.smoothedZoomGap;
      this.isPinching = false;
      this.grabHandId = null;
      this.grabStart = null;
      this.lastCursor = null;
      this.dragging = false;
      this.wasZooming = true;
      const center = middle(confirmedPinches[0], confirmedPinches[1]);
      this.cursor = { visible: true, x: center.x, y: center.y, pinching: true };
      return { cursor: { ...this.cursor }, rotate: null, zoomDelta, select: null, doubleSelect: false, pinches: confirmedPinches, mode: 'zooming' };
    }

    this.smoothedZoomGap = null;
    this.lastZoomGap = null;

    // Prefer the hand currently holding a confirmed pinch, else keep tracking the active hand.
    const hand = (confirmedPinches[0] && hands.find((h) => h.id === confirmedPinches[0].id))
      ?? hands.find((h) => h.id === this.activeHandId)
      ?? hands[0];
    this.activeHandId = hand.id;

    const nowPinching = this.pinchingIds.has(hand.id);
    const activePinch = confirmedPinches.find((p) => p.id === hand.id);
    // Keep cursor anchored smoothly on index tip during a tap so it never dips toward the thumb!
    const unmappedPoint = nowPinching && activePinch && this.dragging
      ? { x: activePinch.x, y: activePinch.y }
      : { x: hand.landmarks[8].x, y: hand.landmarks[8].y };
    const rawPoint = (this.edgeMarginX > 0 || this.edgeMarginY > 0)
      ? mapReachPoint(unmappedPoint, this.edgeMarginX, this.edgeMarginY)
      : unmappedPoint;

    const alpha = nowPinching ? this.dragSmoothing : this.pointSmoothing;
    if (!this.cursor.visible || this.wasZooming) {
      this.cursor.x = rawPoint.x;
      this.cursor.y = rawPoint.y;
    } else {
      const delta = length(rawPoint, this.cursor, aspect);
      if (delta >= this.deadzone) {
        this.cursor.x += alpha * (rawPoint.x - this.cursor.x);
        this.cursor.y += alpha * (rawPoint.y - this.cursor.y);
      }
    }
    this.cursor.visible = true;
    this.cursor.pinching = nowPinching;

    // Don't accidentally fire select right after releasing a two-hand zoom.
    if (this.wasZooming) {
      this.wasZooming = nowPinching;
      this.isPinching = nowPinching;
      return { cursor: { ...this.cursor }, rotate: null, zoomDelta: 0, select: null, doubleSelect: false, pinches: confirmedPinches, mode: 'pointing' };
    }

    let rotate = null;
    let select = null;
    let doubleSelect = false;
    let mode = 'pointing';

    if (nowPinching && !this.isPinching) {
      this.grabHandId = hand.id;
      this.pinchStartedAt = timestampMs;
      this.grabStart = { x: this.cursor.x, y: this.cursor.y };
      this.lastCursor = { x: this.cursor.x, y: this.cursor.y };
      this.dragging = false;
      mode = 'grabbing';
    } else if (nowPinching && this.isPinching && this.grabStart && this.grabHandId === hand.id) {
      const moved = length(this.cursor, this.grabStart, aspect);
      if (!lockGlobe && !this.dragging && moved >= this.dragThreshold) {
        this.dragging = true;
        this.lastCursor = { x: this.cursor.x, y: this.cursor.y };
      }
      if (!lockGlobe && this.dragging && this.lastCursor) {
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
      const heldMs = timestampMs - this.pinchStartedAt;
      if (!this.dragging && this.grabStart && heldMs >= this.minPinchMs && heldMs <= this.maxPinchMs) {
        select = { x: this.grabStart.x, y: this.grabStart.y };
        if (
          this.lastSelectPos &&
          timestampMs - this.lastSelectTime <= this.doublePinchMs &&
          length(select, this.lastSelectPos, aspect) <= 0.08
        ) {
          doubleSelect = true;
          this.lastSelectTime = 0;
          this.lastSelectPos = null;
        } else {
          this.lastSelectTime = timestampMs;
          this.lastSelectPos = { ...select };
        }
      }
      this.grabHandId = null;
      this.pinchStartedAt = 0;
      this.grabStart = null;
      this.lastCursor = null;
      this.dragging = false;
      mode = 'pointing';
    }

    this.isPinching = nowPinching;
    return { cursor: { ...this.cursor }, rotate, zoomDelta: 0, select, doubleSelect, pinches: confirmedPinches, mode };
  }
}

export const TABLET_TRACKING_TIMEOUT_MS = 160;

function turnRate(offset, maxRate, deadzone = 0.016) {
  return Math.sign(offset) * maxRate * clamp((Math.abs(offset) - deadzone) / 0.115, 0, 1);
}

export class TabletCameraController {
  constructor(config = settings) {
    this.setConfig(config);
    this.edgeMarginX = 0.18;
    this.edgeMarginY = 0.16;
    this.rotateScale = 1.0;
    this.filter = createOneEuroFilter({ minCutoff: 1.6, beta: 6.5, dCutoff: 2.5 });
    this.reset();
  }

  setConfig(config) {
    this.config = config;
  }

  setTuning({ edgeMarginX = 0.18, edgeMarginY = 0.16, rotateScale = 1.0 } = {}) {
    this.edgeMarginX = clamp(edgeMarginX, 0.04, 0.32);
    this.edgeMarginY = clamp(edgeMarginY, 0.04, 0.32);
    this.rotateScale = clamp(rotateScale, 0.4, 2.5);
  }

  reset() {
    this.cursor = null;
    this.handId = null;
    this.lastAt = null;
    this.pinchFrames = 0;
    this.canStartPinch = false;
    this.anchor = null;
    this.filter?.reset();
  }

  step({ hands, width, height, timestampMs }, canGrab) {
    const hand = hands.find(({ id }) => id === this.handId) ?? hands[0];
    if (!hand) {
      this.reset();
      return { cursor: null, turn: null };
    }
    if (hand.id !== this.handId || timestampMs - this.lastAt >= TABLET_TRACKING_TIMEOUT_MS) this.reset();

    const elapsed = this.lastAt === null ? 0 : Math.max(0, timestampMs - this.lastAt);
    this.lastAt = timestampMs;
    this.handId = hand.id;
    const aspect = width / height;
    const points = hand.landmarks;
    const palmSize = Math.max(this.config.palmFloor, length(points[0], points[9], aspect));
    const threshold = this.pinchFrames >= 2
      ? Math.min(0.62, this.config.pinchExit + 0.06)
      : Math.min(0.48, this.config.pinchEnter + 0.06);
    const pinching = length(points[4], points[8], aspect) / palmSize < threshold;
    const target = mapReachPoint(points[8], this.edgeMarginX, this.edgeMarginY);
    let cursor;
    if (!this.cursor) {
      const filtered = this.filter.filter(target.x, target.y, 0);
      cursor = { visible: true, x: filtered.x, y: filtered.y, pinching };
    } else {
      const rawDist = Math.hypot(target.x - this.cursor.x, target.y - this.cursor.y);
      // Calm micro-jitter deadzone while hovering, adaptive One-Euro tracking for deliberate sweeps.
      if (rawDist < 0.008) {
        cursor = { visible: true, x: this.cursor.x, y: this.cursor.y, pinching };
      } else {
        const filtered = this.filter.filter(target.x, target.y, elapsed);
        cursor = {
          visible: true,
          x: clamp(filtered.x, 0, 0.9999),
          y: clamp(filtered.y, 0, 0.9999),
          pinching,
        };
      }
    }
    this.cursor = cursor;

    const palm = middle(points[0], points[9]);
    if (!pinching) {
      this.pinchFrames = 0;
      this.canStartPinch = true;
      this.anchor = null;
    } else {
      this.pinchFrames += 1;
      if (this.pinchFrames === 2 && this.canStartPinch) {
        this.canStartPinch = false;
        if (canGrab(cursor)) this.anchor = palm;
      }
    }

    // Capture the turn until release, even if the pointing cursor moves onto an overlay.
    const turn = this.anchor && {
      yaw: turnRate(palm.x - this.anchor.x, 2.4 * this.rotateScale),
      pitch: turnRate(palm.y - this.anchor.y, 1.4 * this.rotateScale),
    };
    return { cursor, turn };
  }
}
