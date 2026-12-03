import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import * as THREE from 'three';
const compiled=await build({stdin:{contents:"export {createTerrainGeometry,getPlanetElevation,PLANET_RADIUS,getTerrainStats} from './src/world/planet'; export {createWorldSites} from './src/world/worldLife';",resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'cjs',external:['three'],write:false});
const mod={exports:{}};new Function('require','module','exports',compiled.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const {createTerrainGeometry,getPlanetElevation,PLANET_RADIUS,createWorldSites,getTerrainStats}=mod.exports;
const mesh=new THREE.Mesh(createTerrainGeometry(),new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));mesh.updateMatrixWorld();
const ray=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3()),golden=Math.PI*(3-Math.sqrt(5));
let maxError=0,totalError=0;
for(let i=0;i<1000;i++){
 const y=1-2*(i+.5)/1000,r=Math.sqrt(1-y*y),angle=i*golden;
 const dir=new THREE.Vector3(Math.cos(angle)*r,y,Math.sin(angle)*r);ray.ray.direction.copy(dir);
 const hit=ray.intersectObject(mesh)[0];assert(hit,`No terrain at sample ${i}`);
 const error=Math.abs(hit.distance-PLANET_RADIUS-getPlanetElevation(dir));maxError=Math.max(maxError,error);totalError+=error;
}
assert(maxError<.001,`Visual/physics height differs ${maxError}m`);
const pads=createWorldSites().map(site=>{
 let max=0;
 for(const x of [-10,0,10])for(const z of [-9,0,9]){
  const point=new THREE.Vector3(x,0,z).applyQuaternion(site.frame.quat).add(site.pos);
  const error=Math.abs(point.length()-PLANET_RADIUS-getPlanetElevation(point.clone().normalize()));max=Math.max(max,error);
 }
 assert(max<.005,`${site.name}: platform/ground mismatch ${max}m`);return {name:site.name,maxErrorM:max};
});
const result={raycastSamples:1000,maxErrorM:maxError,meanErrorM:totalError/1000,pads,terrain:getTerrainStats()};
fs.mkdirSync('output/v48',{recursive:true});fs.writeFileSync('output/v48/terrain-validation.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
