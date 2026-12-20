export function sampleHand(id, x, y, pose = 'pinch') {
  const direction = id === 'left' ? 1 : -1;
  const fingers = [
    [0, 0.12], [-0.055, 0.08], [-0.06, 0.045], [-0.045, 0.018], [-0.013, 0.001],
    [-0.024, 0.034], [-0.022, -0.028], [-0.019, -0.048], [-0.008, 0],
    [0, 0.027], [0.007, -0.036], [0.009, -0.004], [0.012, 0.027],
    [0.029, 0.04], [0.033, -0.016], [0.038, 0.011], [0.035, 0.039],
    [0.052, 0.056], [0.058, 0.011], [0.064, 0.039], [0.055, 0.067],
  ];
  if (pose === 'pointer') {
    fingers[4] = [-0.060, 0.055];
    fingers[7] = [-0.030, -0.072];
    fingers[8] = [-0.041, -0.12];
    fingers[11] = [0.011, -0.084];
    fingers[12] = [0.016, -0.14];
  }
  if (pose === 'open') fingers[4] = [-0.10, 0.055];
  return {
    id,
    landmarks: fingers.map(([dx, dy]) => ({ x: x + direction * dx, y: y + dy, z: 0 })),
  };
}

export function replayFrame(timestampMs) {
  const t = timestampMs / 1000;
  let hands = [];
  let hint = 'Bring two pinches together';
  if (t < 0.6) {
    hands = [sampleHand('left', 0.35, 0.59, 'open'), sampleHand('right', 0.65, 0.59, 'open')];
  } else if (t < 1.25) {
    const travel = (t - 0.6) / 0.65;
    hands = [sampleHand('left', 0.35 + 0.12 * travel, 0.59), sampleHand('right', 0.65 - 0.12 * travel, 0.59)];
  } else if (t < 3.6) {
    const gap = t < 2.65 ? 0.03 + 0.16 * (t - 1.25) / 1.4 : 0.19 - 0.025 * (t - 2.65) / 0.95;
    const centre = 0.5 + 0.035 * Math.sin((t - 1.25) * 1.2);
    const y = 0.59 - 0.06 * Math.min(1, (t - 1.25) / 1.4);
    hands = [sampleHand('left', centre - gap, y), sampleHand('right', centre + gap, y)];
    hint = 'Pull apart to summon and resize';
  } else if (t < 5.3) {
    const swipe = Math.min(0.24, Math.max(0, t - 4.1) * 0.37);
    hands = [sampleHand('left', 0.34, 0.53), sampleHand('right', 0.78 - swipe, 0.56, 'pointer')];
    hint = 'Hold one pinch and swipe left with two fingers';
  } else if (t < 6.55) {
    hint = 'Release to coast';
  } else if (t < 7.6) {
    hands = [sampleHand('left', 0.36, 0.56), sampleHand('right', 0.67, 0.56)];
    hint = 'Catch with two pinches';
  } else {
    hint = 'Replay complete';
  }
  return { timestampMs, width: 1280, height: 720, hands, hint };
}
