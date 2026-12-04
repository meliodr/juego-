import assert from 'node:assert/strict';
import {compileFunction} from 'node:vm';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {build} from 'esbuild';
import * as T from 'three';

const packed=await build({
  stdin:{contents:['ocean','oceanDetail','seaWaves','planet','hydrology'].map(name=>"export * from './src/world/"+name+"';").join('\n'),resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'cjs',external:['three'],write:false,
});
const module={exports:{}};
compileFunction(packed.outputFiles[0].text,['require','module','exports'])(createRequire(import.meta.url),module,module.exports);
const {buildSphericalOcean,OceanDetail,seaSwell,getWaterSurfaceRadius,setWaterTime,
  PLANET_RADIUS:R,latLonToDir,getPlanetElevation}=module.exports;
const uniforms={uPatchCenter:{value:new T.Vector2()},uPatchActive:{value:0}};
const shell=buildSphericalOcean(uniforms),detail=new OceanDetail(shell,uniforms);
const patch=detail.mesh.geometry,pos=patch.attributes.position,depth=patch.attributes.aDepth;
const uv=patch.attributes.uv,steps=Math.round(Math.sqrt(pos.count))-1,stride=steps+1;
const w=shell.geometry.parameters.widthSegments,h=shell.geometry.parameters.heightSegments;
const source=shell.geometry.attributes.position,sourcePt=new T.Vector3(),expected=new T.Vector3();
const centroid=new T.Vector3(),pt=new T.Vector3(),dir=new T.Vector3();
const samples=[],edges=[],rebuildMs=[],tracks=[new T.Vector3(436.86,-940.73,1530.09).normalize(),latLonToDir(-35,-110)];
// A wet cell on each side of the longitude texture seam.
for(const sign of [-1,1])for(let y=-.8;y<.8;y+=.075){
  dir.set(-1,y,sign*.000001).normalize();if(getPlanetElevation(dir)<-6){tracks.push(dir.clone());break;}
}
for(const track of tracks){
  detail.update(track.clone().multiplyScalar(R+2),true);
  assert(detail.mesh.visible);
  for(let j=0;j<=steps;j++)for(let i=0;i<=steps;i++){
    if(i!==0 && j!==0 && i!==steps && j!==steps)continue;
    const k=j*stride+i,gx=uv.getX(k)*w,gy=(1-uv.getY(k))*h;
    const ix=Math.floor(gx),iy=Math.floor(gy);
    const sx=gx-ix,sy=gy-iy,b=iy*(w+1)+T.MathUtils.euclideanModulo(ix,w),d=b+w+2;
    expected.fromBufferAttribute(source,b).multiplyScalar(1-Math.max(sx,sy));
    expected.addScaledVector(sourcePt.fromBufferAttribute(source,sx>=sy?b+1:b+w+1),Math.abs(sx-sy));
    expected.addScaledVector(sourcePt.fromBufferAttribute(source,d),Math.min(sx,sy));
    edges.push(expected.distanceTo(sourcePt.fromBufferAttribute(pos,k)));
  }
  for(const time of [.3,1.9,4.3,7.1]){
    setWaterTime(time);
    // Sample the rasterized triangle, not just the displaced vertices of the surface.
    for(let j=19;j<42;j+=2)for(let i=19;i<42;i+=2){
      const k=j*stride+i;
      for(const tri of [[k,k+1,k+stride+1],[k,k+stride,k+stride+1]]){
        if(Math.min(...tri.map(index=>depth.getX(index)))<=.8)continue;
        centroid.set(0,0,0);
        for(const index of tri){
          pt.fromBufferAttribute(pos,index);dir.copy(pt).normalize();
          const offset=seaSwell(dir.x*R,dir.y*R,dir.z*R,time)*T.MathUtils.smoothstep(depth.getX(index),.15,6);
          centroid.add(pt.addScaledVector(dir,offset));
        }
        centroid.divideScalar(3); samples.push(Math.abs(centroid.length()-getWaterSurfaceRadius(centroid)));
      }
    }
  }
}
assert(samples.length>1000);
for(let i=0;i<75;i++){
  const camera=latLonToDir(-35,-114+i*.28).multiplyScalar(R+3);
  const previous=uniforms.uPatchCenter.value.clone();
  const before=performance.now();detail.update(camera,true);
  const ms=performance.now()-before;
  if(detail.mesh.visible && !previous.equals(uniforms.uPatchCenter.value))rebuildMs.push(ms);
}
detail.update(tracks[0].clone().multiplyScalar(R+100),true);assert(!detail.mesh.visible);
detail.update(tracks[0].clone().multiplyScalar(R+2),false);assert(!detail.mesh.visible);
const stats=a=>{const sorted=a.slice().sort((x,y)=>x-y);
  return {samples:a.length,mean:a.reduce((sum,v)=>sum+v,0)/a.length,p95:sorted[Math.floor(sorted.length*.95)],max:sorted.at(-1)};};
const report={surfaceErrorM:stats(samples),seamErrorM:stats(edges),patchUpdateCpuMs:stats(rebuildMs),localTriangles:patch.index.count/3};
assert(report.surfaceErrorM.p95<.035 && report.surfaceErrorM.max<.08);
assert(report.seamErrorM.max<.001 && report.localTriangles===7200);
mkdirSync('output/qa-mar',{recursive:true});
writeFileSync('output/qa-mar/geometria.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
