/**
 * Gentle opt-in Web Audio chimes for Globe Explorer.
 * Muted by default until the user clicks the sound toggle.
 */
class GlobeSound {
  constructor() {
    this.enabled = false;
    this.ctx = null;
  }

  setEnabled(next) {
    this.enabled = Boolean(next);
    if (this.enabled) {
      this.ensureContext();
      this.playTone(523.25, 0.09, 0.08, 'sine');
    }
  }

  ensureContext() {
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      this.ctx = new AudioContext();
    }
    if (this.ctx?.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone(freq, duration = 0.16, gainPeak = 0.07, type = 'sine', delay = 0) {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  playDwellClick() {
    this.playTone(587.33, 0.14, 0.06, 'sine', 0);
    this.playTone(880.0, 0.18, 0.05, 'sine', 0.055);
  }

  playOpenRegion() {
    this.playTone(440.0, 0.16, 0.05, 'triangle', 0);
    this.playTone(659.25, 0.22, 0.05, 'sine', 0.06);
  }

  playSurprise() {
    this.playTone(523.25, 0.12, 0.05, 'sine', 0);
    this.playTone(659.25, 0.12, 0.05, 'sine', 0.06);
    this.playTone(783.99, 0.22, 0.06, 'sine', 0.12);
  }
}

export const sound = new GlobeSound();
