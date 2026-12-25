const visionBase = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const model = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export function isMobileDevice(env = typeof window !== 'undefined' ? window : null) {
  if (!env) return false;
  const ua = env.navigator?.userAgent ?? '';
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i.test(ua)) return true;
  if (env.matchMedia?.('(pointer: coarse)').matches) return true;
  const touchPoints = env.navigator?.maxTouchPoints ?? 0;
  // iPadOS can report a desktop Mac user agent, including with a trackpad attached.
  if (/Macintosh/i.test(ua) && touchPoints > 1) return true;
  const minSide = Math.min(env.innerWidth || 9999, env.innerHeight || 9999);
  return touchPoints > 0 && minSide <= 1024;
}

export function recommendedVideoConstraints(mobile = isMobileDevice()) {
  if (mobile) {
    // Request up to 60fps so cameras with a fast mode halve capture wait & hand motion blur.
    return {
      facingMode: 'user',
      width: { ideal: 640, max: 640 },
      height: { ideal: 480, max: 480 },
      frameRate: { ideal: 60, max: 60 },
    };
  }
  return {
    facingMode: 'user',
    width: { ideal: 1280 },
    height: { ideal: 720 },
  };
}

/**
 * Best-effort camera tuning inspired by AR-Games: cap indoor exposure shutter to ~16ms
 * when supported (e.g. Android Chrome) so moving fingers don't smear into blur.
 */
export async function tuneCameraExposure(stream) {
  const track = stream?.getVideoTracks?.()[0];
  if (!track) return '';
  const caps = track.getCapabilities?.() ?? {};
  const settings = track.getSettings?.() ?? {};
  const note = [`${settings.width ?? '?'}×${settings.height ?? '?'}@${Math.round(settings.frameRate ?? 0)}`];
  const tryApply = (adv) => track.applyConstraints?.({ advanced: [adv] }).then(() => true, () => false);
  if (caps.focusMode?.includes?.('continuous')) await tryApply({ focusMode: 'continuous' });
  if (caps.exposureMode?.includes?.('manual') && caps.exposureTime) {
    const clampRange = (v, r) => Math.max(r.min, Math.min(r.max, v));
    const adv = {
      exposureMode: 'manual',
      exposureTime: clampRange(160, caps.exposureTime), // ~16ms in 100µs units
      ...(caps.iso ? { iso: clampRange(400, caps.iso) } : {}),
    };
    if (await tryApply(adv)) note.push('16ms');
  }
  return note.join(' ');
}

export async function loadHandLandmarker({ isMobile = isMobileDevice(), numHands = isMobile ? 2 : 2 } = {}) {
  const { FilesetResolver, HandLandmarker } = await import(visionBase + '/vision_bundle.mjs');
  const vision = await FilesetResolver.forVisionTasks(visionBase + '/wasm');
  const baseOpts = {
    runningMode: 'VIDEO',
    numHands,
    minHandDetectionConfidence: isMobile ? 0.52 : 0.5,
    minHandPresenceConfidence: isMobile ? 0.52 : 0.5,
    minTrackingConfidence: isMobile ? 0.52 : 0.5,
  };
  // Prefer GPU delegate (WebGL) for smooth phone/tablet performance, falling back to CPU cleanly.
  try {
    const landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: model, delegate: 'GPU' },
      ...baseOpts,
    });
    return { landmarker, delegate: 'GPU' };
  } catch {
    const landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: model, delegate: 'CPU' },
      ...baseOpts,
    });
    return { landmarker, delegate: 'CPU' };
  }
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
