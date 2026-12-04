const TRACKS = ['MX_HorizonteLibre.wav', 'MX_PulsoDeAltura.wav'] as const;
const BEATS_PER_LOOP = 64;
const TRACK_LEVELS = [1, 0.86] as const;

export function holdAudioParam(param: AudioParam, time: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(time);
  } else {
    const value = param.value;
    param.cancelScheduledValues(time);
    param.setValueAtTime(value, time);
  }
}

export class FlightScore {
  private readonly mix: (GainNode | null)[] = [null, null];
  private startTime = 0;
  private beatSeconds = 60 / 108;
  private playing = false;
  private intense = false;
  private fastFor = 0;
  private calmFor = 0;

  constructor(private readonly context: AudioContext, private readonly output: GainNode) {
    void this.load();
  }

  private async load(): Promise<void> {
    const tracks = await Promise.allSettled(TRACKS.map(async name => {
      const response = await fetch(new URL(`audio/${name}`, document.baseURI));
      if (!response.ok) throw new Error(`Audio HTTP ${response.status}`);
      return this.context.decodeAudioData(await response.arrayBuffer());
    }));
    if (this.context.state === 'closed') return;

    this.startTime = this.context.currentTime + 0.05;
    tracks.forEach((track, index) => {
      if (track.status !== 'fulfilled') return;
      this.beatSeconds = track.value.duration / BEATS_PER_LOOP;
      const source = this.context.createBufferSource();
      const gain = this.context.createGain();
      source.buffer = track.value;
      source.loop = true;
      gain.gain.value = 0;
      source.connect(gain);
      gain.connect(this.output);
      this.mix[index] = gain;
      source.start(this.startTime);
    });
    this.fade(false);
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
  }

  public update(dt: number, speedMps: number, flying: boolean, boosting = false, braking = false): void {
    if (!this.playing) return;
    const fast = flying && !braking && speedMps >= (boosting ? 22 : 44);
    const calm = !flying || (!fast && speedMps < 30);
    this.fastFor = fast ? this.fastFor + dt : 0;
    this.calmFor = calm ? this.calmFor + dt : 0;

    const next = this.intense ? this.calmFor < 2.6 : this.fastFor >= 0.8;
    if (next === this.intense) return;
    this.intense = next;
    this.fade(true);
  }

  private fade(onBeat: boolean): void {
    const [explore, pulse] = this.mix;
    const active = (this.intense ? pulse : explore) ?? explore ?? pulse;
    const now = this.context.currentTime;
    const beatsElapsed = Math.max(0, (now + 0.025 - this.startTime) / this.beatSeconds);
    const start = onBeat
      ? this.startTime + Math.ceil(beatsElapsed) * this.beatSeconds
      : Math.max(now, this.startTime);
    const end = start + (onBeat ? this.beatSeconds * 0.78 : 0.16);
    this.mix.forEach((gain, index) => {
      if (!gain) return;
      const param = gain.gain;
      const level = param.value;
      holdAudioParam(param, now);
      param.setValueAtTime(level, start);
      param.linearRampToValueAtTime(gain === active ? TRACK_LEVELS[index] : 0, end);
    });
  }

  public getState(audible = 1) {
    const [explore, pulse] = this.mix;
    const pulseSelected = pulse !== null && (this.intense || explore === null);
    return {
      ready: this.mix.filter(Boolean).length,
      context: this.context.state,
      track: pulseSelected ? 'pulso' : 'horizonte',
      playing: this.playing,
      levels: this.mix.map(gain => (gain?.gain.value ?? 0) * audible),
    };
  }
}
