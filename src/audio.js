// Sound effects are synthesized with WebAudio. The music is the looping track in
// public/audios/game.wav; if that file can't be loaded, a small synthesized loop plays instead.

const MUSIC_URL = new URL('audios/game.wav', document.baseURI).href;
const MUSIC_GAIN = 0.32; // the track is mastered loud; keep it under the sound effects

const NOTE = (semitonesFromA1) => 55 * Math.pow(2, semitonesFromA1 / 12);
// 16-step bass line (semitones from A1, null = rest)
const BASS = [0, null, 0, null, 0, 3, null, 0, -2, null, -2, null, -2, -5, null, -2];

export class AudioFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.musicOn = false;
    this.tempo = 96;
    this._step = 0;
    this._nextTime = 0;
    this._timer = null;
    // Music track: download right away, decode once the AudioContext exists.
    this.track = null; // decoded AudioBuffer
    this.trackFailed = false;
    this._trackSrc = null;
    this._trackGain = null;
    this._trackOffset = 0;
    this._trackStartedAt = 0;
    this._trackData = fetch(MUSIC_URL)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .catch((err) => {
        console.warn('Music file could not be loaded, using the built-in loop instead', err);
        return null;
      });
  }

  /** Must be called from a real user gesture (click / key) at least once. */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.master.connect(comp).connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.5;
      this.musicBus.connect(this.master);

      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, len);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      this._trackData
        .then((bytes) => (bytes ? this.ctx.decodeAudioData(bytes) : null))
        .catch((err) => {
          console.warn('Music file could not be decoded, using the built-in loop instead', err);
          return null;
        })
        .then((buffer) => {
          this.track = buffer;
          this.trackFailed = !buffer;
          if (this.musicOn) this._playMusic(); // a game started while the track was loading
        });
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  // ---- building blocks -------------------------------------------------
  _tone({ type = 'sine', from, to = from, dur, gain = 0.2, delay = 0, bus = this.master }) {
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(bus);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  _noise({ dur, gain = 0.2, type = 'lowpass', from = 2000, to = from, q = 0.8, delay = 0, bus = this.master }) {
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    if (to !== from) f.frequency.exponentialRampToValueAtTime(Math.max(to, 10), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(bus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.03);
  }

  // ---- sound effects ---------------------------------------------------
  shoot() {
    if (!this.ready) return;
    this._tone({ type: 'sawtooth', from: 1250, to: 190, dur: 0.13, gain: 0.16 });
    this._tone({ type: 'square', from: 620, to: 90, dur: 0.1, gain: 0.08 });
    this._noise({ dur: 0.06, gain: 0.16, type: 'highpass', from: 2400 });
  }

  hit() {
    if (!this.ready) return;
    this._tone({ type: 'square', from: 1500, to: 820, dur: 0.06, gain: 0.1 });
    this._noise({ dur: 0.05, gain: 0.1, type: 'bandpass', from: 3200, q: 2 });
  }

  /** @param size 0..1 small drone → titan */
  explode(size = 0.3) {
    if (!this.ready) return;
    const dur = 0.32 + size * 0.9;
    this._noise({ dur, gain: 0.3 + size * 0.25, from: 2600 - size * 1200, to: 120 });
    this._tone({ type: 'sine', from: 170 - size * 60, to: 38, dur: dur * 0.9, gain: 0.34 + size * 0.2 });
    this._tone({ type: 'triangle', from: 900, to: 220, dur: 0.12, gain: 0.07 });
  }

  hurt() {
    if (!this.ready) return;
    this._tone({ type: 'sawtooth', from: 210, to: 48, dur: 0.5, gain: 0.3 });
    this._tone({ type: 'square', from: 105, to: 40, dur: 0.5, gain: 0.16 });
    this._noise({ dur: 0.35, gain: 0.3, from: 900, to: 90 });
  }

  combo(level) {
    if (!this.ready) return;
    const base = 520 * Math.pow(2, (level - 1) / 6);
    this._tone({ type: 'triangle', from: base, dur: 0.09, gain: 0.14 });
    this._tone({ type: 'triangle', from: base * 1.5, dur: 0.14, gain: 0.14, delay: 0.07 });
  }

  wave() {
    if (!this.ready) return;
    [0, 4, 7, 12].forEach((semi, i) =>
      this._tone({ type: 'triangle', from: 330 * Math.pow(2, semi / 12), dur: 0.2, gain: 0.13, delay: i * 0.085 }));
  }

  waveClear() {
    if (!this.ready) return;
    [0, 7, 12, 16, 19].forEach((semi, i) =>
      this._tone({ type: 'sine', from: 392 * Math.pow(2, semi / 12), dur: 0.26, gain: 0.13, delay: i * 0.07 }));
  }

  boss() {
    if (!this.ready) return;
    this._tone({ type: 'sawtooth', from: 82, to: 55, dur: 1.2, gain: 0.26 });
    this._tone({ type: 'sawtooth', from: 87, to: 58, dur: 1.2, gain: 0.2 });
    this._noise({ dur: 1.0, gain: 0.12, from: 300, to: 1800 });
  }

  life() {
    if (!this.ready) return;
    this._tone({ type: 'sine', from: 660, dur: 0.12, gain: 0.15 });
    this._tone({ type: 'sine', from: 990, dur: 0.22, gain: 0.15, delay: 0.1 });
  }

  click() {
    if (!this.ready) return;
    this._tone({ type: 'triangle', from: 700, to: 1050, dur: 0.08, gain: 0.12 });
  }

  gameOver() {
    if (!this.ready) return;
    [0, -3, -7, -12].forEach((semi, i) =>
      this._tone({ type: 'sawtooth', from: 294 * Math.pow(2, semi / 12), dur: 0.5, gain: 0.14, delay: i * 0.24 }));
    this._noise({ dur: 1.6, gain: 0.16, from: 1200, to: 60, delay: 0.1 });
  }

  // ---- music ------------------------------------------------------------
  /** Start the music from the beginning. */
  startMusic(wave = 1) {
    if (!this.ctx) return;
    this.setIntensity(wave);
    if (this.musicOn) return;
    this.musicOn = true;
    this._trackOffset = 0;
    this._playMusic();
  }

  /** Stop the music; the next startMusic() begins from the top. */
  stopMusic() {
    this.musicOn = false;
    this._haltMusic();
    this._trackOffset = 0;
  }

  /** Stop the music but remember the position, for resumeMusic(). */
  pauseMusic() {
    if (!this.musicOn) return;
    this.musicOn = false;
    if (this._trackSrc && this.track) {
      const played = this.ctx.currentTime - this._trackStartedAt;
      this._trackOffset = (this._trackOffset + Math.max(played, 0)) % this.track.duration;
    }
    this._haltMusic();
  }

  resumeMusic() {
    if (!this.ctx || this.musicOn) return;
    this.musicOn = true;
    this._playMusic();
  }

  _playMusic() {
    this._haltMusic();
    if (this.track) {
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.track;
      src.loop = true; // sample-accurate, gapless loop
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(MUSIC_GAIN, t + 0.25);
      src.connect(gain).connect(this.master);
      src.start(t, this._trackOffset % this.track.duration);
      this._trackSrc = src;
      this._trackGain = gain;
      this._trackStartedAt = t;
    } else if (this.trackFailed) {
      this._step = 0;
      this._nextTime = this.ctx.currentTime + 0.08;
      this._timer = setInterval(() => this._schedule(), 40);
    }
    // else: still loading – unlock() starts it as soon as it is decoded.
  }

  _haltMusic() {
    clearInterval(this._timer);
    this._timer = null;
    if (this._trackSrc) {
      const t = this.ctx.currentTime;
      this._trackGain.gain.cancelScheduledValues(t);
      this._trackGain.gain.setTargetAtTime(0, t, 0.05); // short fade, no click
      this._trackSrc.stop(t + 0.3);
      this._trackSrc = null;
      this._trackGain = null;
    }
  }

  // ---- fallback: tiny generative backing track ---------------------------
  setIntensity(wave) {
    this.tempo = 96 + Math.min(wave - 1, 14) * 4;
    this.intensity = wave;
  }

  _schedule() {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    if (this._nextTime < now - 0.3) this._nextTime = now + 0.05; // tab was asleep
    while (this._nextTime < now + 0.14) {
      this._playStep(this._step, this._nextTime - now);
      this._nextTime += 60 / this.tempo / 4;
      this._step = (this._step + 1) % 16;
    }
  }

  _playStep(step, delay) {
    const bus = this.musicBus;
    const semi = BASS[step];
    if (semi !== null) {
      this._tone({ type: 'sawtooth', from: NOTE(semi), dur: 0.2, gain: 0.13, delay, bus });
      this._tone({ type: 'sine', from: NOTE(semi), dur: 0.24, gain: 0.2, delay, bus });
    }
    if (step % 4 === 0) this._tone({ type: 'sine', from: 140, to: 42, dur: 0.16, gain: 0.34, delay, bus });
    if (step % 4 === 2) this._noise({ dur: 0.04, gain: 0.07, type: 'highpass', from: 7000, delay, bus });
    if (this.intensity >= 3 && step % 2 === 1) {
      this._noise({ dur: 0.025, gain: 0.035, type: 'highpass', from: 9000, delay, bus });
    }
    if (this.intensity >= 5 && (step === 4 || step === 12)) {
      this._noise({ dur: 0.11, gain: 0.12, type: 'bandpass', from: 1800, q: 0.7, delay, bus });
    }
  }
}
