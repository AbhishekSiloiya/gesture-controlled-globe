import { settings as defaultSettings } from '../config.mjs';

const STORAGE_KEY = 'gesture-globe-hand-calibration-v1';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const dist = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export const CALIBRATION_PRESETS = Object.freeze({
  default: {
    id: 'default',
    label: 'Standard hand',
    palmSize: 0.14,
    pinchEnter: defaultSettings.pinchEnter,
    pinchExit: defaultSettings.pinchExit,
    summonNear: defaultSettings.summonNear,
    summonFar: defaultSettings.summonFar,
  },
  child: {
    id: 'child',
    label: 'Smaller hand (child)',
    palmSize: 0.10,
    pinchEnter: 0.42,
    pinchExit: 0.56,
    summonNear: 0.16,
    summonFar: 0.22,
  },
});

export function buildCalibratedSettings(profile = null) {
  if (!profile) return { ...defaultSettings };
  return {
    ...defaultSettings,
    palmFloor: clamp((profile.palmSize ?? 0.14) * 0.2, 0.015, 0.045),
    pinchEnter: clamp(profile.pinchEnter ?? defaultSettings.pinchEnter, 0.22, 0.52),
    pinchExit: clamp(profile.pinchExit ?? defaultSettings.pinchExit, 0.34, 0.68),
    summonNear: clamp(profile.summonNear ?? defaultSettings.summonNear, 0.11, 0.26),
    summonFar: clamp(profile.summonFar ?? defaultSettings.summonFar, 0.18, 0.38),
  };
}

export class HandCalibrator {
  constructor() {
    this.reset();
  }

  reset() {
    this.step = 'open'; // 'open' | 'pinch' | 'span' | 'done'
    this.samples = {
      palmSizes: [],
      openPinchRatios: [],
      closedPinchRatios: [],
      spans: [],
    };
    this.stepStartedAt = null;
    this.profile = null;
  }

  /**
   * Feeds a runtime frame into the 3-step hand calibration wizard.
   * Returns { step, progress, hint, profile }.
   */
  update(frame) {
    const { timestampMs, width, height, hands } = frame;
    const aspect = width / height;

    if (this.step === 'done') {
      return {
        step: 'done',
        progress: 1,
        hint: 'Hand mapping complete! You are ready to explore.',
        profile: this.profile,
      };
    }

    if (!hands || hands.length === 0) {
      return {
        step: this.step,
        progress: this.currentProgress(),
        hint: this.step === 'span'
          ? 'Show both hands in front of the camera.'
          : 'Hold one or both hands where the camera can see them.',
        profile: null,
      };
    }

    if (this.stepStartedAt === null) this.stepStartedAt = timestampMs;

    if (this.step === 'open') {
      for (const { landmarks: p } of hands) {
        const palm = dist(p[0], p[9], aspect);
        if (palm > 0.025) {
          this.samples.palmSizes.push(palm);
          this.samples.openPinchRatios.push(dist(p[4], p[8], aspect) / palm);
        }
      }
      if (this.samples.palmSizes.length >= 24) {
        this.step = 'pinch';
        this.stepStartedAt = timestampMs;
      }
      return {
        step: this.step,
        progress: this.currentProgress(),
        hint: 'Step 1 of 3: Hold your open hand still so we can measure your palm size.',
        profile: null,
      };
    }

    if (this.step === 'pinch') {
      for (const { landmarks: p } of hands) {
        const palm = Math.max(0.025, dist(p[0], p[9], aspect));
        const ratio = dist(p[4], p[8], aspect) / palm;
        if (ratio < 0.72) {
          this.samples.closedPinchRatios.push(ratio);
        }
      }
      if (this.samples.closedPinchRatios.length >= 24) {
        this.step = 'span';
        this.stepStartedAt = timestampMs;
      }
      return {
        step: this.step,
        progress: this.currentProgress(),
        hint: 'Step 2 of 3: Gently touch your thumb and index finger together (pinch).',
        profile: null,
      };
    }

    if (this.step === 'span') {
      if (hands.length >= 2) {
        const a = hands[0].landmarks[8];
        const b = hands[1].landmarks[8];
        this.samples.spans.push(dist(a, b, aspect));
      } else {
        // Fallback for one-hand calibration: estimate comfortable span from palm size.
        const palm = dist(hands[0].landmarks[0], hands[0].landmarks[9], aspect);
        if (palm > 0.025) this.samples.spans.push(palm * 2.4);
      }
      if (this.samples.spans.length >= 20) {
        this.profile = this.computeProfile();
        this.step = 'done';
      }
      return {
        step: this.step,
        progress: this.currentProgress(),
        hint: hands.length >= 2
          ? 'Step 3 of 3: Bring both hands close, then pull them comfortably apart.'
          : 'Step 3 of 3: Bring a second hand in (or hold steady to estimate reach).',
        profile: this.profile,
      };
    }

    return { step: this.step, progress: 0, hint: '', profile: null };
  }

  currentProgress() {
    if (this.step === 'open') return Math.min(1, this.samples.palmSizes.length / 24);
    if (this.step === 'pinch') return Math.min(1, this.samples.closedPinchRatios.length / 24);
    if (this.step === 'span') return Math.min(1, this.samples.spans.length / 20);
    return 1;
  }

  computeProfile() {
    const palmSize = median(this.samples.palmSizes) ?? CALIBRATION_PRESETS.default.palmSize;
    const openRatio = median(this.samples.openPinchRatios) ?? 0.95;
    const closedRatio = median(this.samples.closedPinchRatios) ?? 0.22;
    const gapBand = Math.max(0.18, openRatio - closedRatio);
    const pinchEnter = clamp(closedRatio + gapBand * 0.34, 0.25, 0.50);
    const pinchExit = clamp(pinchEnter + 0.14, 0.38, 0.66);

    const minSpan = this.samples.spans.length ? Math.min(...this.samples.spans) : palmSize * 1.1;
    const maxSpan = this.samples.spans.length ? Math.max(...this.samples.spans) : palmSize * 2.8;
    const summonNear = clamp(Math.max(minSpan * 1.15, palmSize * 1.05), 0.12, 0.24);
    const summonFar = clamp(Math.max(summonNear + 0.06, maxSpan * 0.72), 0.19, 0.36);

    return {
      id: 'custom',
      label: palmSize < 0.12 ? 'Mapped (smaller hand)' : 'Mapped hand',
      palmSize: Number(palmSize.toFixed(3)),
      pinchEnter: Number(pinchEnter.toFixed(3)),
      pinchExit: Number(pinchExit.toFixed(3)),
      summonNear: Number(summonNear.toFixed(3)),
      summonFar: Number(summonFar.toFixed(3)),
      calibratedAt: new Date().toISOString(),
    };
  }
}

export function loadSavedCalibration() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.pinchEnter !== 'number' || typeof parsed?.palmSize !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCalibration(profile) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage failures (private mode / Node tests).
  }
}

export function clearCalibration() {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}
