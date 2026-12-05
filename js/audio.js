// audio.js — áudio 100% procedural via Web Audio API (sem arquivos de som).
// Obturador mecânico, passos, brisa contínua e acordes quentes.

// ───────────────────────── Constantes ─────────────────────────
export const MASTER_VOLUME = 0.8;
export const BREEZE_VOLUME = 0.11;
export const STEP_VOLUME = 0.22;
export const SHUTTER_VOLUME = 0.55;
export const CHORD_VOLUME = 0.12;
export const AMBIENT_CHORD_MIN_INTERVAL = 22; // s
export const AMBIENT_CHORD_MAX_INTERVAL = 40; // s

// Acordes quentes (Hz): maj7 / add9 em registro médio.
const CHORDS = [
  [196.00, 246.94, 293.66, 369.99],  // G maj7
  [174.61, 220.00, 261.63, 329.63],  // F maj7
  [220.00, 277.18, 329.63, 415.30],  // A maj7
  [164.81, 207.65, 246.94, 311.13],  // E maj7
];
const DISCOVERY_CHORD = [261.63, 329.63, 392.00, 493.88, 587.33]; // C maj9
const FINALE_CHORD = [130.81, 196.00, 261.63, 329.63, 392.00, 493.88, 659.25];

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.breezeGain = null;
    this.breezeFilter = null;
    this.ambientTimer = 14;
    this.chordIndex = 0;
  }

  /** Precisa ser chamado dentro de um gesto do usuário (clique). */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = MASTER_VOLUME;

    // Leve compressão para manter tudo coeso.
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(this.ctx.destination);

    // Buffer de ruído branco reutilizado (2 s).
    const len = this.ctx.sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

  }

  get ready() { return !!this.ctx; }

  /** Começa a brisa ambiente (depois do silêncio súbito da abertura). */
  startAmbience() {
    if (!this.ctx || this.breezeGain) return;
    this._startBreeze();
  }

  _noise(loop = false) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = loop;
    return src;
  }

  _startBreeze() {
    const ctx = this.ctx;
    const src = this._noise(true);
    this.breezeFilter = ctx.createBiquadFilter();
    this.breezeFilter.type = 'bandpass';
    this.breezeFilter.frequency.value = 420;
    this.breezeFilter.Q.value = 0.7;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    this.breezeGain = ctx.createGain();
    this.breezeGain.gain.value = 0;
    this.breezeGain.gain.setTargetAtTime(BREEZE_VOLUME, ctx.currentTime, 3);

    // LFOs lentos: rajadas de vento.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 260;
    lfo.connect(lfoGain).connect(this.breezeFilter.frequency);
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.13;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = BREEZE_VOLUME * 0.5;
    lfo2.connect(lfo2Gain).connect(this.breezeGain.gain);

    src.connect(this.breezeFilter).connect(lp).connect(this.breezeGain).connect(this.master);
    src.start();
    lfo.start();
    lfo2.start();
  }

  /** Abertura do vento conforme o quanto do mundo já existe (0..1). */
  setWorldPresence(amount) {
    if (!this.ctx || !this.breezeFilter) return;
    const t = this.ctx.currentTime;
    this.breezeFilter.Q.setTargetAtTime(0.7 + amount * 0.8, t, 2);
  }

  /** Obturador mecânico: clique do espelho + cortina + mola de avanço. */
  shutter() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const click = (when, freq, dur, vol) => {
      const src = this._noise();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = freq;
      bp.Q.value = 2.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(vol, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      src.connect(bp).connect(g).connect(this.master);
      src.start(when, Math.random());
      src.stop(when + dur + 0.02);
    };

    click(t, 3200, 0.035, SHUTTER_VOLUME);              // espelho sobe
    click(t + 0.012, 1800, 0.05, SHUTTER_VOLUME * 0.7); // cortina 1
    click(t + 0.075, 2600, 0.04, SHUTTER_VOLUME * 0.8); // cortina 2
    click(t + 0.09, 900, 0.07, SHUTTER_VOLUME * 0.5);   // espelho desce

    // Corpo metálico: pequeno "tonk" ressonante.
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, t);
    osc.frequency.exponentialRampToValueAtTime(240, t + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(SHUTTER_VOLUME * 0.25, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.12);

    // Alavanca de avanço do filme (catraca).
    for (let i = 0; i < 5; i++) click(t + 0.26 + i * 0.035, 4200 - i * 200, 0.018, SHUTTER_VOLUME * 0.22);
  }

  /** Clique suave do anel de zoom. */
  zoomTick() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this._noise();
    const bp = ctx.createBiquadFilter();
    bp.type = 'highpass';
    bp.frequency.value = 5000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.03);
  }

  /** Erguer / baixar a câmera: farfalhar curto. */
  raise(up) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this._noise();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(up ? 900 : 1300, t);
    bp.frequency.linearRampToValueAtTime(up ? 1500 : 700, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.2);
  }

  /** Passo: baque abafado + folhas secas. surface: 'stone' | 'ground' | 'water' */
  footstep(surface = 'ground') {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const v = STEP_VOLUME * (0.75 + Math.random() * 0.4);

    const src = this._noise();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = surface === 'stone' ? 1800 : surface === 'water' ? 2400 : 650;
    lp.Q.value = surface === 'water' ? 4 : 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (surface === 'water' ? 0.22 : 0.12));
    src.connect(lp).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + 0.3);

    if (surface === 'ground') {
      // Folhas: estalos agudos rápidos.
      const crunch = this._noise();
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3500;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0, t + 0.01);
      cg.gain.linearRampToValueAtTime(v * 0.25, t + 0.02);
      cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      crunch.connect(hp).connect(cg).connect(this.master);
      crunch.start(t, Math.random() * 1.5);
      crunch.stop(t + 0.12);
    }
  }

  /** Aterrissagem de pulo. */
  land() {
    if (!this.ctx) return;
    this.footstep('ground');
    setTimeout(() => this.footstep('ground'), 40);
  }

  _chord(freqs, { volume = CHORD_VOLUME, attack = 1.2, hold = 1.5, release = 4, spread = 0.06, type = 'triangle' } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.02;
    const bus = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    bus.connect(lp).connect(this.master);

    freqs.forEach((fq, i) => {
      for (const detune of [-5, 5]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = fq;
        o.detune.value = detune;
        const g = ctx.createGain();
        const start = t + i * spread;
        const peak = volume / freqs.length;
        g.gain.setValueAtTime(0, start);
        g.gain.linearRampToValueAtTime(peak, start + attack);
        g.gain.setValueAtTime(peak, start + attack + hold);
        g.gain.exponentialRampToValueAtTime(0.0001, start + attack + hold + release);
        o.connect(g).connect(bus);
        o.start(start);
        o.stop(start + attack + hold + release + 0.1);
      }
    });
  }

  discovery() {
    this._chord(DISCOVERY_CHORD, { volume: CHORD_VOLUME * 2.2, attack: 0.05, hold: 0.6, release: 3.5, spread: 0.09, type: 'sine' });
  }

  finale() {
    this._chord(FINALE_CHORD, { volume: CHORD_VOLUME * 3, attack: 2.5, hold: 4, release: 8, spread: 0.25, type: 'triangle' });
  }

  /** Chamado todo frame com delta time: acordes ambientes esparsos. */
  update(dt, worldPresence) {
    if (!this.ctx) return;
    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0 && worldPresence > 0) {
      this._chord(CHORDS[this.chordIndex++ % CHORDS.length], { volume: CHORD_VOLUME * Math.min(1, 0.4 + worldPresence) });
      this.ambientTimer = AMBIENT_CHORD_MIN_INTERVAL + Math.random() * (AMBIENT_CHORD_MAX_INTERVAL - AMBIENT_CHORD_MIN_INTERVAL);
    }
  }
}
