import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { UnifiedVehicle } from '../gameplay/vehicles';

type Variant = UnifiedVehicle['variant'];
type Point = [number, number, number];
type Coat = 'paint' | 'glass' | 'rubber' | 'head' | 'tail' | 'metal';
const coats: Coat[] = ['paint', 'glass', 'rubber', 'head', 'tail', 'metal'];

function panel(a: Point, b: Point, c: Point, d: Point) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...d], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  return geo;
}

function cuboid(x: number, y: number, z: number, w: number, h: number, l: number) {
  return new THREE.BoxGeometry(w, h, l).translate(x, y, z);
}

function pipe(a: Point, b: Point, radius: number, sides = 5) {
  const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
  const direction = end.sub(start);
  const mesh = new THREE.CylinderGeometry(radius, radius, direction.length(), sides, 1, true);
  mesh.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(THREE.Object3D.DEFAULT_UP, direction.normalize()));
  return mesh.translate((a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2);
}

function join(parts: THREE.BufferGeometry[]) {
  const faces = parts.map(part => {
    part.deleteAttribute('uv');
    return part.index ? part.toNonIndexed() : part;
  });
  const merged = mergeGeometries(faces)!;
  new Set([...faces, ...parts]).forEach(g => g.dispose());
  return merged;
}

function makeShell(variant: Variant, width: number, length: number, underfloor: number, cabinHeight: number) {
  const trunk = variant === 'truck', commercial = variant === 'van', pickup = variant === 'pickup';
  const wagon = variant === 'suv';
  const w = width / 2, l = length / 2;
  const parts: Record<Coat, THREE.BufferGeometry[]> = { paint:[], glass:[], rubber:[], head:[], tail:[], metal:[] };
  const tyreZ = length*.32;
  const axleX = w+.006;
  const belt = (z: number) => 1.025 - .19*Math.pow(Math.max(0,(z/l-.54)/.46), 1.2)
    - (commercial ? .03 : .085)*Math.pow(Math.max(0, (-z/l-.67)/.33), 1.4);
  const widthAt = (z: number) => w*(1.025 - .05*Math.pow(Math.abs(z)/l,3) - .12*Math.pow(Math.abs(z)/l,13));
  const archRadius = .397;
  const arch = (z:number) => Math.sqrt(Math.max(0, archRadius*archRadius - (Math.abs(z)-tyreZ)**2));
  const marks = new Set([-l, -.965*l, -.90*l, -.5*l, 0, .45*l, .90*l, .965*l, l]);
  for (const axle of [-tyreZ, tyreZ])
    for(let i=0;i<=10;i++) marks.add(axle + Math.cos(i*Math.PI/10)*archRadius);
  const stations = [...marks].sort((a,b)=>a-b);
  function section(z:number): Point[] {
    const x=widthAt(z), y=belt(z), lower=underfloor+arch(z), sideLip=lower+.032;
    return [[-x*.89,lower,z],[x*.89,lower,z],[x*.977,sideLip,z],[x,Math.max(sideLip+.012,y-.12),z],
      [x*.98,y-.018,z],[x*.91,y+.025,z],[x*.52,y+.044,z],[-x*.52,y+.044,z],
      [-x*.91,y+.025,z],[-x*.98,y-.018,z],[-x,Math.max(sideLip+.012,y-.12),z],[-x*.977,sideLip,z]];
  }
  let before = section(stations[0]);
  for(const z of stations.slice(1)) {
    const after=section(z);
    for(let i=0;i<before.length;i++) {
      const end=(i+1)%before.length;
      parts[i===0?'rubber':'paint'].push(panel(before[i],before[end],after[end],after[i]));
    }
    before=after;
  }
  for(const side of [-1,1]) {
    const shell=section(side*l);
    const center:Point=[0,(underfloor+belt(side*l))/2,side*l];
    for(let i=0;i<shell.length;i++) {
      const a=shell[i], b=shell[(i+1)%shell.length];
      parts.paint.push(side===1?panel(center,a,b,center):panel(center,b,a,center));
    }
  }

  // The roof narrows towards the drip rails. Sloped portions of its skin are the windscreens.
  type Slice = [number, number];
  const slices: Slice[] = commercial ? [[-.975,.17],[-.926,.915],[-.85,.995],[.20,1],[.31,.95],[.60,.22],[.64,.04]]
    : trunk || pickup ? [[-.22,.12],[-.185,.88],[-.105,1],[.36,1],[.455,.88],[.73,.12]]
    : wagon ? [[-.82,.06],[-.70,.79],[-.59,.98],[.21,1],[.325,.91],[.665,.08]]
    : [[-.70,.04],[-.53,.49],[-.35,.91],[-.255,1],[.16,1],[.26,.93],[.64,.08]];
  const roofY=1.08+cabinHeight+.04;
  function heightAt(t:number) {
    for(let i=1;i<slices.length;i++) {
      const [z,h]=slices[i],[prev,low]=slices[i-1];
      if(t<=z) return THREE.MathUtils.lerp(low,h,THREE.MathUtils.clamp((t-prev)/(z-prev),0,1));
    }
    return slices.at(-1)![1];
  }
  function cabPoint(t:number, side:number, fraction:number, pad=0):Point{
    const z=t*l, waist=belt(z)+.018, h=(roofY-waist-.026)*heightAt(t);
    return [side*(w*.936 - h*fraction*(commercial?.13:.26) + pad),waist+h*fraction,z];
  }
  function roof(t:number, side:number, fraction:number):Point{
    const p=cabPoint(t,side,1);
    return [p[0]*fraction,p[1]+.025*(1-fraction*fraction),p[2]];
  }
  const limits=[...slices.map(x=>x[0])];
  const frontA=slices.at(-3)![0], frontB=slices.at(-1)![0];
  const frontStart=frontA+.10*(frontB-frontA), frontEnd=frontB-.10*(frontB-frontA);
  const backA=slices[0][0],backB=slices[2][0],rearStart=backA+(backB-backA)*.10,rearEnd=backB-(backB-backA)*.11;
  limits.push(frontStart,frontEnd,rearStart,rearEnd);
  limits.sort((a,b)=>a-b);
  for(let i=1;i<limits.length;i++){
    const z0=limits[i-1],z1=limits[i],t=(z0+z1)/2;
    for(const side of [-1,1]){
      const sideFace=[cabPoint(z0,side,0),cabPoint(z0,side,1),cabPoint(z1,side,1),cabPoint(z1,side,0)] as [Point,Point,Point,Point];
      if(side<0) sideFace.reverse();
      parts.paint.push(panel(...sideFace));
    }
    const glazed = (t>frontStart && t<frontEnd) || (!commercial && t>rearStart && t<rearEnd);
    for(const [left,right] of [[-1,-.87],[-.87,0],[0,.87],[.87,1]]){
      const get=(z:number,x:number)=>roof(z,x<0?-1:1,Math.abs(x));
      parts[glazed&&left>=-.87&&right<=.87?'glass':'paint'].push(panel(get(z0,left),get(z1,left),get(z1,right),get(z0,right)));
    }
  }
  const pane=(a:number,b:number, side:number, dark=false)=>{
    const ring=[cabPoint(a,side,.115,.010),cabPoint(a+.022,side,.88,.010),
      cabPoint(b-.018,side,.88,.010),cabPoint(b,side,.115,.010)] as [Point,Point,Point,Point];
    if(side<0) ring.reverse();
    parts[dark?'rubber':'glass'].push(panel(...ring));
  };
  for(const side of [-1,1]){
    if(commercial){pane(-.027,.555,side); }
    else if(pickup||trunk){pane(-.14,.66,side);}
    else {pane(wagon?-.68:-.55,-.08,side);pane(-.042,.56,side);}
    // A groove around the sliding door, waist rail and pull handles break up a large unpainted side panel.
    if(commercial) {
      const railX=side*w*.951;
      const border=[[-.82,.12],[-.79,.79],[-.72,.90],[-.16,.90],[-.10,.76],[-.10,.12]] as const;
      for(let i=1;i<border.length;i++){
        const a=cabPoint(border[i-1][0],side,border[i-1][1],.011),b=cabPoint(border[i][0],side,border[i][1],.011);
        parts.rubber.push(pipe(a,b,.008));
      }
      parts.rubber.push(cuboid(railX,.828,-l*.50,.085,.035,l*.69));
    }
    const handleZ=commercial?-.09:-.11;
    parts.rubber.push(cuboid(side*widthAt(handleZ*l)*.992,.963,handleZ*l,.045,.039,.154));
    if(!pickup&&!trunk)parts.rubber.push(cuboid(side*widthAt(-l*.46)*.99,.959,-l*.46,.041,.033,.131));
    // Moulded mirror mount and painted cap.
    const mirror=cabPoint(.375,side,.3,.02);
    parts.rubber.push(pipe(mirror,[side*(w+.046),mirror[1]+.005,mirror[2]-.04],.021));
    parts.paint.push(new THREE.SphereGeometry(1,8,4).scale(.094,.057,.117).translate(side*(w+.043),mirror[1]+.025,mirror[2]-.02));
    parts.rubber.push(cuboid(side*(w*.987),.44,0,.045,.061,Math.max(.6,2*tyreZ-.82)));
  }
  // The commercial rear is vertical, with stamped split doors; the pickup has a recessed bed.
  if(commercial) {
    const p=cabPoint(-.95,0,1);
    parts.rubber.push(pipe([0,.52,-l*.998],[0,p[1],-l*.953],.012));
    parts.metal.push(cuboid(.13,.92,-l*.994,.126,.027,.035));
  }
  if(pickup) {
    parts.rubber.push(cuboid(0,1.055,-.61*l,w*1.58,.035,l*.65));
    for(const side of [-1,1]) parts.paint.push(cuboid(side*w*.825,1.12,-.62*l,.115,.16,l*.7));
  }
  if(trunk) {
    const cargo=new THREE.BoxGeometry(width+.02,1.40,3.14);
    parts.metal.push(cargo.translate(0,1.60,-.99));
  }
  const nose=belt(l);
  parts.rubber.push(cuboid(0,.59,l+.011,w*.96,.16,.05));
  for(let row=0;row<3;row++)parts.metal.push(cuboid(0,.538+row*.046,l+.039,w*.82,.012,.009));
  for(const s of [-1,1]){
    parts.head.push(cuboid(s*w*.63,nose-.051,l+.015,w*.35,.096,.046));
    parts.tail.push(cuboid(s*w*.726,.83,-l-.015,w*.223,commercial?.235:.122,.046));
  }
  for(const s of [-1,1]) {
    parts.rubber.push(cuboid(0,.467,s*(l+.013),w*1.57,.096,.094));
    parts.metal.push(cuboid(0,.523,s*(l+.054),.35,.096,.01));
  }

  // Across the axle: inside wall, tread, outer shoulder, then the visible sidewall.
  const profile=[[-.143,.16],[-.09,.36],[.078,.36],[.134,.304],[.142,.16]];
  for(const side of [-1,1]) for(const z of [-tyreZ,tyreZ]){
    const tire=new THREE.LatheGeometry(profile.map(([x,r])=>new THREE.Vector2(r,x)),20);
    tire.rotateZ(-side*Math.PI/2).translate(side*(axleX-.07),.36,z);
    parts.rubber.push(tire);
    // One narrow continuous face per arc segment; the rest of the lip is inside the fender.
    const lipX=side*(widthAt(z)*.988+.016);
    const lip=(angle:number,r:number):Point=>[lipX,.36+r*Math.sin(angle),z+r*Math.cos(angle)];
    for(let i=0;i<10;i++) {
      const a=i*Math.PI/10,b=(i+1)*Math.PI/10;
      const face=[lip(a,archRadius-.022),lip(b,archRadius-.022),lip(b,archRadius+.022),lip(a,archRadius+.022)] as [Point,Point,Point,Point];
      if(side<0) face.reverse();
      parts.rubber.push(panel(...face));
    }
  }
  return Object.fromEntries(coats.map(coat=>[coat, join(parts[coat])])) as Record<Coat, THREE.BufferGeometry>;
}

function makeWheelTrim() {
  const parts: THREE.BufferGeometry[] = [];
  const ring=new THREE.TorusGeometry(.209,.015,3,20);
  parts.push(ring.rotateY(Math.PI/2));
  parts.push(new THREE.CylinderGeometry(.064,.064,.036,8).rotateZ(Math.PI/2));
  for(let i=0;i<6;i++){
    const a=i*Math.PI/3;
    const spoke=cuboid(0,.132,0,.023,.147,.035).rotateX(a);
    parts.push(spoke);
  }
  return join(parts);
}

export class TrafficBodywork {
  readonly geometry = new Set<THREE.BufferGeometry>();
  private readonly wheel = makeWheelTrim();
  private readonly forms = new Map<Variant, Record<Coat, THREE.BufferGeometry>>();
  readonly alloy = new THREE.MeshStandardMaterial({color:0xb6bfc2, roughness:.37, metalness:.68});
  private readonly basis = new THREE.Matrix4();

  constructor() { this.geometry.add(this.wheel); }

  build(variant: Variant, width: number, length: number, floor: number, cabHeight: number,
    materials: Omit<Record<Coat, THREE.Material>, 'metal'>) {
    let shell=this.forms.get(variant);
    if(!shell) {
      shell=makeShell(variant,width,length,floor,cabHeight);
      this.forms.set(variant,shell);
      for(const geometry of Object.values(shell)) this.geometry.add(geometry);
    }
    const material={...materials,metal:this.alloy};
    const root=new THREE.Group();
    root.name='carroceria-'+variant;
    for(const coat of coats) {
      const mesh=new THREE.Mesh(shell[coat],material[coat]);
      mesh.castShadow=mesh.receiveShadow=true;root.add(mesh);
    }
    const wheels=new THREE.InstancedMesh(this.wheel,this.alloy,4);
    root.add(wheels);
    const halfTrack=width/2+.078;
    let roll=0;
    const updateWheels=(distance:number)=>{
      roll=(roll-distance/.36)%(2*Math.PI);
      const cs=Math.cos(roll),sn=Math.sin(roll);
      let slot=0;
      for(const side of [-1,1])for(const z of [-length*.32,length*.32]){
        this.basis.set(1,0,0,side*halfTrack,0,cs,-sn,.36,0,sn,cs,z,0,0,0,1);
        wheels.setMatrixAt(slot++,this.basis);
      }
      wheels.instanceMatrix.needsUpdate=true;
    };
    updateWheels(0);
    return {root,updateWheels};
  }
}
