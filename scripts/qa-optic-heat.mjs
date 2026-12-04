import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import * as T from 'three';

const out='output/optica';fs.mkdirSync(out,{recursive:true});
const result=await build({stdin:{contents:`
export { OpticBurns } from './src/world/opticBurns';
export { OPTIC_RANGE_M,OpticTrace } from './src/world/opticTrace';
export { CollisionWorld } from './src/world/collision';
export { PLANET_RADIUS, getPlanetElevation,latLonToDir } from './src/world/planet';`,resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'cjs',external:['three'],write:false});
const mod={exports:{}};
new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const {OpticBurns,OpticTrace,CollisionWorld,PLANET_RADIUS,getPlanetElevation,latLonToDir,OPTIC_RANGE_M}=mod.exports;
const v=(x,y,z)=>new T.Vector3(x,y,z);
const world=new CollisionWorld(),trace=new OpticTrace(world),scene=new T.Scene();
const burns=new OpticBurns(scene,world);
const origin=v(0,PLANET_RADIUS+385,0),direction=v(0,0,1),step=1/60;
const frame=(n=1,onBurn=()=>false)=>{for(let i=0;i<n;i++)burns.update(step,onBurn);};
const box=(id,z,material='metal',depth=.15)=>CollisionWorld.makeOrientedBox({id,center:origin.clone().add(v(0,0,z)),
  quat:new T.Quaternion(),hx:1.6,hy:2.3,hz:depth,surface:material,isSolid:true,tag:'wall'});
const report={rangeMeters:OPTIC_RANGE_M,occlusion:[],heat:{},water:{}};
const distant=box('metal_lejano',471), thin=box('cristal_intacto',193,'concrete',.025);
world.addOBB(distant);world.addOBB(thin);
for(const [id,z] of [[thin.id,192.975],[distant.id,470.85],[null,600]]){
  const hit=trace.cast(origin,direction);
  assert.equal(hit.id,id);assert(Math.abs(hit.distance-z)<1e-6);
  report.occlusion.push({id,z:hit.distance});
  if(id)world.removeBoxById(id);
}
const crate=box('madera',180,'wood');world.addOBB(crate);
let onFireCalls=0;
for(let i=0;i<8;i++){burns.touch(trace.cast(origin,direction));frame(6);}
assert.equal(burns.snapshot().burning,1);
const saved=burns.capture();assert.equal(saved.length,1);
frame(90,()=>{onFireCalls++;return false});
assert(onFireCalls>=1&&onFireCalls<=2);const mounted=scene.getObjectByName('Marcas de quemado');
const matrix=new T.Matrix4();mounted.getMatrixAt(0,matrix);const previous=new T.Vector3().setFromMatrixPosition(matrix);
world.removeBoxById(crate.id);const shifted=box('madera',181,'wood');world.addOBB(shifted);frame(8);
mounted.getMatrixAt(0,matrix);assert.equal(Math.round(new T.Vector3().setFromMatrixPosition(matrix).z-previous.z),1);
burns.clear();assert.equal(burns.snapshot().scars,0);burns.restore(saved);frame(8);
assert.equal(burns.snapshot().burning,1);assert.equal(burns.snapshot().scars,1);
frame(360);assert.equal(burns.snapshot().burning,0);assert.equal(burns.snapshot().scars,1);
report.heat={onFireCalls,movingAttachmentM:1,restored:saved.length,cool:burns.snapshot()};
const wet=latLonToDir(0,0);
let found=false;for(let lat=-75;lat<80&&!found;lat+=15)for(let lon=-175;lon<180;lon+=15){
  latLonToDir(lat,lon,wet);if(getPlanetElevation(wet)<-8){found=true;break;}
}
assert(found);
const waterHit=trace.cast(wet.clone().multiplyScalar(PLANET_RADIUS+20),wet.clone().negate());
assert.equal(waterHit.surface,'water');assert(Math.abs(waterHit.distance-20)<1e-6);
const shore=waterHit.point.clone();
const wetWood=CollisionWorld.makeOrientedBox({id:'madera_mojada',center:shore.clone().addScaledVector(wet,.12),
  quat:new T.Quaternion(),hx:.5,hy:.6,hz:.6,surface:'wood',isSolid:true,tag:'crate'});
world.addOBB(wetWood);
for(let i=0;i<6;i++){burns.touch({id:wetWood.id,surface:'wood',point:wetWood.origin,normal:wet,tag:'crate'});frame(6);}
assert.equal(burns.snapshot().burning,1);
burns.touch(waterHit);frame(8);assert.equal(burns.snapshot().burning,0);assert(burns.snapshot().quenched>0);
report.water={distanceToSurfaceM:waterHit.distance,vapor:burns.snapshot().plumes,quenched:burns.snapshot().quenched};
for(let i=0;i<80;i++)burns.touch({id:'terrain',surface:'grass',point:origin.clone().add(v(i*3,0,0)),normal:v(0,1,0)});
frame();assert(burns.snapshot().marks<=48&&burns.snapshot().plumes<=8);report.bounded=burns.snapshot();
fs.writeFileSync(out+'/fisica.json',JSON.stringify(report,null,2));console.log(report);
