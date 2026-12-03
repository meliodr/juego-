import { GameSettings, SurfaceType } from '../types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private urbanGain: GainNode | null = null;
  private coastGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private opticGain: GainNode | null = null;
  private opticTone: OscillatorNode | null = null;
  private started = false;
  private masterVol = 0.78;
  private musicVol = 0.35;
  private musicTimer = 0;
  private chordStep = 0;

  public unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVol;
    this.masterGain.connect(this.ctx.destination);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicVol * 0.24;
    this.musicGain.connect(this.masterGain);

    // Create 2-second white noise buffer for wind, surf, impacts & footsteps
    const sr = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, sr * 2, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // 1. Dynamic flight wind loop
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 340;
    this.windFilter.Q.value = 1.2;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.01;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    // 2. Urban ambient rumble (low distant city hum)
    const urbSrc = this.ctx.createBufferSource();
    urbSrc.buffer = this.noiseBuffer;
    urbSrc.loop = true;
    const urbFilter = this.ctx.createBiquadFilter();
    urbFilter.type = 'lowpass';
    urbFilter.frequency.value = 185;
    this.urbanGain = this.ctx.createGain();
    this.urbanGain.gain.value = 0.06;
    urbSrc.connect(urbFilter);
    urbFilter.connect(this.urbanGain);
    this.urbanGain.connect(this.masterGain);
    urbSrc.start();

    // 3. Coastal ocean surf & sea breeze
    const coastSrc = this.ctx.createBufferSource();
    coastSrc.buffer = this.noiseBuffer;
    coastSrc.loop = true;
    const coastFilter = this.ctx.createBiquadFilter();
    coastFilter.type = 'bandpass';
    coastFilter.frequency.value = 480;
    coastFilter.Q.value = 0.65;
    this.coastGain = this.ctx.createGain();
    this.coastGain.gain.value = 0.0;
    coastSrc.connect(coastFilter);
    coastFilter.connect(this.coastGain);
    this.coastGain.connect(this.masterGain);
    coastSrc.start();

    // Reuse a bounded continuous voice; no new audio nodes per damage tick.
    this.opticGain = this.ctx.createGain();
    this.opticGain.gain.value = 0;
    this.opticGain.connect(this.masterGain);
    this.opticTone = this.ctx.createOscillator();
    this.opticTone.type = 'sawtooth';
    this.opticTone.frequency.value = 92;
    const opticFilter = this.ctx.createBiquadFilter();
    opticFilter.type = 'lowpass'; opticFilter.frequency.value = 680;
    this.opticTone.connect(opticFilter); opticFilter.connect(this.opticGain);
    this.opticTone.start();
    this.started = true;
  }

  public setOpticBlast(active: boolean, power = 0): void {
    if (!this.ctx || !this.opticGain || !this.opticTone) return;
    this.opticGain.gain.setTargetAtTime(active ? 0.05 + Math.min(1,power) * 0.055 : 0, this.ctx.currentTime, 0.035);
    this.opticTone.frequency.setTargetAtTime(92 + Math.min(1,power) * 38, this.ctx.currentTime, 0.07);
  }

  public applySettings(settings: GameSettings): void {
    this.masterVol = settings.masterVolume;
    this.musicVol = settings.musicVolume;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVol, this.ctx.currentTime, 0.05);
    }
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicVol * 0.24, this.ctx.currentTime, 0.08);
    }
  }

  public updateAmbience(dt: number, elapsed: number, speedMps: number, altitudeM: number, coastalFactor: number, isBraking: boolean): void {
    if (!this.started || !this.ctx || !this.windGain || !this.windFilter || !this.urbanGain || !this.coastGain) return;
    const now = this.ctx.currentTime;

    // Wind scales organically with speed + slight altitude breeze + brake flare
    const speedT = Math.min(1, speedMps / 170);
    const altBreeze = Math.min(0.14, altitudeM / 450);
    const targetWindGain = 0.015 + speedT * 0.34 + altBreeze + (isBraking && speedMps > 8 ? 0.14 : 0);
    const targetWindFreq = 260 + speedT * 1450 + (isBraking ? 420 : 0);
    this.windGain.gain.setTargetAtTime(targetWindGain, now, 0.08);
    this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.08);

    // Crossfade city hum <-> rhythmic ocean surf
    const altAtten = Math.max(0.15, 1 - altitudeM / 280);
    const surfWave = 0.65 + 0.35 * Math.sin(elapsed * 0.65);
    this.urbanGain.gain.setTargetAtTime((1 - coastalFactor) * 0.085 * altAtten, now, 0.2);
    this.coastGain.gain.setTargetAtTime(coastalFactor * 0.115 * surfWave * altAtten, now, 0.2);

    // Subtle atmospheric cinematic instrumental pad underscore
    this.musicTimer -= dt;
    if (this.musicTimer <= 0 && this.musicVol > 0.02) {
      this.musicTimer = 7.5;
      this.playPadChord();
    }
  }

  private playPadChord(): void {
    if (!this.ctx || !this.musicGain) return;
    const chords = [
      [146.83, 220.0, 293.66, 329.63], // Dsus2
      [130.81, 196.0, 246.94, 293.66], // Cmaj9
      [110.0, 164.81, 220.0, 261.63],  // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
    ];
    const notes = chords[this.chordStep % chords.length];
    this.chordStep++;
    const now = this.ctx.currentTime;

    for (const freq of notes) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const flt = this.ctx.createBiquadFilter();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      flt.type = 'lowpass';
      flt.frequency.value = 620;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.075, now + 2.2);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 7.6);
      osc.connect(flt);
      flt.connect(g);
      g.connect(this.musicGain);
      osc.start(now);
      osc.stop(now + 7.8);
    }
  }

  public playFootstep(surface: SurfaceType, intensity = 0.8): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    const freqMap: Record<SurfaceType, number> = {
      concrete: 640,
      asphalt: 520,
      metal: 1280,
      sand: 1650,
      grass: 980,
      water: 1150,
      wood: 760,
    };
    flt.frequency.value = freqMap[surface] * (0.9 + Math.random() * 0.2);
    flt.Q.value = surface === 'metal' ? 3.2 : 1.1;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11 * intensity, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    src.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.1);
  }

  public playTakeoff(strength = 1.0): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Physical air displacement thump + sweep
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.28);
    og.gain.setValueAtTime(0.28 * strength, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.32);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(280, now);
    flt.frequency.exponentialRampToValueAtTime(1100, now + 0.35);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.18 * strength, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    src.connect(flt);
    flt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, 0, 0.44);
  }

  public playSpeedShift(level: number): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    const base = 240 + level * 75;
    osc.frequency.setValueAtTime(base * 0.85, now);
    osc.frequency.exponentialRampToValueAtTime(base, now + 0.09);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playGrab(): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.14);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playThrow(charge: number): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(950 + charge * 700, now);
    flt.frequency.exponentialRampToValueAtTime(220, now + 0.32);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22 + charge * 0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0.2, 0.36);

    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160 + charge * 90, now);
    osc.frequency.exponentialRampToValueAtTime(45, now + 0.24);
    og.gain.setValueAtTime(0.26, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playPanelBreak(): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    // Heavy concrete crack + rumble
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.42);
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 320;
    og.gain.setValueAtTime(0.32, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(lpf);
    lpf.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.46);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(680, now);
    flt.frequency.exponentialRampToValueAtTime(180, now + 0.55);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.36, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
    src.connect(flt);
    flt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, 0.1, 0.6);
  }

  public playImpactSlam(isWater = false): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Deep chest-thumping shockwave sub-bass
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isWater ? 95 : 135, now);
    osc.frequency.exponentialRampToValueAtTime(26, now + 0.58);
    og.gain.setValueAtTime(0.48, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.65);

    // Debris or water splash burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = isWater ? 'bandpass' : 'lowpass';
    flt.frequency.setValueAtTime(isWater ? 1100 : 750, now);
    flt.frequency.exponentialRampToValueAtTime(isWater ? 340 : 120, now + 0.72);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.38, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    src.connect(flt);
    flt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, 0.4, 0.78);
  }

  public playHardCollision(): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.22);
    g.gain.setValueAtTime(0.3, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  public playPunch(heavy = false): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(heavy ? 185 : 220, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 36 : 58, now + (heavy ? 0.24 : 0.12));
    og.gain.setValueAtTime(heavy ? 0.36 : 0.2, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.26 : 0.14));
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = heavy ? 520 : 920;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(heavy ? 0.24 : 0.13, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.18 : 0.09));
    src.connect(flt);
    flt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, 0.3, 0.2);
  }

  public playDodge(): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(600, now);
    flt.frequency.exponentialRampToValueAtTime(1600, now + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0.1, 0.18);
  }

  public playEnemyLaser(): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.16);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  public playTreeFall(): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(920, now);
    flt.frequency.exponentialRampToValueAtTime(180, now + 0.45);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0.2, 0.5);
  }

  public playObjectiveComplete(finalStage = false): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = finalStage ? [392.0, 493.88, 587.33, 783.99] : [440.0, 587.33];
    notes.forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const t0 = now + idx * 0.11;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.14, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.45);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t0);
      osc.stop(t0 + 0.48);
    });
  }
}
