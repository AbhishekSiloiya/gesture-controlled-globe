const visionBase = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const model = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export async function loadHandLandmarker() {
  const { FilesetResolver, HandLandmarker } = await import(visionBase + '/vision_bundle.mjs');
  const vision = await FilesetResolver.forVisionTasks(visionBase + '/wasm');
  return HandLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: model, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

export function cameraFrame(result, width, height, timestampMs) {
  const labels = result.handedness ?? result.handednesses ?? [];
  const observed = result.landmarks.map((landmarks, index) => ({
    label: labels[index]?.[0]?.categoryName?.toLowerCase(),
    landmarks: landmarks.map(({ x, y, z }) => ({ x: 1 - x, y, z })),
  }));
  // Recover two distinct slots when the model briefly returns identical handedness labels.
  const sorted = [...observed].sort((a, b) => a.landmarks[0].x - b.landmarks[0].x);
  const unique = new Set(observed.map(({ label }) => label));
  const validLabels = unique.size === observed.length &&
    observed.every(({ label }) => label === 'left' || label === 'right');
  const hands = (validLabels ? observed : sorted).map(({ label, landmarks }, index) => ({
    id: validLabels ? label : ['left', 'right'][index],
    landmarks,
  }));
  return { timestampMs, width, height, hands };
}
