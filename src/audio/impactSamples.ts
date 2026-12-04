const families = ['stepConcrete', 'stepWood', 'stepGrass', 'metal', 'wood', 'glass', 'punch', 'hard'] as const;
type SampleFamily = typeof families[number];
export type PanelSound = 'metal' | 'wood' | 'glass' | 'hard';

interface SampleManifest {
  schema: string;
  families: Record<SampleFamily, string[]>;
}

interface SampleBank {
  clips: AudioBuffer[];
  cursor: number;
  lastPlayedAt: number;
}

export class ImpactSamples {
  private readonly output: GainNode;
  private readonly banks = new Map<SampleFamily, SampleBank>();
  private playingVoices = 0;

  constructor(private readonly context: AudioContext, destination: GainNode) {
    this.output = context.createGain();
    this.output.gain.value = 0.68;
    this.output.connect(destination);
    void this.load();
  }

  private async load(): Promise<void> {
    const root = new URL('audio/kenney-impact/', document.baseURI);
    try {
      const response = await fetch(new URL('manifest.json', root));
      if (!response.ok) return;
      const manifest = await response.json() as SampleManifest;
      if (manifest.schema !== 'impact.audio_bank.v1') return;

      const queue = families.flatMap(family => {
        const files = manifest.families[family];
        if (!Array.isArray(files) || files.length !== 3) return [];
        const clips: AudioBuffer[] = [];
        const bank = { clips, cursor: 0, lastPlayedAt: -Infinity };
        this.banks.set(family, bank);
        return files.map((file, index) => ({ file, index, bank }));
      });
      let next = 0;
      const loadBatch = async (): Promise<void> => {
        while (next < queue.length) {
          const { file, index, bank } = queue[next++];
          if (!/^[a-zA-Z0-9_]+\.ogg$/.test(file)) continue;
          try {
            const clipResponse = await fetch(new URL(file, root));
            if (!clipResponse.ok) continue;
            const buffer = await this.context.decodeAudioData(await clipResponse.arrayBuffer());
            if (buffer.duration > 0 && buffer.duration <= 5) bank.clips[index] = buffer;
          } catch {
            // Available variants still work when one file fails to load or decode.
          }
        }
      };
      await Promise.all(Array.from({ length: 4 }, loadBatch));
      for (const bank of this.banks.values()) bank.clips = bank.clips.filter(Boolean);
    } catch {
      // The score, ambience and synthesized interaction sounds remain available.
    }
  }

  /** Returns false only when the caller should use its synthesized sound. */
  public play(family: SampleFamily, intensity: number, cooldown: number): boolean {
    if (this.context.state !== 'running') return true;
    const bank = this.banks.get(family);
    if (!bank?.clips.length) return false;
    const time = this.context.currentTime;
    if (time - bank.lastPlayedAt < cooldown || this.playingVoices >= 6) return true;

    const clip = bank.clips[bank.cursor % bank.clips.length];
    if (!clip) return false;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    const strength = Math.max(0, Math.min(1.5, intensity));
    source.buffer = clip;
    source.playbackRate.value = 0.97 + (bank.cursor % 3) * 0.03;
    const baseGain = family.startsWith('step') ? 0.17 : 0.24;
    gain.gain.value = Math.min(0.30, baseGain * strength);
    source.connect(gain);
    gain.connect(this.output);
    source.onended = () => {
      this.playingVoices--;
      source.disconnect();
      gain.disconnect();
    };
    bank.lastPlayedAt = time;
    bank.cursor++;
    this.playingVoices++;
    source.start(time);
    return true;
  }
}
