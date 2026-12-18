/* ============================================================
   QuizPoker Audio – Web Audio API Synthesizer, keine externen Dateien
   ============================================================ */

class QuizPokerAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
  }

  _init() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.master.gain.value = 0.35;
  }

  mute(m) {
    this.muted = !!m;
    if (this.master) this.master.gain.value = m ? 0 : 0.35;
  }

  toggle() {
    this.mute(!this.muted);
    return this.muted;
  }

  _tone(freq, type, duration, when, vol = 0.1) {
    if (this.muted || !this.ctx) return;
    const t = when || this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.5, t + duration);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + duration);
  }

  _click(freq, duration = 0.06) { this._tone(freq, 'square', duration); }

  chip() { this._tone(880, 'square', 0.05, undefined, 0.15); this._tone(1100, 'square', 0.05, this.ctx ? this.ctx.currentTime + 0.03 : undefined, 0.1); }
  flip() { this._tone(600, 'triangle', 0.1); this._tone(900, 'triangle', 0.1, this.ctx ? this.ctx.currentTime + 0.07 : undefined, 0.08); }
  fold() { this._tone(150, 'sawtooth', 0.25); this._tone(110, 'sawtooth', 0.15, this.ctx ? this.ctx.currentTime + 0.1 : undefined, 0.08); }
  allin() {
    const base = 220;
    for (let i = 0; i < 5; i++) {
      this._tone(base * (1 + i * 0.4), 'square', 0.12, this.ctx ? this.ctx.currentTime + i * 0.06 : undefined, 0.12);
    }
  }
  privacy() { this._tone(700, 'sine', 0.1); this._tone(1100, 'sine', 0.1, this.ctx ? this.ctx.currentTime + 0.08 : undefined, 0.1); }
  showdown() {
    const seq = [330, 440, 550, 660, 880];
    seq.forEach((f, i) => this._tone(f, 'triangle', 0.15, this.ctx ? this.ctx.currentTime + i * 0.09 : undefined, 0.1));
  }
  winner() {
    const seq = [523, 659, 784, 1047];
    seq.forEach((f, i) => this._tone(f, 'square', 0.2, this.ctx ? this.ctx.currentTime + i * 0.13 : undefined, 0.15));
    this._tone(1318, 'triangle', 0.5, this.ctx ? this.ctx.currentTime + seq.length * 0.13 : undefined, 0.1);
  }
  error() { this._tone(100, 'sawtooth', 0.2); this._tone(80, 'sawtooth', 0.15, this.ctx ? this.ctx.currentTime + 0.1 : undefined, 0.08); }
}

const audio = new QuizPokerAudio();
if (typeof window !== 'undefined') window.quizAudio = audio;