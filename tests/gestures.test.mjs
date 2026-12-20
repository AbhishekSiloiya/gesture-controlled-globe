import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraFrame } from '../src/camera.mjs';
import { GlobeController } from '../src/gestures.mjs';
import { replayFrame, sampleHand } from '../src/replay.mjs';

const pair = (gap) => [sampleHand('left', 0.5 - gap, 0.58), sampleHand('right', 0.5 + gap, 0.58)];
const update = (controller, timestampMs, hands) => controller.step({ timestampMs, hands, width: 1280, height: 720 });
const launch = () => {
  const controller = new GlobeController();
  update(controller, 0, pair(0.03));
  update(controller, 100, pair(0.15));
  return controller;
};
const pose = (x) => [sampleHand('left', 0.34, 0.58), sampleHand('right', x, 0.58, 'pointer')];

test('only close then separate summons Earth, with cancellation on release', () => {
  const c = new GlobeController();
  assert.equal(update(c, 0, pair(0.15)).visible, false);
  assert.equal(update(c, 10, pair(0.03)).mode, 'armed');
  assert.equal(update(c, 20, []).mode, 'waiting');
  assert.equal(update(c, 30, pair(0.15)).visible, false);
  assert.equal(update(c, 40, pair(0.03)).mode, 'armed');
  assert.equal(update(c, 50, pair(0.15)).visible, true);
});

test('pinch hysteresis retains an engaged pinch through the threshold band', () => {
  const c = new GlobeController();
  const hand = sampleHand('left', 0.5, 0.5);
  const palm = Math.hypot((hand.landmarks[0].x - hand.landmarks[9].x) * 16 / 9,
    hand.landmarks[0].y - hand.landmarks[9].y);
  const gap = (ratio) => {
    hand.landmarks[4] = { x: hand.landmarks[8].x + ratio * palm * 9 / 16, y: hand.landmarks[8].y };
    return [hand];
  };
  assert.equal(update(c, 0, gap(0.42)).pinches.length, 0);
  assert.equal(update(c, 10, gap(0.30)).pinches.length, 1);
  assert.equal(update(c, 20, gap(0.42)).pinches.length, 1);
  assert.equal(update(c, 30, gap(0.55)).pinches.length, 0);
});

test('resize moves towards a clamped target and retains size after release', () => {
  const c = launch();
  const original = c.state.diameter;
  let size;
  for (let i = 1; i < 8; i += 1) size = update(c, 100 + i * 100, pair(0.4)).diameter;
  assert.ok(size > original && size <= 0.85);
  const resting = update(c, 1000, []);
  assert.equal(resting.diameter, size);
  assert.equal(resting.mode, 'resting');
});

test('left swipe speed is proportional, holding sustains and release coasts', () => {
  const slow = launch();
  update(slow, 200, pose(0.80));
  const slowSpeed = update(slow, 300, pose(0.77)).speed;
  const fast = launch();
  update(fast, 200, pose(0.80));
  const fastSpeed = update(fast, 300, pose(0.74)).speed;
  assert.ok(fastSpeed < slowSpeed && slowSpeed < 0);
  assert.equal(update(fast, 400, pose(0.74)).speed, fastSpeed);
  assert.equal(update(fast, 500, []).mode, 'coasting');
  assert.ok(Math.abs(fast.state.speed) < Math.abs(fastSpeed));
  assert.equal(update(fast, 3500, []).speed, 0);
});

test('a brief pointer dropout is bridged but reacquisition does not create a swipe', () => {
  const c = launch();
  update(c, 200, pose(0.80));
  const held = update(c, 250, pose(0.75)).speed;
  assert.equal(update(c, 300, pose(0.75).slice(0, 1)).speed, held);
  assert.equal(update(c, 330, pose(0.3)).speed, held);
  assert.equal(update(c, 600, pose(0.3).slice(0, 1)).mode, 'coasting');
});

test('catch stops rotation and reset removes all interaction state', () => {
  const c = launch();
  update(c, 200, pose(0.7));
  assert.equal(update(c, 250, pair(0.18)).speed, 0);
  assert.equal(c.state.mode, 'resizing');
  c.reset();
  assert.equal(c.state.visible, false);
  assert.equal(c.state.yaw, 0);
});

test('camera adapter mirrors positions and assigns unique labels on duplicate detection', () => {
  const hands = pair(0.2);
  const result = {
    landmarks: hands.map((hand) => hand.landmarks),
    handedness: [[{ categoryName: 'Left' }], [{ categoryName: 'Left' }]],
  };
  const frame = cameraFrame(result, 1280, 720, 50);
  assert.equal(frame.hands[0].landmarks[0].x, 1 - hands[1].landmarks[0].x);
  assert.equal(frame.hands[1].landmarks[0].x, 1 - hands[0].landmarks[0].x);
  assert.deepEqual(frame.hands.map((hand) => hand.id), ['left', 'right']);
});

test('replay passes through armed, resizing, spinning, coasting and resting', () => {
  const c = new GlobeController();
  const modes = new Set();
  for (let time = 0; time <= 7900; time += 16) modes.add(c.step(replayFrame(time)).mode);
  assert.deepEqual([...modes], ['waiting', 'armed', 'resizing', 'spinning', 'coasting', 'resting']);
  assert.equal(c.state.visible, true);
  assert.equal(c.state.speed, 0);
});
