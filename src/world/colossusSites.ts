import * as T from 'three';
import { makeExcavationStone } from '../graphics/excavationStone';
import type { CityId, SurfaceType } from '../types';
import { CollisionWorld } from './collision';
import { getRegionDef, placeOnSphere } from './planet';
import type { RegionManager } from './regionManager';

type XYZ = [number, number, number];
type Shape = 'box' | 'tube';
type Part = { transform: T.Matrix4; color: number };
const orange = 0xd86830, yellow = 0xe9ac46, white = 0xe4ddc6, iron = 0x3d4749;
const up = new T.Vector3(0, 1, 0);
const baseGeometry = { box: new T.BoxGeometry(), tube: new T.CylinderGeometry(.5, .5, 1, 12) };
const paint = new T.MeshStandardMaterial({ roughness: .76, metalness: .21 });

class Yard {
  readonly parts: Record<Shape, Part[]> = { box: [], tube: [] };
  readonly group = new T.Group();
  readonly forward: T.Vector2;
  readonly yaw: number;
  readonly frame;
  serial = 0;

  constructor(readonly city: CityId, readonly regions: RegionManager, readonly x: number, readonly z: number,
    dx: number, dz: number) {
    this.forward = new T.Vector2(dx, dz).normalize();
    this.yaw = Math.atan2(dx, dz);
    this.frame = getRegionDef(city).frame;
    this.group.name = 'Explanada de ' + getRegionDef(city).name;
    regions.getRegion(city).group.add(this.group);
  }

  point(side: number, along: number, lift = 0, orientation?: T.Quaternion, turn = 0) {
    const d = this.forward, position = new T.Vector3();
    placeOnSphere(this.frame, this.x + d.y*side + d.x*along, lift, this.z - d.x*side + d.y*along,
      position, orientation, this.yaw + turn);
    return position;
  }

  model(side: number, along: number, turn = 0) {
    const orientation = new T.Quaternion();
    return new Fixture(this, this.point(side, along, 0, orientation, turn), orientation);
  }

  finish() {
    for (const shape of ['box', 'tube'] as const) {
      const pieces = this.parts[shape];
      if (!pieces.length) continue;
      const mesh = new T.InstancedMesh(baseGeometry[shape], paint, pieces.length);
      pieces.forEach(({ transform, color }, i) => {
        mesh.setMatrixAt(i, transform);
        mesh.setColorAt(i, new T.Color(color));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }
}

class Fixture {
  constructor(readonly yard: Yard, readonly origin: T.Vector3, readonly orientation: T.Quaternion) {}

  piece(center: XYZ, size: XYZ, color: number, solid?: SurfaceType, rotation?: T.Quaternion, shape: Shape = 'box') {
    const position = new T.Vector3(...center).applyQuaternion(this.orientation).add(this.origin);
    const quat = this.orientation.clone();
    if (rotation) quat.multiply(rotation);
    this.yard.parts[shape].push({transform: new T.Matrix4().compose(position, quat, new T.Vector3(...size)), color});
    if (solid) {
      this.yard.regions.addStaticCollider(this.yard.city, CollisionWorld.makeOrientedBox({
        id: 'plazoleta_' + this.yard.city + '_' + this.yard.serial++, center: position, quat,
        hx: size[0]/2, hy: size[1]/2, hz: size[2]/2, surface: solid, isSolid: true, tag: 'prop',
        isClimbableRoof: true,
      }));
    }
  }

  bar(a: XYZ, b: XYZ, width: number, depth: number, color: number, solid?: SurfaceType) {
    const start = new T.Vector3(...a), end = new T.Vector3(...b);
    const direction = end.clone().sub(start);
    this.piece(start.lerp(end, .5).toArray(), [width,direction.length(),depth], color, solid,
      new T.Quaternion().setFromUnitVectors(up, direction.normalize()));
  }

  panel(title: string, subtitle: string, color: string, size: [number,number], center: XYZ) {
    const [w,h] = size, [x,y,z] = center;
    const face = z-.17;
    this.piece([x,y,face], [w,h,.14], iron, 'metal');
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 160;
    const c = canvas.getContext('2d')!;
    c.fillStyle = color; c.fillRect(0,0,512,160);
    c.fillStyle = '#eee8d1'; c.fillRect(0,0,12,160);
    c.fillStyle = '#f7f0d9'; c.font = 'bold 58px Arial'; c.fillText(title,32,77,455);
    c.font = 'bold 29px Arial'; c.fillText(subtitle,34,129,454);
    const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace;
    const sign = new T.Mesh(new T.PlaneGeometry(w-.06,h-.06), new T.MeshStandardMaterial({map:texture,roughness:.8}));
    sign.position.set(x,y,face-.078).applyQuaternion(this.orientation).add(this.origin);
    sign.quaternion.copy(this.orientation).multiply(new T.Quaternion().setFromAxisAngle(up,Math.PI));
    this.yard.group.add(sign);
  }
}

function surface(yard: Yard, paved: boolean) {
  const width = paved ? 54 : 68, length = paved ? 78 : 102;
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 768;
  const c = canvas.getContext('2d')!;
  let seed = paved ? 8015 : 1973;
  const rand = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  c.fillStyle = paved ? '#646d6b' : '#a69778'; c.fillRect(0,0,512,768);
  for (let i=0;i<8400;i++) {
    c.fillStyle = rand()>.48 ? 'rgba(248,237,204,.11)' : 'rgba(36,37,33,.13)';
    c.fillRect(rand()*512,rand()*768,1+rand()*4,1+rand()*2);
  }
  for (let i=0;i<28;i++) {
    const x=rand()*512, y=rand()*768, r=10+rand()*49;
    const stain=c.createRadialGradient(x,y,0,x,y,r);
    stain.addColorStop(0, paved ? 'rgba(36,37,31,.24)' : 'rgba(96,78,51,.22)');
    stain.addColorStop(1,'rgba(0,0,0,0)'); c.fillStyle=stain;
    c.fillRect(x-r,y-r,2*r,2*r);
  }
  for (const [start,drift] of [[60,34],[320,-96],[120,44]]) {
    for (const tire of [0,16]) {
      c.beginPath(); c.moveTo(start+tire,790);
      c.bezierCurveTo(start+tire+drift,490,start+tire+drift,310,start+tire+drift*.48,8);
      c.strokeStyle = paved ? 'rgba(37,38,35,.25)' : 'rgba(83,69,49,.34)';
      c.lineWidth = 2.8; c.stroke();
    }
  }
  if (paved) {
    c.strokeStyle = '#d4b963'; c.lineWidth = 2.6;
    for(const edge of [68,410]) {
      c.beginPath(); c.moveTo(edge,100); c.lineTo(edge,675);
      for(let mark=120;mark<660;mark+=94) { c.moveTo(edge,mark); c.lineTo(edge+(edge<256?-36:36),mark); }
      c.stroke();
    }
    c.fillStyle='#e0d8b8'; c.font='bold 26px Arial'; c.fillText('04',72,600); c.fillText('05',72,505);
  }
  c.globalCompositeOperation='destination-in';
  for (const gradient of [c.createLinearGradient(0,0,512,0),c.createLinearGradient(0,0,0,768)]) {
    gradient.addColorStop(0,'transparent'); gradient.addColorStop(.14,'#000');
    gradient.addColorStop(.86,'#000'); gradient.addColorStop(1,'transparent');
    c.fillStyle=gradient; c.fillRect(0,0,512,768);
  }
  const tex = new T.CanvasTexture(canvas); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy=4;
  groundPatch(yard, tex, 0, length/2-9, width, length, paved?'Pavimento del muelle de carga':'Tierra compactada del obrador');
}

function groundPatch(yard: Yard, tex: T.Texture, side: number, along: number, width: number, length: number, name: string) {
  const positions:number[]=[], normals:number[]=[], uv:number[]=[], triangles:number[]=[];
  const nx=16, nz=24;
  for (let j=0;j<=nz;j++) for (let i=0;i<=nx;i++) {
    const point=yard.point(side+(i/nx-.5)*width,along+(j/nz-.5)*length,.045);
    positions.push(...point.toArray()); normals.push(...point.normalize().toArray()); uv.push(i/nx,j/nz);
    const a=j*(nx+1)+i;
    if(i<nx && j<nz) triangles.push(a,a+nx+1,a+1,a+1,a+nx+1,a+nx+2);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2)); geo.setIndex(triangles);
  const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({map:tex,roughness:.96,transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2}));
  mesh.name=name; mesh.receiveShadow=true;
  yard.group.add(mesh);
}

function barricade(item: Fixture) {
  for(const x of [-1.35,1.35]) {
    item.piece([x,.09,0],[.44,.18,.73],iron,'metal');
    item.piece([x,.69,0],[.13,1.2,.13],iron,'metal');
  }
  item.piece([0,.93,0],[3.4,.51,.16],white,'wood');
  for(const x of [-1.28,-.64,0,.64,1.28]) {
    item.bar([x-.15,.72,-.089],[x+.15,1.14,-.089],.25,.022,orange);
    item.bar([x-.15,.72,.089],[x+.15,1.14,.089],.25,.022,orange);
  }
  for(const x of [-1.35,1.35]) item.piece([x,1.33,0],[.18,.21,.18],yellow);
}

function trackedExcavator(item: Fixture) {
  for(const x of [-1.04,1.04]) {
    item.piece([x,.52,0],[.63,1.04,4.6],iron,'metal');
    for(let z=-1.95;z<2.1;z+=.35) item.piece([x,.94,z],[.68,.11,.13],0x6f7470);
  }
  item.piece([0,1.28,0],[2.55,.7,3.54],yellow,'metal');
  item.piece([.64,2.10,-.63],[1.1,1.54,1.62],0x3b545a,'metal');
  item.piece([.64,2.96,-.63],[1.28,.15,1.78],yellow,'metal');
  for(const x of [.11,1.17]) for(const z of [-1.4,.14]) item.piece([x,2.15,z],[.1,1.43,.10],yellow);
  item.piece([-.54,1.96,-.56],[1.06,.72,1.85],yellow,'metal');
  for (let z=-1.25;z<.18;z+=.21) item.piece([-.54,2.329,z],[.74,.035,.084],iron);
  item.bar([-.56,1.55,.92],[-.56,4.79,3.31],.63,.65,yellow,'metal');
  item.bar([-.56,4.79,3.31],[-.56,1.1,5.22],.47,.54,yellow,'metal');
  item.bar([-.26,1.93,1.55],[-.26,4.07,3.05],.13,.14,iron);
  item.bar([-.26,4.54,3.39],[-.26,2.63,4.35],.11,.11,white);
  item.piece([-.56,.72,5.27],[1.2,.82,.87],iron,'metal');
  for(const x of [-.99,-.70,-.42,-.13]) item.bar([x,.35,5.46],[x,.16,5.85],.16,.14,iron,'metal');
}

function container(item: Fixture, level: number, color: number, long = false) {
  const l=long?11.9:6.1, w=2.55, h=2.6, y=level*h;
  item.piece([0,y+h/2,0],[w,h,l],color,'metal');
  const shade=new T.Color(color).multiplyScalar(.70).getHex();
  for (const side of [-1,1]) {
    const x=side*(w/2+.025);
    for(let z=-l/2+.2;z<l/2;z+=.42) item.piece([x,y+h/2,z],[.075,h-.22,.085],shade);
    for(const post of [-1,1]) item.piece([side*(w/2-.10),y+h/2,post*(l/2+.02)],[.17,h,.09],iron);
    for(const height of [.09,h-.09]) item.piece([x,y+height,0],[.11,.15,l+.06],shade);
    item.piece([side*.48,y+h/2,-l/2-.06],[.055,h-.25,.06],white);
  }
  item.piece([0,y+h/2,-l/2-.06],[.055,h-.09,.07],iron);
}

function gantry(item: Fixture) {
  for (const x of [-4.4,4.4]) {
    item.piece([x,.23,0],[1.1,.46,4.2],iron,'metal');
    item.bar([x,.45,-1.36],[x,7.65,-.38],.42,.48,yellow,'metal');
    item.bar([x,.45,1.36],[x,7.65,.38],.42,.48,yellow,'metal');
    item.bar([x,1.4,-1.12],[x,4.8,.65],.14,.14,iron,'metal');
    item.bar([x,1.4,1.12],[x,4.8,-.65],.14,.14,iron,'metal');
  }
  for (const z of [-.48,.48]) {
    item.piece([0,7.86,z],[9.67,.62,.26],yellow,'metal');
    item.piece([0,8.23,z],[9.8,.14,.32],iron);
  }
  item.piece([-2,7.38,0],[1.5,.52,1.44],0x576c77,'metal');
  item.piece([-2,6.46,0],[.086,1.4,.086],iron,'metal');
  item.piece([-2,5.76,0],[1.0,.29,.57],yellow,'metal');
}

function beacon(item: Fixture) {
  item.piece([0,.17,0],[.78,.34,.78],0x9b9888,'concrete');
  item.piece([0,2.81,0],[.19,5.30,.19],iron,'metal',undefined,'tube');
  item.piece([0,5.45,0],[1.38,.16,.22],iron,'metal');
  for(const x of [-.43,.43]) {
    item.piece([x,5.70,0],[.68,.45,.32],iron,'metal');
    item.piece([x,5.70,-.17],[.55,.34,.04],0xffedb1);
  }
}

function construction(y: Yard) {
  surface(y,false);
  trackedExcavator(y.model(16,43,1.04));
  const cabin=y.model(-22,48,.24);
  cabin.piece([0,1.37,0],[6.75,2.74,2.63],0xc1bdac,'metal');
  cabin.piece([0,2.83,0],[6.98,.22,2.86],0x697d7c,'metal');
  cabin.piece([0,.40,-1.328],[6.68,.28,.08],0xb65f36);
  for(const x of [-2.20,-.22]) {
    cabin.piece([x,1.74,-1.36],[1.42,1.01,.13],0x596260);
    cabin.piece([x,1.75,-1.43],[1.22,.83,.035],0x91aaac);
    cabin.piece([x,1.76,-1.47],[.075,.88,.04],iron);
  }
  cabin.piece([2.07,1.03,-1.35],[1.05,2.04,.15],0x617779);
  const sign=y.model(-12.8,30,-.19);
  for(const x of [-1.40,1.40]) sign.piece([x,1.39,0],[.16,2.82,.18],iron,'metal');
  sign.panel('OBRAS','CONSTRUCTORA CENTRAL','#a75433',[3.45,1.14],[0,2.36,0]);
  for(const [side,along,angle] of [[13,24,.28],[15.7,29,1.22],[-16.8,31,.80],[-17.7,38,1.56],[18.7,57,1.22]])
    barricade(y.model(side,along,angle));
  for(const [side,along] of [[-19,65],[23,68]]) beacon(y.model(side,along));
  const pipe=y.model(15.5,65,.70);
  const horizontal=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),Math.PI/2);
  for(const [x,h] of [[-.6,.52],[.60,.52],[0,1.45]]) {
    pipe.piece([x,h,0],[1.08,5.5,1.08],0x82908a,'metal',horizontal,'tube');
    pipe.piece([x,h,-2.76],[.82,.028,.82],iron,undefined,horizontal,'tube');
  }
}

function freight(y: Yard) {
  surface(y,true);
  const front=y.model(18.8,32,.21);
  container(front,0,0xa7593d,true); container(front,1,0x587e83,true);
  container(y.model(23,37,.21),0,0x748177,true);
  const end=y.model(-15.5,53,1.27);
  container(end,0,0x516e76); container(end,1,0xc28c55);
  container(y.model(19,65,1.40),0,0xa79c76,true);
  gantry(y.model(-18.7,38,.23));
  const sign=y.model(12.4,24,.16);
  for(const x of [-1.54,1.54]) sign.piece([x,1.6,0],[.16,3.25,.16],iron,'metal');
  sign.panel('MUELLE 04','CARGA  /  NOVA AUSTRAL','#335963',[3.75,1.26],[0,2.73,0]);
  for(const [side,along] of [[-14,26],[-15.3,29],[13,38],[15,47],[14.5,54]]) {
    const bollard=y.model(side,along);
    bollard.piece([0,.68,0],[.49,1.36,.49],yellow,'metal',undefined,'tube');
    bollard.piece([0,.9,0],[.51,.26,.51],iron,undefined,undefined,'tube');
  }
  beacon(y.model(15.5,54));
}

export function buildColossusSites(regions: RegionManager): void {
  const works=new Yard('central',regions,277,111,-68,-33);
  construction(works); works.finish();
  const docks=new Yard('nova_austral',regions,-179,10,5,-54);
  freight(docks); docks.finish();
}

export function buildRegionalColossusLandmarks(regions: RegionManager): void {
  const foundry = new Yard('forja_sur',regions,-184,161,36,-43);
  foundry.group.name = 'Tolvas del cargadero de Forja';
  oreLoadingPlant(foundry.model(-22,44,-.28));
  groundPatch(foundry, quarryFloor(false), -21,43,25,37,'Balasto y escoria del cargadero');
  foundry.finish();

  const moraine = new Yard('vertice_norte',regions,-71,-196,20,55);
  moraine.group.name = 'Frente de gneis de Vértice';
  glacierBed(moraine);
  groundPatch(moraine,quarryFloor(true),-11,65,43,38,'Derrubios de la morrena');
}

function oreLoadingPlant(f: Fixture) {
  const steel = 0x435458, oxidized = 0xa46241, rim = 0x998d77;
  // The broad silo and the smaller cyclone share an elevated, braced transfer conveyor.
  f.piece([0,.15,0],[13,.65,19],0x696760,'concrete');
  for (const [x,z,r,base,height,tint] of [[-2.8,3.1,2.5,.35,13,0xb4a28b],[3,-2.6,1.53,3.45,6.7,oxidized]]) {
    f.piece([x,base+height/2,z],[r*2,height,r*2],tint,'metal',undefined,'tube');
    for(let band=0;band<=4;band++)f.piece([x,base+height*band/4,z],[r*2+.14,.15,r*2+.14],rim,undefined,undefined,'tube');
    const top=base+height;
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6,b=(i+1)*Math.PI/6;
      const x1=x+Math.cos(a)*r,z1=z+Math.sin(a)*r,x2=x+Math.cos(b)*r,z2=z+Math.sin(b)*r;
      f.bar([x1,top,z1],[x1,top+.91,z1],.07,.07,yellow);
      f.bar([x1,top+.9,z1],[x2,top+.9,z2],.08,.08,yellow);
      if(base>1 && i%3===0) f.bar([x1,.32,z1],[x1,base,z1],.22,.22,steel,'metal');
    }
    f.piece([x,top+.31,z],[r*.81,.62,r*.81],steel,undefined,undefined,'tube');
    // One maintenance ladder on the sun-facing wall.
    for(const rail of [-.32,.32]) f.bar([x+rail,base,z-r-.14],[x+rail,top+.94,z-r-.14],.08,.08,steel);
    for(let h=base+.34;h<top+.8;h+=.47) f.piece([x,h,z-r-.14],[.72,.075,.075],steel);
  }
  const start:XYZ=[-2.8,12,3],end:XYZ=[2.85,5.1,-8.1];
  f.bar(start,end,1.76,.48,0x73695f,'metal');
  for(const side of [-1,1]) {
    const a=new T.Vector3(...start), b=new T.Vector3(...end), lateral=new T.Vector3(-.89,0,-.45).multiplyScalar(side*.85);
    a.add(lateral);b.add(lateral);
    for(let i=0;i<7;i++){
      const p=a.clone().lerp(b,i/7),q=a.clone().lerp(b,(i+1)/7),lift=new T.Vector3(0,1.25,0);
      f.bar(p.toArray(),q.clone().add(lift).toArray(),.15,.15,steel);
      f.bar(p.clone().add(lift).toArray(),q.clone().add(lift).toArray(),.13,.15,yellow);
    }
    f.bar([b.x,.30,b.z],b.toArray(),.25,.27,steel,'metal');
  }
}

function quarryFloor(cold: boolean) {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=384;
  const c=canvas.getContext('2d')!,pixels=c.createImageData(384,384);
  let state=cold?19237:53489;
  const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const tint=cold?[119,125,131]:[106,89,74];
  for(let y=0;y<384;y++)for(let x=0;x<384;x++){
    const j=(y*384+x)*4,grain=random()*31-15,vein=Math.sin(x*.12+y*.14+1.7*Math.sin(y*.11))*.5+.5;
    const shade=grain+vein*(cold?23:10)+8*Math.sin(x*.034+y*.047);
    for(let k=0;k<3;k++)pixels.data[j+k]=tint[k]+shade;
    const rim=Math.max(Math.abs(x/192-1),Math.abs(y/192-1))+.08*Math.sin(x*.032)*Math.cos(y*.07);
    pixels.data[j+3]=Math.round(255*(1-T.MathUtils.smoothstep(rim,.66,.98)));
  }
  c.putImageData(pixels,0,0);
  const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4;return tex;
}

function glacierBed(yard: Yard) {
  // A weathered dipping bed breaks across the grain into an asymmetric crest and a broad toe.
  const outline=[[-.48,-.19],[-.31,-.48],[.18,-.50],[.47,-.31],[.50,.14],[.31,.45],[-.12,.50],[-.45,.30]];
  const rings=[[-.53,1,1,0,0],[-.16,1,.94,.01,.02],[-.105,.90,.93,.01,.01],
    [.17,.70,.81,.10,.03],[.22,.73,.82,.09,.04],[.45,.42,.54,.18,.04]];
  const vertices:number[]=[], triangles:number[]=[];
  for(const [j,[y,sx,sz,ox,oz]] of rings.entries()) {
    for(const [i,[x,z]] of outline.entries()){
      const grain=Math.sin(i*2.7+j*.62);
      vertices.push(ox+x*sx,y+(j===0?0:.031*grain)+x*.095,oz+z*sz);
      if(j>0){
        const a=(j-1)*8+i,b=(j-1)*8+(i+1)%8;
        triangles.push(a,b+8,b,a,a+8,b+8);
      }
    }
  }
  vertices.push(.13,.515,.03);
  const last=8*(rings.length-1),crest=vertices.length/3-1;
  for(let i=0;i<8;i++)triangles.push(last+i,crest,last+(i+1)%8);
  const indexed=new T.BufferGeometry();
  indexed.setAttribute('position',new T.Float32BufferAttribute(vertices,3));indexed.setIndex(triangles);
  const forms=indexed.toNonIndexed();indexed.dispose();forms.computeVertexNormals();
  const stone = new T.MeshStandardMaterial({roughness:.91});
  const mineral=makeExcavationStone();
  stone.onBeforeCompile=shader=>{
    shader.uniforms.uGneiss={value:mineral};
    shader.vertexShader='varying vec3 vBed;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',
      'vBed=(instanceMatrix*vec4(transformed,1.)).xyz;\n#include <project_vertex>');
    shader.fragmentShader='uniform sampler2D uGneiss; varying vec3 vBed;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      vec2 st=vec2(dot(vBed,vec3(.32,.19,-.23)),dot(vBed,vec3(-.17,.37,.14)));
      vec3 grain=texture2D(uGneiss,st*.42).rgb;
      float fold=st.y*16.+1.2*sin(st.x*4.)+3.6*grain.b;
      float quartz=smoothstep(.80,.985,sin(fold))*(.15+.85*grain.r);
      diffuseColor.rgb *= .67+.54*grain.r+.13*sin(fold*.24)-.25*grain.g;
      diffuseColor.rgb += quartz * vec3(.10,.12,.12);`);
  };
  stone.customProgramCacheKey=()=>'vertice-gneiss';
  // Three stepped, overlapping beds and their fallen blocks leave the centre of the pass open.
  const blocks = [
    [-22,48,6.4,3.2,11,-.49,.08],[-23,53,5.9,6.3,12,-.38,.14],[-25.5,57.5,4.7,10.6,10,-.30,.19],
    [-29,63,5.4,7.7,9,-.55,.24],[-25.2,69,4.1,4.3,8,-.63,.11],
    [-14,42,3.1,1.24,5.7,-.36,-.13],[-16.4,44,3.4,1.74,4.1,-.63,.24],[-17.8,46,2.9,2.43,6,-.24,.16],
    [-16,56,2.1,1.09,3,.54,-.15],[-19,60,3.8,2.5,4.7,-1,.19],[-15.5,67,2.2,1.6,4,.3,-.24],
    [19,70,6.7,2.9,8,.63,.14],[20,76,4.8,4.3,8.1,.41,.12],[16.7,68.7,2.3,1.3,4,.88,-.13],
    [-13,45,1.54,.88,2.7,.83,-.25],[-15,50.5,2.37,1.41,2.1,-1.24,.29],[-17.9,52.2,1.45,1.15,2.45,.29,-.23],
    [-15.1,59.4,1.76,.86,2.94,.61,.34],[-19.4,65.7,2.51,1.55,2.1,-.64,-.16],[-22,71,1.64,1.14,2.4,-.92,.17],
  ];
  const mesh=new T.InstancedMesh(forms,stone,blocks.length);
  blocks.forEach(([side,along,w,h,d,turn,lean],i)=>{
    const rotation=new T.Quaternion(),center=yard.point(side,along,h/2-.45,rotation,turn);
    rotation.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),lean));
    mesh.setMatrixAt(i,new T.Matrix4().compose(center,rotation,new T.Vector3(w,h,d)));
    mesh.setColorAt(i,new T.Color([0x818a91,0x62717a,0x88959c,0x66717a][i%4]));
    // Three successively narrower supports follow the angled face rather than enclosing the empty space above its toe.
    for(const [tier,[x,y,z,sx,sy,sz]] of [[0,-.30,0,.85,.46,.82],[.07,.035,.025,.67,.34,.70],[.14,.32,.04,.43,.28,.53]].entries()){
      const support=new T.Vector3(x*w,y*h,z*d).applyQuaternion(rotation).add(center);
      yard.regions.addStaticCollider(yard.city,CollisionWorld.makeOrientedBox({
        id:'plazoleta_'+yard.city+'_gneis_'+i+'_'+tier,center:support,quat:rotation,hx:w*sx/2,hy:h*sy/2,hz:d*sz/2,
        surface:'concrete',isSolid:true,isClimbableRoof:true,tag:'prop',
      }));
    }
  });
  mesh.name='Estratos y talud de gneis';mesh.castShadow=mesh.receiveShadow=true;mesh.computeBoundingSphere();yard.group.add(mesh);
}
