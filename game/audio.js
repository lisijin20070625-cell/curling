// Frostline Curling — synthesized sound only (WebAudio, no assets).
// A filtered-noise rumble tracks the sliding stone, collisions clack,
// sweeping swishes, and scoring plays a small chime. Everything is created
// lazily after the first user gesture; M toggles mute.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.slideGain = null;
    this.sweepGain = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    const makeNoise = (type, freq, q) => {
      const len = this.ctx.sampleRate * 2;
      const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.04 * white) / 1.04; // brownish rumble
        data[i] = last * 3.2;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer; src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
      const gain = this.ctx.createGain(); gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.ctx.destination);
      src.start();
      return gain;
    };
    this.slideGain = makeNoise('lowpass', 420, 0.6);
    this.sweepGain = makeNoise('bandpass', 2400, 0.8);
    return true;
  }

  setMuted(muted) {
    this.muted = muted;
    if (muted) this.setSlide(0, 0);
  }

  /** speed 0..600 for the rumble, sweep 0..1 for the brush swish. */
  setSlide(speed, sweep) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const slide = this.muted ? 0 : Math.min(0.16, speed / 600 * 0.16);
    const sw = this.muted ? 0 : sweep * 0.05;
    this.slideGain.gain.setTargetAtTime(slide, t, 0.08);
    this.sweepGain.gain.setTargetAtTime(sw, t, 0.05);
  }

  clack(impact) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const vol = Math.min(0.5, 0.08 + impact / 420);
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1900, t);
    osc.frequency.exponentialRampToValueAtTime(620, t + 0.07);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t); osc.stop(t + 0.12);
  }

  release() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(300, t + 0.16);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t); osc.stop(t + 0.2);
  }

  chime(good) {
    if (!this.ctx || this.muted) return;
    const notes = good ? [659.25, 783.99, 1046.5] : [392, 329.63];
    notes.forEach((freq, i) => {
      const t = this.ctx.currentTime + i * 0.13;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine'; osc.frequency.value = freq;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(t); osc.stop(t + 0.55);
    });
  }

  click() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square'; osc.frequency.value = 880;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.03, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t); osc.stop(t + 0.06);
  }
}
