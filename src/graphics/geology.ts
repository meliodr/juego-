import * as T from 'three';
import type { CityId } from '../types';
import { getPlanetElevation, getRegionDef } from '../world/planet';

export const rockTypes = ['granito', 'basalto', 'arenisca', 'pizarra'] as const;
export type RockType = typeof rockTypes[number];
const rockColors: Record<RockType, number> = {granito:0x9b958b, basalto:0x51595d, arenisca:0xca9468, pizarra:0x77828e};
const textures = new Map<RockType,T.Texture>();
const shapes = new Map<string,T.BufferGeometry>();
const surfaces = new Map<RockType,T.MeshStandardMaterial>();

export function rockForCity(city: CityId): RockType {
  if (city==='vertice_norte' || city==='estacion_meridiana') return 'pizarra';
  if (city==='forja_sur' || city==='nova_austral') return 'basalto';
  if (city==='bazar_alba' || city==='costa_ambar' || city==='villa_olivar') return 'arenisca';
  return 'granito';
}

/** Large lithological provinces with scattered erratics at their boundaries. */
export function rockAt(up: T.Vector3, id: string, elevation = getPlanetElevation(up)): RockType {
  const region = ['archipielago_este','canon_oeste'] as const;
  for(const key of region) if (up.dot(getRegionDef(key).centerDir)>.965)
    return key==='archipielago_este' ? 'basalto' : 'arenisca';
  const ripple = Math.sin(up.x*9+up.z*5)*Math.cos(up.y*7-up.z*3);
  const fleck = ((Number(id.slice(id.lastIndexOf('_')+1)) || 0)*31 % 89)/89;
  if (Math.abs(up.y)>.76 || elevation>43) return fleck < .74 ? 'pizarra':'granito';
  if (ripple>.24) return fleck < .78 ? 'basalto':'granito';
  if (ripple<-.29) return fleck < .8 ? 'arenisca':'pizarra';
  return fleck < .8 ? 'granito':'arenisca';
}

export function geologyTexture(type: RockType) {
  if (typeof document==='undefined' || typeof document.createElementNS!=='function') return null;
  const cached = textures.get(type);
  if(cached) return cached;
  const tex=new T.TextureLoader().load('./assets/geologia/'+type+'.webp');
  tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4;
  textures.set(type,tex);
  return tex;
}

export function rockMaterial(type: RockType) {
  const cached=surfaces.get(type);
  if(cached) return cached;
  const map=geologyTexture(type);
  const mat=new T.MeshStandardMaterial({map,bumpMap:map,bumpScale:type==='basalto'?.032:.021,
    color:map?0xffffff:rockColors[type],roughness:type==='pizarra'?.73:.91});
  if(map) {
    mat.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 vOre;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvOre=position;');
      shader.fragmentShader='varying vec3 vOre;\n'+shader.fragmentShader.replace('#include <map_fragment>', `
        vec3 weights=pow(abs(normalize(vOre)),vec3(4.));
        weights/=max(dot(weights,vec3(1.)),.001);
        vec3 stone=vOre*1.08;
        vec3 grains=texture2D(map,stone.zy).rgb*weights.x + texture2D(map,stone.xz+.31).rgb*weights.y
                  + texture2D(map,stone.xy+.63).rgb*weights.z;
        diffuseColor.rgb*=grains;
        float mineralHeight=dot(grains,vec3(.25,.60,.15));
      `).replace('#include <normal_fragment_maps>',
        'normal=perturbNormalArb(-vViewPosition,normal,bumpScale*vec2(dFdx(mineralHeight),dFdy(mineralHeight)),faceDirection);');
    };
    mat.customProgramCacheKey=()=>'geology-triplanar-grain';
  }
  mat.name=type;surfaces.set(type,mat);return mat;
}

export function rockGeometry(type: RockType, detail:0|1|2=2) {
  const key=type+detail;
  const cached = shapes.get(key);
  if (cached) return cached;
  // Each form fits the historic physics envelope and reaches both ground and the carrying hand.
  const geometry = new T.IcosahedronGeometry(1,detail);
  const p=geometry.getAttribute('position');
  const original=geometry.getAttribute('normal').clone();
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const rough=Math.sin(4*x+2*z)*Math.cos(4*y-3*z);
    let rx=x,ry=y,rz=z;
    if(type==='granito') { const swell=.99+.065*rough;rx=x*swell;ry=y*(.96+.04*rough);rz=z*swell; }
    if(type==='basalto') {
      const a=Math.atan2(z,x),rim=.88+.085*Math.cos(5*a+.25),cap=.79+.10*x-.06*z;
      const broaden=(1+.28*Math.abs(y))*rim;rx=x*broaden;rz=z*broaden;ry=T.MathUtils.clamp(y,-.86,cap);
    }
    if(type==='arenisca') {
      const bed=.965+.065*Math.sin(y*18+x*1.6)+.035*rough;
      rx=x*bed;rz=z*bed;ry=T.MathUtils.clamp(y*.93+x*.10,-.88,.79);
    }
    if(type==='pizarra') {
      const ledge=.91+.08*Math.sin(15*y+2*x), slope=.70+.20*x-.07*z;
      rx=x*ledge*(1+.15*Math.abs(y));rz=z*ledge;ry=T.MathUtils.clamp(y,-.88,slope)+x*.10;
    }
    if(y<-.68) ry=-1+.30*Math.pow(Math.max(0,(y+1)/.32),1.5);
    p.setXYZ(i,rx,ry,rz);
  }
  geometry.computeVertexNormals();
  const n=geometry.getAttribute('normal'),face=new T.Vector3(),smooth=new T.Vector3();
  for(let i=0;i<p.count;i+=3) {
    face.fromBufferAttribute(n,i);
    for(let j=i;j<i+3;j++) {
      smooth.fromBufferAttribute(original,j).lerp(face,type==='granito'?.28:type==='arenisca'?.61:.82).normalize();
      n.setXYZ(j,smooth.x,smooth.y,smooth.z);
    }
  }
  geometry.name=type;geometry.computeBoundingSphere();shapes.set(key,geometry);return geometry;
}

export function handheldStone(type:RockType, width:number, height:number, depth:number, tint:number, id:string) {
  const source=rockMaterial(type), material=source.clone();
  material.onBeforeCompile=source.onBeforeCompile;
  material.customProgramCacheKey=source.customProgramCacheKey.bind(source);
  material.color.lerp(new T.Color(tint),.16);
  // Dynamic props own their geometry and material; their disposal must leave the field batches intact.
  const geometry=rockGeometry(type).clone();
  // Each carried piece exposes a different face, even when several lie together in the same lot.
  const ordinal=Number(id.slice(id.lastIndexOf('_')+1)) || 0;
  geometry.rotateY(ordinal*2.39996);
  const mesh=new T.Mesh(geometry,material);
  mesh.scale.set(width/2,height/2,depth/2);
  mesh.castShadow=mesh.receiveShadow=true;
  return mesh;
}
