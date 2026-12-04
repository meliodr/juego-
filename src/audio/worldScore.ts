import type { CityId } from '../types';
import { FlightScore, holdAudioParam } from './flightScore';

export interface ScoreScene {
  city: CityId;
  localHour: number;
  altitude: number;
  speed: number;
  flying: boolean;
  underwater: boolean;
  fighting: boolean;
  colossus: boolean;
  rescue: boolean;
  event: 'meteor'|'volcano'|null;
  radio?: { presence: number; pan: number };
}

const availableMusic = new Set(__LOCAL_MUSIC_FILES__);
const calm = 'MX_HorizonteLibre.wav';
const intense = 'MX_PulsoDeAltura.wav';

function recording(localName: string, original: string): string {
  const filename = localName + '.mp3';
  return availableMusic.has(filename) ? 'descargas/' + filename : original;
}

const cues = {
  meteor: recording('Hard_Landing', intense),
  volcano: recording('Gravel_and_Bone', intense),
  colossus: recording('Titan_s_Grip', intense),
  fight: recording('The_Velvet_Blade', intense),
  rescue: recording('The_Oath_I_Keep', intense),
  coast: recording('Where_the_Storm_Ends', calm),
  cruise: recording('Beyond_the_Horizon_Line', intense),
  skyline: recording('Every_Skyline_Leads_To_You', calm),
  night: recording('Half_Past_Two', calm),
  industry: recording('Concrete_and_Steel', intense),
  transit: recording('Three_Green_Lights', calm),
  ridges: recording('Gravel_and_Bone', intense),
  streets: recording('The_Rooftops_Wear_The_Sun', calm),
} as const;
type Cue = keyof typeof cues;

export function chooseCue(s:ScoreScene): Cue {
  if (s.colossus) return 'colossus';
  if (s.event) return s.event;
  if (s.fighting) return 'fight';
  if (s.rescue) return 'rescue';
  if (s.underwater) return 'coast';
  if (s.flying && (s.altitude>145 || s.speed>65)) return 'cruise';
  if (s.flying && (s.altitude>20 || s.speed>13)) return 'skyline';
  if (s.localHour<5.8 || s.localHour>19.5) return 'night';
  if (s.city==='forja_sur' || s.city==='nova_austral') return 'industry';
  if (s.city==='puerto_delta' || s.city==='costa_ambar') return 'coast';
  if (s.city==='cumbre_alta' || s.city==='altos_de_lumbre') return 'ridges';
  if (s.city==='estacion_meridiana' || s.city==='vertice_norte') return 'transit';
  return 'streets';
}

type Deck = {audio:HTMLAudioElement; gain:GainNode; track:string; stopAt:number};

/** Keep the current recording audible until the next one starts. */
export class WorldScore {
  private readonly decks:Deck[];
  private readonly positions=new Map<string,number>();
  private current=-1;
  private incoming=-1;
  private playing=false;
  private serial=0;
  private candidate:Cue|null=null;
  private currentCue:Cue|null=null;
  private candidateTime=0;
  private failed=new Set<string>();
  private fallback:FlightScore|null=null;
  private readonly fallbackGain:GainNode;
  private readonly scoreGain: GainNode;
  private readonly radioGain: GainNode;
  private readonly radioPan: StereoPannerNode;
  private radioPresence = 0;
  private speakerDirection = 0;

  constructor(private readonly context:AudioContext, output:GainNode) {
    this.scoreGain = context.createGain();
    this.scoreGain.connect(output);
    this.radioGain = context.createGain();
    this.radioGain.channelCount = 1;
    this.radioGain.channelCountMode = 'explicit';
    this.radioGain.gain.value = 0;
    const bassCut = context.createBiquadFilter();
    bassCut.type = 'highpass';
    bassCut.frequency.value = 195;
    const trebleCut = context.createBiquadFilter();
    trebleCut.type = 'lowpass';
    trebleCut.frequency.value = 3900;
    this.radioPan = context.createStereoPanner();
    this.radioGain.connect(bassCut).connect(trebleCut).connect(this.radioPan).connect(output);
    this.fallbackGain=context.createGain();this.fallbackGain.connect(output);
    this.decks=Array.from({length:2},()=>{
      const audio=new Audio();audio.preload='none';audio.loop=true;
      const gain=context.createGain();gain.gain.value=0;
      context.createMediaElementSource(audio).connect(gain);
      gain.connect(this.scoreGain);
      gain.connect(this.radioGain);
      return {audio,gain,track:'',stopAt:Infinity};
    });
  }

  setPlaying(play:boolean) {
    if(this.playing===play) return;
    this.playing=play;
    this.fallback?.setPlaying(play && this.current < 0);
    this.serial++;
    if(this.incoming>=0){this.unload(this.incoming);this.incoming=-1;}
    for(const [i,deck] of this.decks.entries()) {
      if(!play) deck.audio.pause();
      else if(i===this.current) void deck.audio.play().catch(()=>{});
      else if(deck.track) this.unload(i);
    }
  }

  update(seconds:number,scene:ScoreScene) {
    if(!this.playing) return;
    this.fallback?.update(seconds,scene.speed,scene.flying);
    for(let i=0;i<this.decks.length;i++) if(i!==this.current && this.decks[i].stopAt<=this.context.currentTime) this.unload(i);
    const next=chooseCue(scene);
    // A shop radio locates the same recording in the room. It needs no extra media stream.
    const inShop = !scene.flying && !scene.fighting && !scene.colossus && !scene.event && !scene.underwater && !scene.rescue;
    const presence = inShop ? scene.radio?.presence ?? 0 : 0;
    const pan = presence > 0 ? scene.radio?.pan ?? 0 : 0;
    if (Math.abs(presence - this.radioPresence) > .012 || (presence === 0 && this.radioPresence !== 0)) {
      const now = this.context.currentTime;
      this.scoreGain.gain.setTargetAtTime(1 - presence, now, .22);
      this.radioGain.gain.setTargetAtTime(presence * (.42 + .56 * presence), now, .22);
      this.radioPresence = presence;
    }
    if (Math.abs(this.speakerDirection - pan) > .015) {
      this.radioPan.pan.setTargetAtTime(pan, this.context.currentTime, .12);
      this.speakerDirection = pan;
    }
    if(next!==this.candidate){this.candidate=next;this.candidateTime=0;}
    this.candidateTime+=seconds;
    const urgent=next==='meteor'||next==='volcano'||next==='fight'||next==='colossus';
    const hold = urgent ? .48 : next === 'rescue' ? 1.15 : 3.25;
    if(this.current>=0 && this.decks[this.current].track===cues[next]){this.currentCue=next;return;}
    if(this.incoming>=0 || this.failed.has(cues[next]) || this.current>=0 && this.candidateTime<hold) return;
    void this.select(next);
  }

  private unload(index: number): void {
    const deck = this.decks[index];
    if (deck.track && deck.audio.currentTime > 0) this.positions.set(deck.track, deck.audio.currentTime);
    deck.audio.pause();
    deck.audio.removeAttribute('src');
    deck.audio.load();
    deck.track = '';
    deck.stopAt = Infinity;
  }

  private async select(cue: Cue): Promise<void> {
    const serial = ++this.serial;
    const index = this.current === 0 ? 1 : 0;
    const deck = this.decks[index];
    const name = cues[cue];
    this.incoming = index;
    if (deck.track) this.unload(index);
    deck.track = name;
    deck.stopAt = Infinity;

    try {
      deck.audio.src = new URL('audio/' + name, document.baseURI).href;
      const offset = this.positions.get(name) ?? 0;
      if (offset > 0) deck.audio.currentTime = offset;
      deck.gain.gain.cancelScheduledValues(this.context.currentTime);
      deck.gain.gain.value = 0;
      await deck.audio.play();
      if (serial !== this.serial || !this.playing) return;
      if (this.candidate !== cue) {
        this.unload(index);
        return;
      }

      const now = this.context.currentTime;
      const duration = this.current < 0 ? .55 : 1.8;
      deck.gain.gain.setValueAtTime(0, now);
      deck.gain.gain.linearRampToValueAtTime(.88, now + duration);
      if (this.current >= 0) {
        const previous = this.decks[this.current];
        holdAudioParam(previous.gain.gain, now);
        previous.gain.gain.linearRampToValueAtTime(0, now + duration);
        previous.stopAt = now + duration;
      }
      if (this.fallback) {
        this.fallbackGain.gain.setTargetAtTime(0, now, .18);
        this.fallback.setPlaying(false);
      }
      this.current = index;
      this.currentCue = cue;
    } catch (error) {
      if (serial !== this.serial || !this.playing) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') return;
      this.failed.add(name);
      this.unload(index);
      if (this.current < 0 && !this.fallback) {
        this.fallback = new FlightScore(this.context, this.fallbackGain);
        this.fallback.setPlaying(true);
      }
    } finally {
      if (serial === this.serial) this.incoming = -1;
    }
  }

  getState(audible=1) {
    const deck=this.current>=0?this.decks[this.current]:null;
    return {context:this.context.state, playing:this.playing, track:deck?.track??this.fallback?.getState().track??null,
      scene:this.currentCue, candidate:this.candidate, ready:this.decks.filter(x=>x.audio.readyState>=2).length,
      time:deck?.audio.currentTime??0, paused:deck?.audio.paused??true,
      levels:this.decks.map(x=>x.gain.gain.value*audible), streams:this.decks.filter(x=>x.track!=='').length,
      radioMix:this.radioPresence, radioPan:this.speakerDirection, failures:[...this.failed]};
  }
}
