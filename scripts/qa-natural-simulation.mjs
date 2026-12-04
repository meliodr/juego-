import assert from 'node:assert/strict';
import {compileFunction} from 'node:vm';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {build} from 'esbuild';
import * as T from 'three';
const packed=await build({stdin:{contents:['planet','naturalEvents','volcanicRelief','terrainDamage'].map(f=>"export * from './src/world/"+f+"'").join(';'),resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',external:['three'],write:false}),m={exports:{}};
compileFunction(packed.outputFiles[0].text,['require','module','exports'])(createRequire(import.meta.url),m,m.exports);
const {NaturalEvents,terrainDamage,PLANET_RADIUS:R,getPlanetElevation:height,getCentralStartWorldPos,getRegionDef,CITIES,
  calderaEast:e,calderaNorth:n,calderaUp:u,canExcavateTerrain,latLonToDir}=m.exports;
let impacts=0,quakes=0,notes=[];
const events=new NaturalEvents(new T.Scene(),{impact:()=>impacts++,tremor:()=>quakes++,announce:text=>notes.push(text)});
const report={};
const around=(up,x,z)=>up.clone().multiplyScalar(R).addScaledVector(e,x).addScaledVector(n,z).normalize();
const rim=Array.from({length:16},(_,i)=>{const a=i*Math.PI/8;return height(around(u,75*Math.cos(a),75*Math.sin(a)));});
report.caldera={floor:height(u),rimMin:Math.min(...rim),rimMax:Math.max(...rim),outside:height(around(u,340,0))};
assert(report.caldera.rimMin>report.caldera.floor+32);
const hero=getCentralStartWorldPos(),forward=getRegionDef('central').frame.forward;
for(let i=0;i<70*60;i++)events.update(1/60,hero,forward);
report.organic=events.snapshot();report.organicNotices=notes.slice();
assert.equal(impacts,1);assert.equal(terrainDamage.getStats().craters,1);
const scar=terrainDamage.capture().craters[0],site=new T.Vector3().fromArray(scar.up);
report.safety={radius:scar.radius,depth:scar.depth,closestCityEdge:Math.min(...CITIES.map(c=>site.angleTo(getRegionDef(c.id).centerDir)*R-c.radiusM))};
assert(scar.depth>2 && report.safety.closestCityEdge>scar.radius && canExcavateTerrain(site));
for(let i=0;i<18*60;i++)events.update(1/60,events.volcano,e);
report.naturalEruption=events.snapshot();assert.equal(quakes,1);assert.equal(report.naturalEruption.eruptions,1);
assert(report.naturalEruption.effects.puffs>8 && report.naturalEruption.effects.bombs>4);
assert.equal(events.threatAt(events.volcano),'volcano');
events.restore();terrainDamage.clear();const route=events.visit('meteorito');
let state=events.snapshot();
assert(state.meteorPosition && state.meteor);
report.fallDistance=new T.Vector3().fromArray(state.meteor).distanceTo(new T.Vector3().fromArray(state.meteorPosition));
assert(report.fallDistance>280);
const target=new T.Vector3().fromArray(state.meteor);assert.equal(events.threatAt(target),'meteor');
for(let i=0;i<150;i++)events.update(1/60,route.position,e);
const active=events.capture();events.restore(active);
assert.equal(events.snapshot().meteorAge,active.flight.age);
for(let i=0;i<270;i++)events.update(1/60,route.position,e);
assert.equal(events.snapshot().impacts,1);
const end=events.capture();events.restore(end);
for(let i=0;i<1200;i++)events.update(1/60,route.position,e);
assert.equal(events.snapshot().impacts,1);assert.equal(terrainDamage.getStats().craters,1);
events.restore({meteorIn:NaN});assert.equal(events.snapshot().falls,0);
const old=events.capture();events.restore(undefined);assert.deepEqual(events.capture(),old);
const underSea=latLonToDir(-35,-110).multiplyScalar(R+8);for(let i=0;i<50*60;i++)events.update(1/60,underSea,e);
report.offshore=events.snapshot();
events.restore();events.setQuality('baja');events.visit('volcan');
for(let i=0;i<18*60;i++)events.update(1/60,events.volcano,e);
report.lowBudget=events.snapshot().effects;
assert(report.lowBudget.puffs<=28 && report.lowBudget.bombs<=7 && report.lowBudget.draws<=2);
report.maxBudget={puffs:88,bombs:20,draws:4};
// A planet filled with a player's old V3 craters must never be evicted by a meteor.
const sites=[];
for(let lat=-74;lat<76;lat+=7)for(let lon=-167;lon<178;lon+=11){
  const up=latLonToDir(lat,lon);
  if(canExcavateTerrain(up) && height(up)>12)sites.push(up);
}
assert(sites.length>22);
terrainDamage.restore({craters:sites.slice(0,16).map(up=>({up:up.toArray(),radius:5,depth:2})),tunnels:[]});
const legacy=terrainDamage.capture();assert.equal(legacy.craters.length,16);
const point=up=>up.clone().multiplyScalar(R+height(up));
assert.equal(terrainDamage.openCrater(point(sites[17]),106,'meteor'),false);assert.deepEqual(terrainDamage.capture(),legacy);
terrainDamage.restore({craters:legacy.craters.slice(0,12),tunnels:[]});
for(const up of sites.slice(17,23))assert(terrainDamage.openCrater(point(up),106,'meteor'));
const recycled=terrainDamage.capture();assert.equal(recycled.craters.length,16);
assert.deepEqual(recycled.craters.filter(c=>!c.atmospheric),legacy.craters.slice(0,12));
terrainDamage.restore(recycled);assert.equal(terrainDamage.capture().craters.filter(c=>c.atmospheric).length,4);
const reclaimed=new T.Vector3().fromArray(recycled.craters.find(c=>c.atmospheric).up);
assert(terrainDamage.openCrater(point(reclaimed),88));assert.equal(terrainDamage.capture().craters.filter(c=>c.atmospheric).length,3);
report.preservation={legacyProtected:16,legacyPreservedWhileRecycling:12,atmosphericLimit:4};
terrainDamage.clear();
function timeSteps(eruption) {
  const rates=[];
  for(let run=0;run<12;run++){
    events.restore();events.setQuality('media');
    const save=events.capture();save.volcanoTime=eruption?6:-100;save.meteorIn=180;events.restore(save);
    for(let i=0;i<360;i++)events.update(1/60,events.volcano,e);
    const start=performance.now();
    for(let i=0;i<420;i++)events.update(1/60,events.volcano,e);
    if(run>=2)rates.push((performance.now()-start)/420);
  }
  rates.sort((a,b)=>a-b);return {runs:rates.length,stepsPerRun:420,medianMs:rates[5],maxRunMeanMs:rates.at(-1)};
}
report.fixedStepCpu={calm:timeSteps(false),erupting:timeSteps(true)};
mkdirSync('output/qa-eventos',{recursive:true});
writeFileSync('output/qa-eventos/simulacion.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
