import * as T from 'three';
import type { GameSettings } from '../types';
import { CITIES, PLANET_RADIUS as R, canExcavateTerrain, getPlanetElevation, latLonToDir, getRegionDef } from './planet';
import { calderaUp,calderaEast,calderaNorth,volcanicHeat } from './volcanicRelief';
import { terrainDamage } from './terrainDamage';
import { NaturalEventEffects } from './naturalEventEffects';

const FALL=6.2, AFTERGLOW=14, INITIAL_METEOR=48, INITIAL_VOLCANO=72;
type Kind='meteorito'|'volcan';
type Hooks={impact:(point:T.Vector3)=>void; tremor:(point:T.Vector3)=>void; announce:(message:string)=>void};
type Flight={up:T.Vector3;tangent:T.Vector3;age:number};
export interface NaturalEventsSave {
  seed:number;meteorIn:number;volcanoTime:number;falls:number;impacts:number;eruptions:number;
  flight?:{up:number[];heading:number[];age:number};
}
const axes=new T.Vector3(),right=new T.Vector3(),cross=new T.Vector3(),probe=new T.Vector3();
function roomForImpact(up:T.Vector3):boolean {
  if(up.angleTo(calderaUp)*R<285 || getPlanetElevation(up)<4 || !canExcavateTerrain(up) || !terrainDamage.acceptsMeteor(up))return false;
  for(const city of CITIES)if(up.dot(getRegionDef(city.id).centerDir)>Math.cos((city.radiusM+46)/R))return false;
  // Include the full potential crater and its rim when checking highway and settlement reserves.
  right.set(up.z,0,-up.x);if(right.lengthSq()<.0001)right.set(1,0,0);right.normalize();
  cross.crossVectors(up,right).normalize();
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4;
    probe.copy(up).multiplyScalar(R).addScaledVector(right,34*Math.cos(a)).addScaledVector(cross,34*Math.sin(a)).normalize();
    if(!canExcavateTerrain(probe) || getPlanetElevation(probe)<1.5)return false;
  }
  return true;
}

function heatAt(age:number):number {
  if(age<0)return 0;
  const rise=T.MathUtils.smoothstep(age,.2,7.5);
  const fade=1-T.MathUtils.smoothstep(age,23,40);
  return rise*fade*(.91+.09*Math.sin(age*1.37));
}

export class NaturalEvents {
  public readonly volcano=calderaUp.clone().multiplyScalar(R+getPlanetElevation(calderaUp)+1.5);
  private readonly effects:NaturalEventEffects;
  private seed=0x2e440117;
  private meteorIn=INITIAL_METEOR;
  private volcanoTime=-INITIAL_VOLCANO;
  private falls=0;
  private impacts=0;
  private eruptions=0;
  private flight:Flight|null=null;
  private readonly impactPoint=new T.Vector3();
  private readonly rock=new T.Vector3();
  private readonly tail=new T.Vector3();
  private readonly direction=new T.Vector3();
  private readonly sideways=new T.Vector3();
  private readonly chosen=new T.Vector3();
  private readonly vent=new T.Vector3();
  constructor(scene:T.Scene,private readonly hooks:Hooks) {this.effects=new NaturalEventEffects(scene);}
  setQuality(quality:GameSettings['particles']):void {this.effects.setQuality(quality);}
  private random():number{this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return this.seed/4294967296;}
  get meteorTarget():T.Vector3|null{return this.flight?this.impactPoint:null;}
  private localMeteor(pos:T.Vector3):number {
    if(!this.flight)return 0;
    const a=this.flight.age;
    const intensity=a<FALL?.34+.66*T.MathUtils.smoothstep(a,0,FALL):1-T.MathUtils.smoothstep(a,FALL,FALL+8);
    return intensity*(1-T.MathUtils.smoothstep(pos.distanceTo(this.impactPoint),90,710));
  }
  private localVolcano(pos:T.Vector3):number {
    return heatAt(this.volcanoTime)*(1-T.MathUtils.smoothstep(pos.distanceTo(this.volcano),120,950));
  }
  activity(pos:T.Vector3):number {return Math.max(this.localVolcano(pos),this.localMeteor(pos));}
  threatAt(pos:T.Vector3):'meteor'|'volcano'|null {
    const meteor=this.localMeteor(pos),volcano=this.localVolcano(pos);
    return Math.max(meteor,volcano)<.055?null:meteor>=volcano?'meteor':'volcano';
  }
  private pickImpact(observer:T.Vector3,forward:T.Vector3):T.Vector3|null {
    const up=this.direction.copy(observer).normalize();
    const facing=axes.copy(forward).projectOnPlane(up);
    if(facing.lengthSq()<.001){facing.set(up.z,0,-up.x);if(facing.lengthSq()<.001)facing.set(1,0,0);}
    facing.normalize();this.sideways.crossVectors(up,facing);
    const bias=this.random()*.5-.25;
    for(const distance of [175,286,424,548,690])for(const yaw of [0,-.58,.64,-1.16,1.24,-1.97,2.07,Math.PI]){
      const angle=yaw+bias;
      this.chosen.copy(up).multiplyScalar(R).addScaledVector(facing,Math.cos(angle)*distance)
        .addScaledVector(this.sideways,Math.sin(angle)*distance).normalize();
      if(roomForImpact(this.chosen))return this.chosen;
    }
    return null;
  }
  private startMeteor(up:T.Vector3,forward:T.Vector3):void {
    const tangent=forward.clone().projectOnPlane(up);
    if(tangent.lengthSq()<.01)tangent.set(up.z,0,-up.x);
    if(tangent.lengthSq()<.01)tangent.set(1,0,0);
    tangent.normalize();
    this.flight={up:up.clone(),tangent,age:0};
    this.impactPoint.copy(up).multiplyScalar(R+getPlanetElevation(up));
    this.falls++;this.positionRock();
  }
  private positionRock():void {
    if(!this.flight)return;
    const f=this.flight,t=1-Math.min(1,f.age/FALL);
    this.rock.copy(this.impactPoint).addScaledVector(f.up,255*t+31*t*t).addScaledVector(f.tangent,183*t);
    this.tail.copy(f.up).multiplyScalar(255+62*t).addScaledVector(f.tangent,183).normalize();
  }
  update(dt:number,player:T.Vector3,heading:T.Vector3):void {
    const last=this.volcanoTime;
    this.volcanoTime+=dt;
    if(last<0 && this.volcanoTime>=0){
      this.eruptions++;
      if(player.distanceToSquared(this.volcano)<1000**2)this.hooks.announce('Actividad sísmica en la Caldera de Lumbre');
    }
    if(last<6 && this.volcanoTime>=6 && player.distanceToSquared(this.volcano)<440**2)this.hooks.tremor(this.volcano);
    if(this.volcanoTime>41)this.volcanoTime=-(129+this.random()*82);
    if(!this.flight){
      this.meteorIn-=dt;
      if(this.meteorIn<=0){
        const target=this.pickImpact(player,heading);
        if(target){
          this.startMeteor(target,this.sideways);
          this.hooks.announce('Bólido entrando en la atmósfera');
          this.meteorIn=108+this.random()*80;
        }else this.meteorIn=15;
      }
    }
    if(this.flight){
      const f=this.flight,prev=f.age;
      f.age+=dt;this.positionRock();
      if(prev<FALL && f.age>=FALL){
        this.impactPoint.copy(f.up).multiplyScalar(R+getPlanetElevation(f.up));
        if(roomForImpact(f.up) && terrainDamage.openCrater(this.impactPoint,106,'meteor')){
          this.impacts++;
          if(player.distanceToSquared(this.impactPoint)<880**2)this.effects.impact(this.impactPoint);
          this.hooks.impact(this.impactPoint);
        }
      }
      if(f.age>=FALL+AFTERGLOW)this.flight=null;
    }
    const heat=heatAt(this.volcanoTime);
    volcanicHeat.value=.12+.88*heat;
    // The hero may excavate the vent too. Attach emission to the current crater floor.
    if(player.distanceToSquared(this.volcano)<1150**2)this.vent.copy(calderaUp).multiplyScalar(R+getPlanetElevation(calderaUp)+1.5);
    else this.vent.copy(this.volcano);
    this.effects.update(dt,player,this.vent,heat,this.flight && this.flight.age<FALL?this.rock:null,this.tail);
  }
  visit(kind:Kind):{position:T.Vector3;target:T.Vector3;label:string} {
    this.effects.clear();
    if(kind==='volcan'){
      this.volcanoTime=.05;this.eruptions++;
      const position=this.volcano.clone().addScaledVector(calderaUp,157).addScaledVector(calderaEast,287).addScaledVector(calderaNorth,-157);
      return {position,target:this.volcano.clone().addScaledVector(calderaUp,48),label:'Caldera de Lumbre · Inicio de la erupción'};
    }
    const origin=latLonToDir(31,-30).multiplyScalar(R+40);
    const target=this.pickImpact(origin,calderaNorth)??latLonToDir(28,-41);
    this.startMeteor(target,calderaEast);this.meteorIn=142;
    const position=this.impactPoint.clone().addScaledVector(this.flight!.tangent,64).addScaledVector(this.flight!.up,94)
      .addScaledVector(this.sideways.crossVectors(this.flight!.up,this.flight!.tangent),-304);
    return {position,target:this.impactPoint.clone().addScaledVector(this.flight!.up,111).addScaledVector(this.flight!.tangent,86),
      label:'Entrada de un meteorito · Cuenca de Lumbre'};
  }
  capture():NaturalEventsSave {
    const f=this.flight;
    return {seed:this.seed,meteorIn:this.meteorIn,volcanoTime:this.volcanoTime,falls:this.falls,impacts:this.impacts,eruptions:this.eruptions,
      ...(f?{flight:{up:f.up.toArray(),heading:f.tangent.toArray(),age:f.age}}:{})};
  }
  restore(data?:NaturalEventsSave):void {
    this.effects.clear();this.flight=null;this.seed=0x2e440117;this.meteorIn=INITIAL_METEOR;this.volcanoTime=-INITIAL_VOLCANO;
    this.falls=this.impacts=this.eruptions=0;volcanicHeat.value=.12;
    if(!data || ![data.seed,data.meteorIn,data.volcanoTime,data.falls,data.impacts,data.eruptions].every(Number.isFinite))return;
    this.seed=data.seed>>>0;this.meteorIn=T.MathUtils.clamp(data.meteorIn,.001,200);this.volcanoTime=T.MathUtils.clamp(data.volcanoTime,-215,41);
    const f=data.flight;
    if(f && Number.isFinite(f.age) && f.age>=0 && f.age<FALL+AFTERGLOW &&
      [f.up,f.heading].every(v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite))){
      const up=new T.Vector3().fromArray(f.up),head=new T.Vector3().fromArray(f.heading);
      if(Math.abs(up.lengthSq()-1)<.015 && Math.abs(head.lengthSq()-1)<.015 && Math.abs(up.dot(head))<.05){
        this.startMeteor(up.normalize(),head);this.flight!.age=f.age;this.positionRock();
      }
    }
    this.falls=Math.max(0,Math.floor(data.falls));this.impacts=Math.max(0,Math.floor(data.impacts));this.eruptions=Math.max(0,Math.floor(data.eruptions));
    volcanicHeat.value=.12+.88*heatAt(this.volcanoTime);
  }
  snapshot() {
    const f=this.flight;
    return {volcano:this.volcano.toArray(),volcanoTime:this.volcanoTime,eruption:heatAt(this.volcanoTime),
      phase:this.volcanoTime<0?'reposo':this.volcanoTime<6?'temblor':this.volcanoTime<26?'erupción':'ceniza',
      meteor:this.meteorTarget?.toArray()??null,meteorPosition:f && f.age<FALL?this.rock.toArray():null,
      meteorAge:f?.age??null,meteorIn:this.meteorIn,falls:this.falls,impacts:this.impacts,eruptions:this.eruptions,effects:this.effects.stats()};
  }
}
