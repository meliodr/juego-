import type { GameSettings, SurfaceType } from '../types';
import { holdAudioParam } from './flightScore';
import { WorldScore, type ScoreScene } from './worldScore';
import { ImpactSamples, type PanelSound } from './impactSamples';
import type { UnifiedVehicle } from '../gameplay/vehicles';
import type { Vector3 } from 'three';

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private lastCutoff = -1;
  private playbackGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicDuck: GainNode | null = null;
  private ambienceDuck: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private airGain: GainNode | null = null;
  private airFilter: BiquadFilterNode | null = null;
  private urbanGain: GainNode | null = null;
  private trafficMotor: OscillatorNode | null = null;
  private trafficFilter: BiquadFilterNode | null = null;
  private trafficPan: StereoPannerNode | null = null;
  private trafficGain: GainNode | null = null;
  private trafficTimer = 0;
  private coastGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private opticGain: GainNode | null = null;
  private opticTone: OscillatorNode | null = null;
  private started = false;
  private masterVol = 0.78;
  private musicVol = 0.35;
  private score: WorldScore | null = null;
  private samples: ImpactSamples | null = null;
  private scorePlaying = false;
  private pauseTimer: number | null = null;
  private previousFlightSpeed: number | null = null;
  private boostAir = 0;
  private brakeAir = 0;
  private duckUntil = 0;
  private duckDepth = 0;
  private lastCollisionAt = -Infinity;

  public unlock(): void {
    if (this.started) {
      if (this.scorePlaying && this.ctx?.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVol;
    this.playbackGain = this.ctx.createGain();
    this.playbackGain.gain.value = this.scorePlaying ? 1 : 0;
    const peakControl = this.ctx.createDynamicsCompressor();
    peakControl.threshold.value = -6;
    peakControl.knee.value = 4;
    peakControl.ratio.value = 12;
    peakControl.attack.value = 0.003;
    peakControl.release.value = 0.14;
    this.waterFilter = this.ctx.createBiquadFilter();
    this.waterFilter.type = 'lowpass';
    this.waterFilter.Q.value = .60;
    this.waterFilter.frequency.value = 20000;
    this.masterGain.connect(this.waterFilter);
    this.waterFilter.connect(this.playbackGain);
    this.playbackGain.connect(peakControl);
    peakControl.connect(this.ctx.destination);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicVol * 0.86;
    this.musicGain.connect(this.masterGain);
    this.musicDuck = this.ctx.createGain();
    this.musicDuck.connect(this.musicGain);
    this.score = new WorldScore(this.ctx, this.musicDuck);
    this.score.setPlaying(this.scorePlaying);
    this.ambienceDuck = this.ctx.createGain();
    this.ambienceDuck.connect(this.masterGain);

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
    this.windGain.connect(this.ambienceDuck);
    windSrc.start();

    // Two offsets decorrelate the hiss while the wind body stays centered.
    const stereoAir = this.ctx.createChannelMerger(2);
    for (const [channel, offset] of [0.29, 1.17].entries()) {
      const air = this.ctx.createBufferSource();
      air.buffer = this.noiseBuffer;
      air.loop = true;
      air.connect(stereoAir, 0, channel);
      air.start(0, offset);
    }
    this.airFilter = this.ctx.createBiquadFilter();
    this.airFilter.type = 'bandpass';
    this.airFilter.frequency.value = 1300;
    this.airFilter.Q.value = 0.62;
    this.airGain = this.ctx.createGain();
    this.airGain.gain.value = 0;
    stereoAir.connect(this.airFilter);
    this.airFilter.connect(this.airGain);
    this.airGain.connect(this.ambienceDuck);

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
    this.urbanGain.connect(this.ambienceDuck);
    urbSrc.start(0, 0.43);

    // One reusable close pass. The wide, distant city bed remains underneath.
    this.trafficMotor = this.ctx.createOscillator();
    this.trafficMotor.type = 'triangle';
    this.trafficMotor.frequency.value = 42;
    const motorLevel = this.ctx.createGain();
    motorLevel.gain.value = .22;
    this.trafficFilter = this.ctx.createBiquadFilter();
    this.trafficFilter.type = 'bandpass';
    this.trafficFilter.Q.value = .54;
    this.trafficPan = this.ctx.createStereoPanner();
    this.trafficGain = this.ctx.createGain();
    this.trafficGain.gain.value = 0;
    urbSrc.connect(this.trafficFilter).connect(this.trafficPan);
    this.trafficMotor.connect(motorLevel).connect(this.trafficPan);
    this.trafficPan.connect(this.trafficGain).connect(this.ambienceDuck);
    this.trafficMotor.start();

    // 3. Coastal ocean surf & sea breeze
    const rainfall=this.ctx.createBufferSource(), droplets=this.ctx.createBiquadFilter();
    this.rainGain=this.ctx.createGain();
    rainfall.buffer=this.noiseBuffer;rainfall.loop=true;
    droplets.type='highpass';droplets.frequency.value=1900;
    this.rainGain.gain.value=0;
    rainfall.connect(droplets).connect(this.rainGain).connect(this.ambienceDuck);
    rainfall.start(0,.73);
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
    this.coastGain.connect(this.ambienceDuck);
    coastSrc.start(0, 0.97);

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
    this.samples = new ImpactSamples(this.ctx, this.masterGain);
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
      this.musicGain.gain.setTargetAtTime(this.musicVol * 0.86, this.ctx.currentTime, 0.08);
    }
  }

  public updateAmbience(
    dt: number,
    elapsed: number,
    speedMps: number,
    altitudeM: number,
    coastalFactor: number,
    isBraking: boolean,
    flying: boolean,
    boosting = false, rain=0, air=1, weatherWind=0,
  ): void {
    if (!this.scorePlaying || !this.ctx || !this.windGain || !this.windFilter
      || !this.airGain || !this.airFilter || !this.urbanGain || !this.coastGain) return;
    const now = this.ctx.currentTime;

    const speed = clamp01(speedMps / (flying ? 165 : 54));
    const height = clamp01(altitudeM / 340);
    const acceleration = this.previousFlightSpeed === null
      ? 0
      : (speedMps - this.previousFlightSpeed) / Math.max(dt, 1 / 120);
    this.previousFlightSpeed = flying ? speedMps : null;
    const thrust = flying && !isBraking
      ? Math.max(boosting ? 0.72 + speed * 0.28 : 0, clamp01(acceleration / 55) * 0.55)
      : 0;
    const airbrake = flying && isBraking ? clamp01((speedMps - 3) / 27) : 0;
    const boostTime = thrust > this.boostAir ? 0.07 : 0.26;
    const brakeTime = airbrake > this.brakeAir ? 0.035 : 0.17;
    this.boostAir += (thrust - this.boostAir) * (1 - Math.exp(-dt / boostTime));
    this.brakeAir += (airbrake - this.brakeAir) * (1 - Math.exp(-dt / brakeTime));
    const body = 0.013 + speed * (flying ? 0.18 : 0.035) + height * 0.026 + this.boostAir * 0.12;
    const hiss = 0.008 + speed * (flying ? 0.06 : 0.019) + this.boostAir * 0.034 + this.brakeAir * 0.18;
    this.windGain.gain.setTargetAtTime((body+.024*weatherWind)*air, now, 0.065);
    this.rainGain?.gain.setTargetAtTime(rain*(.053+.008*Math.sin(elapsed*2.1)),now,.29);
    this.windFilter.frequency.setTargetAtTime(260 + speed * 920 + this.boostAir * 460 - this.brakeAir * 130, now, 0.065);
    this.airGain.gain.setTargetAtTime(hiss*air, now, 0.035);
    this.airFilter.frequency.setTargetAtTime(1240 + speed * 460 + this.brakeAir * 1350, now, 0.045);

    const coast = clamp01(coastalFactor);
    const groundWeight = 1 - 0.90 * height;
    const surfWave = 0.73 + 0.21 * Math.sin(elapsed * 0.65) + 0.06 * Math.sin(elapsed * 1.19);
    this.urbanGain.gain.setTargetAtTime((1 - coast) * 0.07 * groundWeight, now, 0.26);
    this.coastGain.gain.setTargetAtTime(coast * 0.105 * surfWave * groundWeight, now, 0.26);


  }

  public updateTraffic(dt: number, cars: readonly UnifiedVehicle[], listener: Vector3, right: Vector3): void {
    if (!this.scorePlaying || !this.ctx || !this.trafficGain || !this.trafficFilter || !this.trafficMotor || !this.trafficPan) return;
    this.trafficTimer -= dt;
    if (this.trafficTimer > 0) return;
    this.trafficTimer = .10;
    let nearest: UnifiedVehicle | undefined;
    let closestSq = 42 * 42;
    for (const car of cars) {
      if (car.mode !== 'traffic' || !car.mesh.visible || car.currentTrafficSpeed < .5) continue;
      const distanceSq = listener.distanceToSquared(car.position);
      if (distanceSq >= closestSq) continue;
      nearest = car;
      closestSq = distanceSq;
    }
    const now = this.ctx.currentTime;
    if (!nearest) {
      this.trafficGain.gain.setTargetAtTime(0, now, .12);
      return;
    }
    const distance = Math.max(1, Math.sqrt(closestSq));
    const dx = (nearest.position.x - listener.x) / distance;
    const dy = (nearest.position.y - listener.y) / distance;
    const dz = (nearest.position.z - listener.z) / distance;
    const speed = Math.min(30, nearest.currentTrafficSpeed);
    const receding = speed * (dx * nearest.forward.x + dy * nearest.forward.y + dz * nearest.forward.z);
    const proximity = 1 - distance / 42;
    this.trafficPan.pan.setTargetAtTime(Math.max(-1, Math.min(1, dx * right.x + dy * right.y + dz * right.z)), now, .12);
    this.trafficMotor.frequency.setTargetAtTime((38 + speed * 2.4) * 343 / (343 + receding), now, .15);
    this.trafficFilter.frequency.setTargetAtTime(320 + speed * 26 + proximity * 460, now, .12);
    this.trafficGain.gain.setTargetAtTime(.34 * proximity * proximity * Math.min(1, speed / 5), now, .12);
  }

  public birdCall(coastal:boolean):void {
    const ctx=this.ctx;
    if(!this.scorePlaying || !ctx || !this.ambienceDuck || ctx.state!=='running')return;
    for(let i=0;i<(coastal?2:3);i++){
      const voice=ctx.createOscillator(), level=ctx.createGain(), start=ctx.currentTime+i*(coastal?.23:.14);
      const note=coastal?1140+i*140:2650+i*114, duration=coastal?.24:.09;
      voice.type=coastal?'triangle':'sine';
      voice.frequency.setValueAtTime(note,start);voice.frequency.exponentialRampToValueAtTime(note*(coastal?1.15:1.33),start+duration*.28);
      voice.frequency.exponentialRampToValueAtTime(note*(coastal?.77:.94),start+duration);
      level.gain.setValueAtTime(.0001,start);level.gain.exponentialRampToValueAtTime(coastal?.025:.016,start+.018);
      level.gain.exponentialRampToValueAtTime(.0001,start+duration);
      voice.connect(level).connect(this.ambienceDuck);voice.onended=()=>{voice.disconnect();level.disconnect();};
      voice.start(start);voice.stop(start+duration+.01);
    }
  }

  public setScorePlaying(playing: boolean): void {
    if (this.scorePlaying === playing) return;
    this.scorePlaying = playing;
    this.score?.setPlaying(playing);
    const context = this.ctx;
    const gain = this.playbackGain?.gain;
    if (!context || !gain) return;
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    const now = context.currentTime;
    holdAudioParam(gain, now);
    gain.linearRampToValueAtTime(playing ? 1 : 0, now + (playing ? 0.15 : 0.11));
    if (playing) {
      if (context.state === 'suspended') void context.resume().catch(() => {});
      return;
    }
    this.previousFlightSpeed = null;
    this.boostAir = 0;
    this.brakeAir = 0;
    this.setOpticBlast(false);
    this.pauseTimer = window.setTimeout(() => {
      this.pauseTimer = null;
      if (context.state !== 'running' || this.scorePlaying) return;
      void context.suspend().then(() => {
        // Resume may have been requested while suspend was still in flight.
        if (this.scorePlaying) return context.resume();
      }).catch(() => {});
    }, 165);
  }

  public updateScore(dt:number, scene:ScoreScene):void { this.score?.update(dt,scene); }

  public getScoreState() {
    return this.score?.getState((this.playbackGain?.gain.value ?? 0) * (this.masterGain?.gain.value ?? 0) * (this.musicGain?.gain.value ?? 0) * (this.musicDuck?.gain.value ?? 0)) ?? null;
  }

  private makeRoomForImpact(depth: number, holdSeconds: number): void {
    if (!this.ctx || !this.musicDuck || !this.ambienceDuck || !this.scorePlaying) return;
    const now = this.ctx.currentTime;
    this.duckDepth = Math.max(depth, now < this.duckUntil ? this.duckDepth : 0);
    this.duckUntil = Math.max(this.duckUntil, now + holdSeconds);
    const music = this.musicDuck.gain;
    const ambience = this.ambienceDuck.gain;
    holdAudioParam(music, now);
    holdAudioParam(ambience, now);
    music.setTargetAtTime(1 - this.duckDepth, now, 0.018);
    ambience.setTargetAtTime(1 - this.duckDepth * 0.68, now, 0.02);
    music.setTargetAtTime(1, this.duckUntil, 0.24);
    ambience.setTargetAtTime(1, this.duckUntil, 0.19);
  }

  public playFootstep(surface: SurfaceType, intensity = 0.8): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const sampleFamily = surface === 'concrete' || surface === 'asphalt' ? 'stepConcrete'
      : surface === 'wood' ? 'stepWood' : surface === 'grass' ? 'stepGrass' : null;
    if (sampleFamily && this.samples?.play(sampleFamily, intensity, 0.09)) return;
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

  public playSonicBoom(): void {
    if (!this.ctx || !this.masterGain || !this.started) return;
    for (const [delay,volume] of [[0,.35],[.088,.19]]) {
      const time=this.ctx.currentTime+delay;
      const osc=this.ctx.createOscillator(), envelope=this.ctx.createGain();
      osc.frequency.setValueAtTime(112,time);
      osc.frequency.exponentialRampToValueAtTime(32,time+.26);
      envelope.gain.setValueAtTime(.001,time);
      envelope.gain.exponentialRampToValueAtTime(volume,time+.008);
      envelope.gain.exponentialRampToValueAtTime(.001,time+.32);
      osc.connect(envelope);envelope.connect(this.masterGain);osc.start(time);osc.stop(time+.33);
      osc.onended=()=>{osc.disconnect();envelope.disconnect();};
    }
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

  public playPanelBreak(material: PanelSound = 'hard'): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.makeRoomForImpact(0.31, 0.12);
    if (this.samples?.play(material, 1.1, 0.10)) return;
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

  public setSubmersion(depth: number): void {
    if (!this.ctx || !this.waterFilter) return;
    const cutoff = 850 + 19150 * Math.exp(-Math.max(0, depth - .6) * 1.12);
    if (Math.abs(cutoff - this.lastCutoff) < 30) return;
    this.lastCutoff = cutoff;
    this.waterFilter.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, .12);
  }

  public playImpactSlam(isWater = false): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.makeRoomForImpact(0.58, 0.22);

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

  public playHardCollision(material: 'metal' | 'hard' = 'hard'): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCollisionAt < 0.095) return;
    this.lastCollisionAt = now;
    this.makeRoomForImpact(0.23, 0.10);
    if (this.samples?.play(material, 1, 0.10)) return;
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
    if (heavy) this.makeRoomForImpact(0.32, 0.13);
    if (this.samples?.play('punch', heavy ? 1 : 0.62, 0.055)) return;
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
    if (this.samples?.play('wood', 1, 0.12)) return;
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
