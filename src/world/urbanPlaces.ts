import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionWorld } from './collision';
import { placeOnSphere } from './planet';
import type { RegionManager } from './regionManager';
import { clearTerrainUnderPaving, makeHighwayCollider } from './roads';
import type { HighwayProfile } from './roads';
import type { DestructibleSystem } from './destructibles';
import { addOliveTree } from '../graphics/avenueTrees';

type PlaceCity = 'costa_ambar' | 'villa_olivar' | 'altos_de_lumbre' | 'nova_austral';
const notices = [
  ['CAFÉ DEL FARO', '#28504e'], ['PAN DE MAR', '#874b39'], ['LA LONJA', '#344e66'],
  ['MERCADO DEL OLIVAR', '#426043'], ['FRUTAS  ·  HUERTA', '#934e32'], ['ACEITUNAS', '#686c3c'],
  ['LUMBRE   /   LÍNEA 02', '#304858'], ['ESTACIÓN ALTA', '#604f46'], ['MUELLE 04', '#385561'],
  ['TALLER DE MOTORES', '#855235'], ['CARGA   /   B', '#34454d'], ['PARADA   ·   07', '#355467'], ['', '#476469'],
] as const;

export function makeUrbanSignMaterial() {
  const canvas = document.createElement('canvas');
  canvas.width = 768; canvas.height = notices.length * 96;
  const c = canvas.getContext('2d')!;
  notices.forEach(([word, hue], i) => {
    const y = i * 96;
    c.fillStyle = hue; c.fillRect(0, y, 768, 96);
    if (!word) {
      const reflection=c.createLinearGradient(0,y,0,y+96);
      reflection.addColorStop(0,'#9eb4af'); reflection.addColorStop(.38,'#6c8b8e');
      reflection.addColorStop(.56,'#555f56'); reflection.addColorStop(1,'#3c4f50');
      c.fillStyle=reflection; c.fillRect(0,y,768,96);
      for(let j=0;j<9;j++) {
        c.fillStyle=j%2?'#aa9674':'#b9ae8a'; c.fillRect(35+j*82,y+65-(j%3)*4,33,10+(j%3)*4);
      }
      c.fillStyle='#504d42';c.fillRect(0,y+77,768,3);
      return;
    }
    c.fillStyle = '#e1b879'; c.fillRect(7, y + 6, 754, 2); c.fillRect(7, y + 86, 754, 2);
    c.fillStyle = '#fff6df'; c.font = '600 44px system-ui'; c.textAlign = 'center';
    c.fillText(word, 384, y + 63, 720);
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: .77 });
}

export function signUV(geom: THREE.BufferGeometry, row: number) {
  const uv = geom.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = .005 + uv.getX(i) * .99;
    uv.setXY(i, u, (notices.length - 1 - row + .035 + uv.getY(i) * .93) / notices.length);
  }
}

export function makeCourtyardMaterial() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#99938a'; c.fillRect(0, 0, 256, 256);
  let seed = 814;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let row = 0; row < 8; row++) for (let col = -1; col < 4; col++) {
    const x = col * 64 + row % 2 * 32, y = row * 32, light = Math.floor(72 + rand() * 9);
    c.fillStyle = 'hsl(38 12% ' + light + '%)'; c.fillRect(x + .8, y + .8, 62.4, 30.4);
    c.fillStyle = 'rgba(255,250,235,.26)'; c.fillRect(x + 1, y + 1, 61, 1.2);
  }
  for (let i = 0; i < 4000; i++) {
    c.fillStyle = i % 2 ? 'rgba(57,50,41,.07)' : 'rgba(255,249,234,.11)';
    c.fillRect(rand() * 256, rand() * 256, rand() * 2.5, 1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: .94 });
}

function tinted(geometry: THREE.BufferGeometry, color: number) {
  const rgb = new THREE.Color(color), colors = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** The block interiors meet the curbs. Shops open onto paving and small greens are kept within planters. */
export function buildUrbanPlaces(id: PlaceCity, regions: RegionManager, signs: THREE.Material, paving: THREE.Material,
  destructibles:DestructibleSystem) {
  const reg = regions.getRegion(id), frame = reg.def.frame;
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .80 });
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const surface: number[] = [], uv: number[] = [], color: number[] = [];
  const bounds = [-120,-60,0,60,120];
  const curb = (x: number) => x === 0 ? 10.4 : 7.4;
  const tones = {costa_ambar:0xf1d8b1, villa_olivar:0xe0cfaa, altos_de_lumbre:0xc4cbcb, nova_austral:0xa2abad};
  let seq = 0;
  const ground = (x: number, z: number) => {
    const p = new THREE.Vector3();
    placeOnSphere(frame, x, .14, z, p);
    return p;
  };
  function pave(x0: number, x1: number, z0: number, z1: number) {
    const nx=Math.ceil((x1-x0)/12), nz=Math.ceil((z1-z0)/12), tone=new THREE.Color(tones[id]);
    const vertices=Array.from({length:nx+1},(_,x)=>Array.from({length:nz+1},(_,z)=>
      ground(x0+x*(x1-x0)/nx,z0+z*(z1-z0)/nz)));
    // The outer hillside plazas span ridges between grid vertices. Enforce clearance
    // on their triangle interiors, retaining the IDs and the shared edges of neighboring cells.
    if(id==='altos_de_lumbre')for(let x=0;x<nx;x++)for(let z=0;z<nz;z++)
      clearTerrainUnderPaving(vertices[x][z],vertices[x+1][z],vertices[x][z+1],vertices[x+1][z+1]);
    for(let x=0;x<nx;x++) {
      const profile:HighwayProfile={id:id+'_plaza_'+seq++,from:id,to:id,stations:[]};
      for(let z=0;z<=nz;z++) {
        const left=vertices[x][z],right=vertices[x+1][z];
        profile.stations.push({left,right,center:left.clone().lerp(right,.5),distanceM:z*(z1-z0)/nz,bridge:false});
      }
      for(let z=0;z<nz;z++) {
        const box=makeHighwayCollider(profile,z); box.surface='concrete'; regions.addStaticCollider(id,box);
        for(const [xi,zi] of [[x,z],[x,z+1],[x+1,z],[x+1,z],[x,z+1],[x+1,z+1]]) {
          surface.push(...vertices[xi][zi].toArray()); uv.push((x0+xi*(x1-x0)/nx)/4,(z0+zi*(z1-z0)/nz)/4);
          color.push(tone.r,tone.g,tone.b);
        }
      }
    }
  }
  for(let x=0;x<4;x++) for(let z=0;z<4;z++) pave(bounds[x]+curb(bounds[x]),bounds[x+1]-curb(bounds[x+1]),
    bounds[z]+curb(bounds[z]),bounds[z+1]-curb(bounds[z+1]));
  for(const side of [-1,1]) for(const edge of [-1,1]){
    const x0=side<0?-172:127.4,x1=side<0?-127.4:172;
    pave(x0,x1,edge<0?-115.5:64.5,edge<0?-64.5:115.5);
  }
  const floor = new THREE.BufferGeometry();
  floor.setAttribute('position',new THREE.Float32BufferAttribute(surface,3));
  floor.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  floor.setAttribute('color',new THREE.Float32BufferAttribute(color,3));
  floor.computeVertexNormals();
  const deck=new THREE.Mesh(floor,paving); deck.receiveShadow=true; reg.group.add(deck);
  const emit=(g:THREE.BufferGeometry,m:THREE.Material)=>{
    const geom=g.index ? g.toNonIndexed() : g;
    if (g!==geom) g.dispose();
    let a=batches.get(m); if (!a) {a=[];batches.set(m,a);} a.push(geom);
  };
  const furnitureForms=new Map<string,THREE.BufferGeometry>();
  const bark=new THREE.MeshStandardMaterial({color:0x746755,roughness:.97});
  let movableDraws=0;
  function site(x:number,z:number) {
    const q=new THREE.Quaternion(),p=new THREE.Vector3();
    placeOnSphere(frame,x,.14,z,p,q);
    const toWorld=(dx:number,y:number,dz:number)=>new THREE.Vector3(dx,y,dz).applyQuaternion(q).add(p);
    function box(dx:number,base:number,dz:number,w:number,h:number,d:number,tint:number,collides=true,notice?:number) {
      const mid=toWorld(dx,base+h/2,dz);
      const geo=tinted(new THREE.BoxGeometry(w,h,d),tint);
      if(notice!==undefined) signUV(geo,notice);
      geo.applyQuaternion(q).translate(mid.x,mid.y,mid.z);
      emit(geo,notice===undefined?solid:signs);
      if(collides) regions.addStaticCollider(id,CollisionWorld.makeOrientedBox({
        id:id+'_mobiliario_'+seq++,center:mid,quat:q,hx:w/2,hy:h/2,hz:d/2,
        isSolid:true,isClimbableRoof:true,surface:'wood',tag:'building',
      }));
    }
    function leaf(dx:number,y:number,dz:number,w:number,h:number,d:number,tint:number) {
      const mid=toWorld(dx,y,dz);
      const geo=new THREE.DodecahedronGeometry(1,0);
      geo.rotateY((dx+dz)*.7).scale(w,h,d).applyQuaternion(q).translate(mid.x,mid.y,mid.z);
      emit(tinted(geo,tint),solid);
    }
    function furniture(shape:'bench'|'table',style:string,dx:number,base:number,dz:number,
      half:THREE.Vector3,parts:number[][]) {
      let geometry=furnitureForms.get(style);
      if(!geometry){
        const pieces=parts.map(([px,py,pz,w,h,d,tint])=>tinted(new THREE.BoxGeometry(w,h,d),tint).translate(px,py,pz));
        geometry=mergeGeometries(pieces)!;
        for(const piece of pieces)piece.dispose();
        furnitureForms.set(style,geometry);
      }
      const group=new THREE.Group(),mesh=new THREE.Mesh(geometry,solid);
      mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
      group.position.copy(toWorld(dx,base,dz));group.quaternion.copy(q);
      destructibles.registerStreetModel(id,id,[id,style,x,z,dz].join('_'),shape,group,half);
      seq+=parts.length; // Reserve the former static collider IDs for old saves and scorch marks.
      movableDraws++;
    }
    return {box,leaf,furniture};
  }
  function olive(x:number,z:number) {
    const {box}=site(x,z);
    box(0,0,0,3.2,.27,3.2,0x9d9881);
    box(0,.27,0,2.75,.07,2.75,0x686547);
    const tree=new THREE.Group();
    placeOnSphere(frame,x,.48,z,tree.position,tree.quaternion);
    addOliveTree(tree,bark,Math.abs(x+z)%3);
    destructibles.registerStreetModel(id,id,[id,'olivo',x,z].join('_'),'tree',tree,new THREE.Vector3(.28,1.48,.28),'Olivo');
    seq++;
    movableDraws+=2;
  }
  function market(x:number,z:number,variant:number) {
    const {box,leaf}=site(x,z), band=[0x8b5144,0x718558,0xc18d4c][variant%3];
    for (const dx of [-1.82,1.82]) for(const dz of [-1.03,1.03]) box(dx,0,dz,.12,2.55,.12,0x6c5742);
    box(0,2.50,0,4.35,.15,2.65,band);
    for(let i=0;i<7;i++) {
      const dx=-1.86+i*.62,shade=i%2?band:0xf0dfb9;
      box(dx,2.65,0,.61,.025,2.65,shade,false);
      box(dx,2.22,1.29,.61,.30,.09,shade,false);
    }
    box(0,.16,.27,3.7,.73,1.18,0x987353);
    box(0,.89,.27,3.9,.09,1.35,0xcaa572);
    for(let i=0;i<4;i++) {
      const dx=-1.40+i*.92;box(dx,.98,.24,.82,.12,.8,0x7d6346,false);
      for(let j=0;j<3;j++) leaf(dx+(j-1)*.2,1.16,.25+(j%2)*.14,.18,.14,.19,[0xba6b43,0xc9a74e,0x869050][(i+variant)%3]);
    }
    box(0,1.81,-1.02,3.7,.47,.10,0xffffff,false,variant?5:4);
  }
  function stop(x:number,z:number,number:number) {
    const {box,furniture}=site(x,z);
    for(const dx of [-2.6,2.6]) box(dx,0,-.8,.19,3,.19,0x4d666b);
    box(0,2.86,0,6.3,.18,2.8,0x8b9d95);
    box(0,2.36,-.75,5.6,.52,.10,0xffffff,false,number);
    furniture('bench','banco_parada',0,0,-.32,new THREE.Vector3(2.05,.30,.28),[
      [0,.515,0,4.1,.17,.56,0xa88765],[-1.45,.215,0,.2,.43,.36,0x566468],[1.45,.215,0,.2,.43,.36,0x566468]]);
    box(-3.47,0,.6,.13,2.6,.13,0x43545d);
    box(-3.47,1.68,.6,.87,.86,.13,0xf4c997);
  }
  if(id==='villa_olivar'){
    for(const [x,z] of [[-27,-36],[27,-39],[-28,32],[26,40]]) olive(x,z);
    market(27,21,0); market(27,29,1); market(-27,-19,2);
    const {box}=site(-27,22);box(0,0,0,.25,2.7,.25,0x6a5947);box(0,1.9,0,4,.6,.16,0xffffff,false,3);
  } else if(id==='altos_de_lumbre'){
    stop(25,25,6);stop(-26,-29,7);
    for(const [x,z] of [[28,38],[-26,-43]]) olive(x,z);
  } else if(id==='costa_ambar'){
    for(const [x,z] of [[26,30],[-26,-34],[28,-39],[-26,36]]) {
      const {box,furniture}=site(x,z);
      box(0,.11,0,5.4,.16,4.3,0xc29c76);
      box(-1.76,.27,0,.15,2.65,.15,0x72624e);
      box(0,2.88,0,3.8,.15,2.95,0xb36d4b);
      for(let i=0;i<6;i++) box(-1.60+i*.64,3.03,0,.64,.024,2.95,i%2?0xece0ad:0xa86648,false);
      furniture('table','mesa_cafe',0,.27,0,new THREE.Vector3(.825,.395,.405),[
        [0,.73,0,1.65,.12,.81,0xd2ba8d],[-.57,.335,0,.14,.67,.44,0x76644c],[.57,.335,0,.14,.67,.44,0x76644c]]);
      for(const dz of [-1.02,1.02]) {
        furniture('bench','banco_cafe',0,.27,dz,new THREE.Vector3(.8,.26,.20),[
          [0,.46,0,1.6,.12,.4,0xab805e],[0,.20,0,.32,.40,.36,0x6b6258]]);
      }
    }
  } else {
    for(const [x,z] of [[26,24],[-26,-33]]) {
      const {box}=site(x,z);
      box(0,0,0,8.4,.76,5.6,0x797d78);
      for(const side of [-1,1]) box(side*3.5,.76,-2,.28,4.6,.35,0xd6a650);
      box(0,5.15,-2,7.5,.45,.42,0xb99753);box(1.7,4.72,-2,.82,.43,.65,0x55686d);
      box(1.7,3.75,-2,.09,.97,.09,0x41515a,false);
      box(-1.55,.76,.3,3.8,1.8,2.18,0xa1765c);
      for(let i=0;i<9;i++)box(-3.18+i*.40,.79,1.40,.06,1.71,.08,0xbb9172,false);
      for(let i=0;i<7;i++)box(-3.6+i*1.2,.30,2.81,.55,.30,.04,i%2?0xcfa44d:0x3e4647,false);
      box(0,4.51,-2,4.3,.55,.13,0xffffff,false,8);
    }
  }
  for (const [material,pieces] of batches) {
    const mesh=new THREE.Mesh(mergeGeometries(pieces)!,material);
    for(const g of pieces)g.dispose();
    mesh.castShadow=mesh.receiveShadow=true;
    reg.group.add(mesh);
  }
  return 1+batches.size+movableDraws;
}
