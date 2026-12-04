import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CollisionWorld } from '../world/collision';
import type { CarryContacts } from '../types';
import { ceratopsianFrill, dorsalSail, flankScutes, sweptForm, type KaijuSpecies } from '../graphics/colossusForms';
import { dressKaiju } from '../graphics/kaijuSkin';
import { animateKaiju, createKaijuMotion, type KaijuMotion } from './kaijuMotion';
import { buildKaijuBack, buildKaijuHead, type Form } from '../graphics/kaijuAnatomy';
import { industrialMark } from '../graphics/industrialMark';

export type ColossusKind = 'kaiju' | 'siege_mech';
export type ArmSide = 'leftArm' | 'rightArm';
export type ColossusPart = ArmSide | 'body';
export const isColossusKind = (kind: string): kind is ColossusKind => kind === 'kaiju' || kind === 'siege_mech';

type Arm = { joint: THREE.Group; mount: THREE.Group; rest: THREE.Vector3; target: THREE.Object3D; hp: number; maxHp: number; attached: boolean };
type Fragment = { pivot: THREE.Group; velocity: THREE.Vector3; spin: THREE.Vector3; vertices: number[]; age: number; resting: boolean };

export interface ColossusRig {
  kind: ColossusKind;
  skeleton: THREE.Group;
  core: THREE.Object3D;
  idleEmissive: number;
  legs: THREE.Group[];
  head?: ReturnType<typeof buildKaijuHead>;
  motion?: KaijuMotion;
  releaseSkin?: () => void;
  elbows: THREE.Group[];
  soleGrip: CarryContacts;
  tail: THREE.Group[];
  arms: Record<ArmSide, Arm>;
  fragments: Fragment[];
  materials: THREE.Material[];
  geometries: THREE.BufferGeometry[];
  textures: THREE.Texture[];
  phase: number;
  deathTime: number;
  lastAttack: 'pulse' | 'stomp';
  attackCount: number;
  rockHits: number;
  lastImpactId: string | null;
}

// Cross sections follow the shoulders, hips and neck so the hide reads as one continuous surface.
const torsoRings = [
    [5.4,-.50,2.25,1.95], [7.0,-.76,3.55,3.10], [9.4,-.72,4.12,3.47],
    [11.2,-.48,3.62,3.00], [13.25,.10,4.42,3.15], [14.90,.25,4.27,2.75],
    [16.08,.60,3.05,2.53], [17.20,1.32,2.13,1.95], [17.85,1.68,1.78,1.49],
    [18.19,1.90,1.15,1.06], [18.36,2.03,.62,.58],
];
function reptileTorso() {
  const rings = torsoRings;
  const pos: number[] = [], uv: number[] = [], index: number[] = [], count = 24;
  for (const [j, [y, center, rx, rz]] of rings.entries()) for (let i = 0; i <= count; i++) {
    const angle = i / count * 2 * Math.PI;
    pos.push(Math.sin(angle)*rx, y + .11*Math.cos(2*angle), center + rz*Math.cos(angle));
    uv.push(i/count, j/(rings.length-1));
    if (j > 0 && i < count) {
      const a = (j-1)*(count+1)+i, b=a+count+1;
      index.push(a,a+1,b, a+1,b+1,b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setIndex(index);geometry.computeVertexNormals();
  return geometry;
}

// A clipped and bevelled steel plate. Front and flank faces catch light at different camera angles.
function armorBlank() {
  const shape = new THREE.Shape();
  const points = [[-.38,-.46],[.29,-.46],[.45,-.27],[.47,.20],[.29,.44],[-.27,.44],[-.47,.22],[-.47,-.23]];
  points.forEach(([x,y],i) => i ? shape.lineTo(x,y) : shape.moveTo(x,y));
  shape.closePath();
  const raw = new THREE.ExtrudeGeometry(shape,{depth:.66,bevelEnabled:true,bevelSize:.09,bevelThickness:.14,bevelSegments:1,steps:1});
  raw.center();
  const indexed = mergeVertices(raw); raw.dispose();
  return indexed;
}

function surfaceGrain(beast: boolean) {
  const size = 256, data = new Uint8Array(size*size*4);
  const hash = (x: number,y: number) => THREE.MathUtils.euclideanModulo(Math.sin(x*127.1+y*311.7)*43758.545,1);
  const cellCount = 15;
  const cells = Array.from({length:cellCount*cellCount},(_,i)=>[
    .16+.68*hash(i+1,11),.16+.68*hash(i+1,38),hash(i+1,85),
  ]);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const k=4*(y*size+x);
    const noise = hash(x,y), u=x/size, v=y/size;
    const tide = Math.sin(u*6.283+2*Math.sin(v*12.566))*.5+Math.sin(v*18.85-u*12.566)*.5;
    let shade: number;
    if (beast) {
      const px=u*cellCount+.35*Math.sin(v*12.566), py=v*cellCount+.19*Math.sin(u*6.283);
      let nearest=5,second=6,tone=0;
      for(let cy=Math.floor(py)-1;cy<=Math.floor(py)+1;cy++) for(let cx=Math.floor(px)-1;cx<=Math.floor(px)+1;cx++){
        const c=cells[((cy+cellCount)%cellCount)*cellCount+(cx+cellCount)%cellCount];
        const d=(px-cx-c[0])**2+(py-cy-c[1])**2;
        if(d<nearest){second=nearest;nearest=d;tone=c[2];} else if(d<second) second=d;
      }
      const edge=THREE.MathUtils.smoothstep(Math.sqrt(second)-Math.sqrt(nearest),.008,.20);
      shade=143+edge*42+tone*27+tide*19+noise*12;
    } else {
      const scratch=((x+Math.floor(y*.13))%61<1 && y%83<29) ? 29 : 0;
      shade=201+tide*12+noise*18+Math.sin(v*6.283*39)*3-scratch;
    }
    data[k]=data[k+1]=data[k+2]=shade;data[k+3]=255;
  }
  const texture = new THREE.DataTexture(data,size,size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(beast?3:2,beast?2:1);
  texture.generateMipmaps=true;texture.minFilter=THREE.LinearMipMapLinearFilter;texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export function createColossus(kind: ColossusKind, root: THREE.Group, glow: THREE.MeshStandardMaterial, species: KaijuSpecies = 'saurio'): ColossusRig {
  const beast = kind === 'kaiju';
  const skeleton = new THREE.Group();
  if (beast) skeleton.scale.setScalar(1.67);
  root.add(skeleton);
  const materials: THREE.Material[] = [];
  const mat = (color: number, metalness: number, roughness: number, emissive = 0) => {
    const m = new THREE.MeshStandardMaterial({color, metalness, roughness, emissive, emissiveIntensity: 1.0});
    materials.push(m);
    return m;
  };
  const skin = mat(beast ? 0x637b66 : 0x7b929b, beast ? .05 : .22, beast ? .76 : .40);
  const dark = mat(beast ? 0x344c43 : 0x39454d, beast ? .04 : .30, .56);
  const plate = mat(beast ? 0x839f89 : 0xe1aa60, beast ? .11 : .30, .44);
  const edge = mat(beast ? 0xc2c09d : 0xc9d1cd, beast ? .05 : .70, beast ? .58 : .29);
  const light = mat(beast ? 0x71dec1 : 0xffb25a, .12, .25, beast ? 0x24a98d : 0xf47523);
  const under = mat(beast ? 0x9a9673 : 0x8e5341, .10, .71);
  const grain = surfaceGrain(beast);
  for (const m of [skin,dark,plate,under]) {
    m.map=grain; m.bumpMap=grain; m.bumpScale=beast?.19:.038;
    m.flatShading = false;
  }
  const textures: THREE.Texture[] = [grain];
  const releaseSkin = beast ? dressKaiju(species,skin,plate,dark,under,edge,textures) : undefined;
  const box = new THREE.BoxGeometry(1, 1, 1);
  const oval = new THREE.SphereGeometry(.5, 12, 9);
  const cone = new THREE.ConeGeometry(.5, 1, 7);
  const tube = new THREE.CylinderGeometry(.5, .5, 1, 10);
  const special = beast ? reptileTorso() : armorBlank();
  const joint = (parent: THREE.Group, x: number, y: number, z: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const piece = (parent: THREE.Group, shape: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number,
    w: number, h: number, d: number, pitch = 0, roll = 0) => {
    const obj = new THREE.Mesh(shape, material);
    obj.position.set(x, y, z); obj.scale.set(w, h, d); obj.rotation.set(pitch, 0, roll);
    obj.castShadow = obj.receiveShadow = true;
    parent.add(obj);
    return obj;
  };
  const legs: THREE.Group[] = [], tail: THREE.Group[] = [], elbows: THREE.Group[] = [];
  const knees: THREE.Group[] = [], feet: THREE.Group[] = [], soles: THREE.Group[] = [];
  const geometries: THREE.BufferGeometry[] = [box, oval, cone, tube, special];
  const form: Form = (parent,material,sections,sides,steps) => {
    const geo = sweptForm(sections,sides,steps);
    geometries.push(geo);
    return piece(parent,geo,material,0,0,0,1,1,1);
  };
  // Rod and sleeve share a pin axis. The polished inner shaft is visible beyond the gland.
  const cylinderBetween = (parent: THREE.Group, finish: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, diameter: number) => {
    const axis=b.clone().sub(a), mid=a.clone().lerp(b,.5);
    const mesh=piece(parent,tube,finish,mid.x,mid.y,mid.z,diameter,axis.length(),diameter);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis.normalize());
    return mesh;
  };
  const ram = (parent: THREE.Group, start: [number,number,number], end: [number,number,number], diameter: number) => {
    const a=new THREE.Vector3(...start), b=new THREE.Vector3(...end);
    cylinderBetween(parent,edge,a,b,diameter*.54);
    cylinderBetween(parent,skin,a,a.clone().lerp(b,.58),diameter);
    cylinderBetween(parent,dark,a.clone().lerp(b,.51),a.clone().lerp(b,.61),diameter*1.10);
  };
  const rubber = beast ? dark : mat(0x242a28,.07,.83);
  const glass = beast ? dark : mat(0x486d78,.28,.17);
  const mark = beast ? null : industrialMark();
  if(mark) textures.push(mark);
  const tag = mark ? new THREE.MeshStandardMaterial({map:mark,metalness:.23,roughness:.68}) : null;
  if(tag) materials.push(tag);
  let head: ReturnType<typeof buildKaijuHead> | undefined;
  const core = beast
    ? joint(skeleton, 0, 11.4, 2.08)
    : piece(skeleton, tube, glow, 0, 12.46, 2.88, 1.67, .62, 1.67, Math.PI / 2);
  if (beast) {
    // A hunched saurian silhouette, from the heavy hips to a long counterbalancing tail.
    piece(skeleton,special,skin,0,0,0,1,1,1);
    const scutes = flankScutes(species,torsoRings);
    geometries.push(scutes);
    piece(skeleton,scutes,plate,0,0,0,1,1,1);
    const hide = {skin,dark,plate,under,edge,mouth:mat(0x593f3d,.02,.68),eye:mat(0xe9b456,.09,.26,0x694816),pupil:mat(0x211d19,.02,.32)};
    hide.eye.userData.naturalIris = true;
    head = buildKaijuHead(skeleton,species,hide,form);
    if(species==='quebrantacumbres') {
      const frill=ceratopsianFrill(); geometries.push(frill);
      piece(head.skull,frill,plate,0,0,0,1,1,1);
    }
    for(const s of [-1,1]) {
      const eye=head.eyes[s<0?0:1];
      const glint=form(eye,glow,[[s*2.68,2.79,2.37,.042,.045],[s*2.78,2.84,2.33,.053,.050],
        [s*2.76,2.88,2.31,.023,.026]],8,2);
      glint.position.sub(eye.position);
      form(head.jaw,glow,[[s*.78,.43,.25,.17,.10],[s*1.13,.44,.76,.14,.075],
        [s*1.28,.40,1.28,.07,.035]],10);
    }
    buildKaijuBack(skeleton,species,hide,form);
    if(species==='dorsal') {
      const sail=dorsalSail(); geometries.push(sail);
      piece(skeleton,sail,dark,0,0,0,1,1,1);
    }
    form(skeleton,under,[[0,7.1,1.81,1.33,.56],[0,9.32,2.25,2.18,.63],[0,11.15,2.16,2.09,.67],
      [0,13.31,2.72,2.34,.61],[0,15.5,2.68,1.93,.60],[0,16.40,2.81,1.48,.50],[0,17.13,2.64,.49,.24]],22);
    for (const sign of [-1,1]) {
      form(skeleton,skin,[[sign*1.56,16.92,1.46,.30,.41],[sign*2.70,16.17,.80,.71,.79],
        [sign*3.53,15.68,.52,.99,1.09],[sign*4.13,15.34,.53,.91,1.03],[sign*4.59,14.92,.48,.78,.90]],16);
      for(let i=0;i<4;i++) {
        const y=9.0+1.14*i, front=2.29+.13*i;
        form(skeleton,skin,[[sign*.91,y,front+.12,.09,.10],[sign*1.68,y+.20,front+.12,.19,.16],
          [sign*2.37,y+.45,front-.27,.24,.19],[sign*3.03,y+.82,front-1.18,.19,.17],[sign*3.30,y+1.08,front-1.72,.08,.10]],12);
      }
    }
    let parent = skeleton;
    for (let i=0; i<8; i++) {
      const g = joint(parent,0,i===0?7.32:-.35,i===0?-2.09:-2.08);
      tail.push(g); parent=g;
      const r = (8-i)*.26, end = Math.max(.04,r-.26);
      form(g,skin,[[0,0,0,r,r*.77],[0,-.12,-.82,r-.06,(r-.06)*.77],
        [0,-.28,-1.68,end+.055,(end+.055)*.77],[0,-.35,-2.15,end,end*.77]],15);
      if (i<7) form(g,plate,[[0,r*.51,-.72,.36,.54],[0,r*.79+.28,-1.15,.37,.63],
        [0,r*1.20+.35,-1.89,.19,.39],[0,r*1.38+.41,-2.23,.02,.03]],10);
      if ((species==='dorsal'||species==='nacar') && i>4) {
        for(const sign of [-1,1]) form(g,plate,[[0,0,-.50,.23,.44],[sign*.62,0,-1.05,.20,.47],
          [sign*(1.78-(i-5)*.45),.08,-2.20,.04,.13]],11);
      }
    }
  } else {
    // Wide shoulder yoke, suspended cockpit, independent actuators and tracked heel plates.
    piece(skeleton, tube, dark, 0, 8.65, 0, 4.65, 3.7, 3.8);
    piece(skeleton, special, skin, 0, 12.35, -.15, 8.05, 5.55, 4.75);
    piece(skeleton, special, dark, 0, 12.2, 2.24, 4.85, 4.41, 1.08);
    piece(skeleton, tube, edge, 0, 12.46, 2.62, 2.58, .63, 2.58, Math.PI/2);
    // Turbine blades and their central hub shield the luminous power core.
    for(let i=0;i<10;i++) {
      const a=i*Math.PI/5;
      piece(skeleton,special,dark,Math.sin(a)*.56,12.46+Math.cos(a)*.56,3.23,.23,.61,.12,.12,-a-.59);
    }
    piece(skeleton,tube,edge,0,12.46,3.29,.51,.16,.51,Math.PI/2);
    piece(skeleton,tube,dark,0,12.46,3.39,.24,.06,.24,Math.PI/2);
    for(let i=0;i<8;i++) {
      const a=i*Math.PI/4;
      piece(skeleton,tube,dark,Math.cos(a)*1.04,12.46+Math.sin(a)*1.04,2.99,.23,.17,.23,Math.PI/2);
    }
    piece(skeleton, special, plate, 0, 10.45, 1.64, 3.11, 1.28, 1.50, -.08);
    for(let j=0;j<3;j++) piece(skeleton,special,skin,0,7.61+j*.72,1.68,3.55-j*.43,.56,1.01,.16);
    // A forward-raked, walk-in cab sits down inside the shoulder bridge.
    piece(skeleton,special,dark,0,15.72,.43,4.90,3.42,4.91,-.10);
    piece(skeleton,special,glass,0,16.00,2.70,4.21,1.84,.48,-.31);
    for(const x of [-1.64,-.22,1.47]) piece(skeleton,box,edge,x,16.03,2.98,.13,1.49,.13,-.31,.09);
    piece(skeleton,special,plate,0,16.99,1.15,5.04,.60,4.87,-.10);
    piece(skeleton,special,skin,0,15.16,2.87,4.40,.55,.88,-.19);
    cylinderBetween(skeleton,rubber,new THREE.Vector3(-1.26,15.37,3.22),new THREE.Vector3(-.51,15.91,3.12),.073);
    piece(skeleton,special,plate,0,15.88,-2.24,3.90,2.34,1.60);
    for(let j=0;j<6;j++)piece(skeleton,box,dark,-1.28+j*.51,15.93,-3.00,.19,1.44,.14,-.09);
    for (const sign of [-1, 1]) {
      const sideWindow=piece(skeleton,special,glass,sign*2.32,15.94,.76,2.83,1.48,.29,-.12);
      sideWindow.rotation.y=sign*Math.PI/2;
      piece(skeleton,special,light,sign*2.11,16.65,2.81,.36,.26,.31,-.20);
      // Cab service rail, spine rail, exposed coolant return and double waist rams.
      ram(skeleton,[sign*2.36,8.43,1.21],[sign*3.22,10.84,1.70],.49);
      ram(skeleton,[sign*1.45,8.37,-1.75],[sign*2.62,12.73,-2.11],.56);
      form(skeleton,rubber,[[sign*3.95,14.16,-1.32,.21,.21],[sign*4.35,13.79,-2.08,.22,.22],
        [sign*4.24,12.70,-2.83,.21,.21],[sign*3.63,11.81,-2.73,.20,.20],[sign*3.10,11.69,-2.11,.22,.22]],9);
      cylinderBetween(skeleton,edge,new THREE.Vector3(sign*1.83,15.87,1.30),new THREE.Vector3(sign*1.83,17.10,1.65),.13);
      piece(skeleton,special,plate,sign*3.23,13.23,-2.30,2.34,3.83,2.05);
      for(let row=0;row<4;row++)
        piece(skeleton,box,dark,sign*3.25,12.68+row*.38,-3.36,1.76,.17,.14,-.28);
      piece(skeleton,special,plate,sign*2.49,14.53,1.20,4.31,2.02,3.07,.13,sign*.22);
      piece(skeleton,special,edge,sign*2.20,14.68,2.73,3.36,.59,.56,0,sign*.22);
      piece(skeleton,special,skin,sign*3.36,12.27,1.63,1.90,3.56,2,.18,-sign*.11);
      piece(skeleton,special,dark,sign*2.94,12.62,2.71,1.79,2.82,.68,.07,-sign*.21);
      for (let i = 0; i < 5; i++) piece(skeleton, box, edge, sign*(2.83+i*.057), 11.72+.40*i,3.08,1.05,.14,.18,.09,-sign*.15);
      for (let i=0; i<3; i++) piece(skeleton, box, dark,sign*(3.02+i*.33),14.32+i*.09,2.89,.18,.59,.12,.04,-.45);
      piece(skeleton,tube,dark,sign*2.64,9.35,1.05,.5,2.33,.5,0,-sign*.24);
      piece(skeleton,tube,edge,sign*2.49,9.98,1.12,.27,1.62,.27,0,-sign*.24);
      piece(skeleton, tube, dark, sign * 2.85, 14.35, -2.6, 1.21, 5.3, 1.21);
      for(let j=0;j<3;j++) piece(skeleton,tube,edge,sign*2.85,15.4+j*.79,-2.6,1.39,.25,1.39);
      piece(skeleton,special,light,sign*3.98,14.48,2.67,.62,.46,.27);
      for(const x of [-.31,.31]) piece(skeleton,tube,edge,sign*3.31+x,13.10,3.12,.21,.13,.21,Math.PI/2);
      piece(skeleton,special,plate,sign*1.38,8.11,1.71,1.43,2.41,1.09,.21,sign*.20);
    }
    piece(skeleton, tube, edge, -1.4, 18.05, -1.0, .12, 2.6, .12);
    piece(skeleton, oval, light, -1.4, 19.38, -1, .36, .36, .36);
  }

  const buildArm = (side: ArmSide, sign: number): Arm => {
    const shoulder = joint(skeleton, sign * (beast ? 4.1 : 5.2), beast ? 14.95 : 14.1, beast ? .65 : .0);
    shoulder.userData.colossusPart = side;
    let target: THREE.Object3D;
    if (beast) {
      const thick = species==='quebrantacumbres' ? 1.12 : 1;
      form(shoulder,skin,[[sign*-.53,.84,-.12,.37,.41],[sign*-.20,.64,-.10,1.19*thick,1.15],[sign*.38,.07,0,1.68*thick,1.54],
        [sign*.83,-1.42,-.49,1.34*thick,1.36],[sign*1.52,-3.02,-.18,.93,1.02],
        [sign*1.54,-3.63,.40,1.03,1.05],[sign*1.42,-4.67,1.29,1.09,1.07],
        [sign*1.42,-6.04,2.13,.66,.75],[sign*1.40,-6.64,2.48,.78,.77]],18);
      target = joint(shoulder,sign*1.42,-4.6,1.3);
      for(let i=0;i<3;i++) form(shoulder,plate,[[sign*(.50+i*.29),.30-i*.84,-.42,.61,.70],
        [sign*(1.23+i*.24),.57-i*.80,-.61,.69,.66],[sign*(1.79+i*.14),.82-i*.77,-1.25,.29,.38],
        [sign*(2.16+i*.12),1.01-i*.72,-1.62,.035,.04]],11);
      for(let i=-1;i<=1;i++){
        const x=sign*1.40+i*.46;
        form(shoulder,skin,[[x,-6.19,2.35,.35,.41],[x+i*.12,-6.76,2.77,.33,.36],
          [x+i*.24,-7.26,3.16,.24,.30],[x+i*.27,-7.58,3.20,.18,.22]],11);
        form(shoulder,edge,[[x+i*.27,-7.44,3.19,.22,.23],[x+i*.30,-7.81,3.24,.18,.20],
          [x+i*.27,-8.10,3.14,.11,.13],[x+i*.23,-8.28,2.98,.023,.02]],10);
      }
    } else {
      piece(shoulder, tube, dark, 0, 0, 0, 2.1, 2.8, 2.1, 0, Math.PI / 2);
      piece(shoulder,special,dark,sign*.39,.22,-.12,3.00,2.24,3.24,0,-sign*.08);
      piece(shoulder,special,plate,sign*.58,1.13,-.06,3.93,1.51,4.46,-.08,-sign*.22);
      piece(shoulder,special,edge,sign*.67,1.18,1.69,3.46,.65,1.13,-.08,-sign*.18);
      piece(shoulder,special,plate,sign*.52,.11,1.44,3.09,.92,1.26,-.04,-sign*.16);
      // Concentric slew bearing, exposed pin heads and retaining ring on the outboard face.
      piece(shoulder,tube,dark,sign*1.57,-.16,-.19,2.58,1.40,2.58,0,Math.PI/2);
      piece(shoulder,tube,edge,sign*2.23,-.16,-.19,2.23,.29,2.23,0,Math.PI/2);
      piece(shoulder,tube,skin,sign*2.41,-.16,-.19,1.93,.19,1.93,0,Math.PI/2);
      piece(shoulder,tube,dark,sign*2.52,-.16,-.19,.91,.21,.91,0,Math.PI/2);
      for(let bolt=0;bolt<6;bolt++){
        const a=bolt*Math.PI/3;
        piece(shoulder,tube,edge,sign*2.53,-.16+Math.sin(a)*.73,-.19+Math.cos(a)*.73,.22,.12,.22,0,Math.PI/2);
      }
      for(let j=0;j<3;j++) piece(shoulder,box,dark,sign*(.57+j*.38),.90,2.06,.24,.68,.14,-.02,-.41);
      piece(shoulder, tube, dark, sign * .65, -2.0, 0, 1.83, 3.4, 2.1);
      piece(shoulder, tube, edge, sign * 1.26, -2.0, .85, .43, 3, .43);
      ram(shoulder,[sign*1.28,-.36,.42],[sign*1.94,-3.42,.65],.49);
      form(shoulder,rubber,[[sign*.79,-.12,-1.42,.18,.18],[sign*1.69,-.91,-1.57,.17,.17],
        [sign*1.96,-2.47,-1.31,.18,.18],[sign*1.61,-3.07,-.42,.18,.18]],10);
      const elbow = joint(shoulder,sign, -3.50,.30);
      elbows.push(elbow);
      const firstForearm = shoulder.children.length;
      piece(shoulder,tube,edge,sign*1.76,-3.50,.30,1.48,.69,1.48,0,Math.PI/2);
      piece(shoulder,tube,dark,sign*2.12,-3.50,.30,.85,.21,.85,0,Math.PI/2);
      target = piece(shoulder, special, skin, sign * 1.0, -4.53, .53, 2.68, 3.31, 3.02, -.11);
      if(sign>0 && tag) {
        const nameplate=new THREE.PlaneGeometry(2.19,.91);
        geometries.push(nameplate);
        piece(shoulder,nameplate,tag,sign*1.03,-4.64,2.30,1,1,1,-.09);
      }
      for(let j=0;j<3;j++) piece(shoulder,special,plate,sign*1.02,-3.86-j*.55,1.76+j*.04,2.41,.58,.78,.12,-sign*.09);
      if (sign > 0) {
        for (const dx of [-.75,.75]) {
          piece(shoulder, tube, dark, sign + dx, -5.1, 2.64, 1.12, 3.7, 1.12, Math.PI / 2);
          for(let j=0;j<3;j++) piece(shoulder,tube,edge,sign+dx,-5.1,2.20+j*.77,1.27,.24,1.27,Math.PI/2);
          piece(shoulder,tube,plate,sign+dx,-5.1,4.24,1.41,.60,1.41,Math.PI/2);
          piece(shoulder,tube,dark,sign+dx,-5.1,4.56,1.02,.10,1.02,Math.PI/2);
          piece(shoulder, tube, glow, sign + dx, -5.1, 4.64, .55, .11, .55, Math.PI / 2);
        }
      } else {
        for (const dx of [-.94, .94]) {
          piece(shoulder, box, edge, sign + dx, -6.86, .86, .58, 2.55, 1.02, -.22, dx * .13);
          piece(shoulder, box, plate, sign + dx * .82, -7.95, 1.32, .74, .67, .98);
        }
      }
      // Keep the forearm, its aim point and the power tool on one articulated bearing.
      const lower = shoulder.children.slice(firstForearm);
      for(const part of lower){part.position.sub(elbow.position); elbow.add(part);}
    }
    const maxHp = beast ? 42 : 49;
    return {joint: shoulder, mount:skeleton, rest: shoulder.position.clone(), target, attached: true, hp: maxHp, maxHp};
  };
  const arms = {leftArm: buildArm('leftArm', -1), rightArm: buildArm('rightArm', 1)};
  for (const sign of [-1, 1]) {
    const leg = joint(skeleton, sign * (beast ? 2.65 : 2.36), beast ? 8.05 : 8.2, -.05);
    legs.push(leg);
    if (beast) {
      const knee=joint(leg,sign*.14,-2.71,.88), foot=joint(knee,sign*.25,-3.93,-1.31);
      const sole=joint(foot,-sign*.39,6.64,.43);
      leg.name='Cadera '+sign;knee.name='Rodilla '+sign;foot.name='Tobillo '+sign;
      knees.push(knee);feet.push(foot);soles.push(sole);
      form(leg,skin,[[0,.91,-.34,1.71,1.82],[sign*.12,-.31,-.19,2.04,2.12],[sign*.05,-1.46,.38,1.79,1.85],
        [sign*.14,-2.49,.83,1.33,1.40],[sign*.18,-2.99,.70,1.16,1.24],[sign*.25,-3.34,.55,.52,.68]],19);
      const calf=form(knee,skin,[[sign*.13,-2.29,.79,.80,.91],[sign*.14,-2.72,.88,1.17,1.28],
        [sign*.31,-3.33,.40,1.17,1.27],[sign*.49,-4.50,-.83,1.31,1.33],[sign*.58,-5.36,-1.06,.94,1.08],
        [sign*.39,-6.64,-.43,.74,.76],[sign*.36,-6.96,-.19,.52,.59]],19);
      calf.position.sub(knee.position);
      form(sole,skin,[[sign*.40,-6.27,-.61,.51,.53],[sign*.39,-6.64,-.43,.75,.79],[sign*.33,-7.24,.27,.93,.84],
        [sign*.32,-7.44,1.25,.94,.54]],15);
      form(sole,dark,[[sign*.38,-7.19,-.62,.69,.52],[sign*.38,-7.31,.22,1.07,.62],
        [sign*.32,-7.50,1.22,1.29,.51],[sign*.31,-7.60,1.86,1.11,.34]],15);
      for(let i=-1;i<=1;i++) {
        const x=sign*.31+i*.68, z=3.47-Math.abs(i)*.35;
        form(sole,skin,[[x,-7.56,1.30,.48,.42],[x+i*.19,-7.60,1.92,.47,.37],
          [x+i*.39,-7.66,2.65,.39,.32],[x+i*.50,-7.68,z,.25,.24]],12);
        form(sole,edge,[[x+i*.44,-7.66,z-.30,.31,.25],[x+i*.52,-7.63,z+.03,.27,.23],
          [x+i*.61,-7.74,z+.38,.15,.14],[x+i*.63,-7.88,z+.70,.025,.035]],11);
      }
    } else {
      piece(leg, special, skin, 0, -1.56, 0, 2.73, 3.76, 2.75, -.11);
      piece(leg, tube, dark, 0, -3.48, .55, 2.48, 3.19, 2.48, 0, Math.PI / 2);
      piece(leg,special,edge,0,-3.43,1.69,2.58,1.98,.88,-.18);
      ram(leg,[sign*.69,-3.79,.17],[sign*.63,-7.25,-.53],.86);
      ram(leg,[-sign*.70,-3.72,.18],[-sign*.76,-7.22,-.61],.84);
      piece(leg,special,plate,0,-4.88,.46,2.64,2.08,2.35,-.14);
      piece(leg,special,skin,0,-6.54,-.14,2.14,.77,1.88,-.14);
      for(let j=0;j<2;j++) piece(leg,special,skin,sign*.16,-4.64-j*.60,1.60,2.08-j*.23,.45,.44,-.15);
      piece(leg,tube,edge,sign*1.28,-5.59,-.53,.49,2.46,.49,-.19);
      piece(leg, special, dark, 0, -7.33, .52, 3.84, 1.7, 5.24);
      piece(leg,special,plate,0,-7.06,2.23,3.45,.95,1.63,.28);
      ram(leg,[sign*1.43,-.43,-.49],[sign*1.19,-3.64,.18],.48);
      ram(leg,[sign*.86,-3.51,-.56],[sign*.99,-7.12,-1.13],.54);
      form(leg,rubber,[[sign*.91,-3.72,-.77,.12,.12],[sign*1.31,-4.15,-1.55,.13,.13],
        [sign*1.33,-5.36,-1.94,.13,.13],[sign*.83,-6.45,-1.61,.13,.13]],9);
      for(const dx of [-1,1]) {
        piece(leg,special,skin,dx*1.38,-7.48,2.10,.90,.74,2.65,-.07,dx*.08);
        piece(leg,special,edge,dx*1.38,-7.77,3.09,.94,.36,.87,-.10);
      }
      for (let j = 0; j < 4; j++) piece(leg, box, edge, 0, -7.65, -1.07 + j * 1.02, 3.92, .46, .39);
    }
  }
  // Keep each joint independently animated and raycastable while batching rigid parts of the same finish.
  const anchors = new Set<THREE.Object3D>([core, arms.leftArm.target, arms.rightArm.target]);
  for (const parent of [skeleton, ...legs, ...soles, ...tail, ...elbows, ...(head ? [head.skull,head.jaw,...head.eyes] : []), arms.leftArm.joint, arms.rightArm.joint]) {
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    for (const child of parent.children) {
      if (!(child instanceof THREE.Mesh) || anchors.has(child) || Array.isArray(child.material)) continue;
      const parts = batches.get(child.material) ?? [];
      parts.push(child);
      batches.set(child.material, parts);
    }
    for (const [material, parts] of batches) {
      if (parts.length < 2) continue;
      const local = parts.map(p => {
        p.updateMatrix();
        return p.geometry.clone().applyMatrix4(p.matrix);
      });
      const merged = mergeGeometries(local, false);
      local.forEach(g => g.dispose());
      if (!merged) continue;
      const shell = new THREE.Mesh(merged, material);
      shell.castShadow = shell.receiveShadow = true;
      parent.remove(...parts);
      parent.add(shell);
      geometries.push(merged);
    }
  }
  let motion: KaijuMotion | undefined;
  if (beast) {
    const axialParts = skeleton.children.filter(child=>!legs.includes(child as THREE.Group) && child!==tail[0]);
    const hip = joint(skeleton,0,8.05,0), trunk = joint(hip,0,-8.05,0);
    trunk.add(...axialParts);
    arms.leftArm.mount = arms.rightArm.mount = trunk;
    hip.rotation.x = species==='dorsal' ? .89 : species==='quebrantacumbres' ? .60 : species==='nacar' ? .49 : .32;
    if(head) head.skull.rotation.x = head.restPitch = -hip.rotation.x*.88;
    motion=createKaijuMotion(species,hip,knees,feet);
  }
  const sole = new THREE.Vector3(beast ? -2.98 : -2.36, beast ? 0 : .03, beast ? .70 : .47).multiplyScalar(skeleton.scale.x);
  const soleGrip: CarryContacts = [sole.clone().add(new THREE.Vector3(-.23,0,0)),sole.clone().add(new THREE.Vector3(.23,0,0))];
  return {kind, skeleton, core, idleEmissive: beast ? 0x22b89e : 0xf8943a, arms, legs, soleGrip, tail, head, elbows, motion, releaseSkin, fragments: [], materials, geometries, textures,
    phase: 0, deathTime: 0, lastAttack: 'pulse', attackCount: 0, rockHits: 0, lastImpactId: null};
}

export function classifyPart(object: THREE.Object3D, root: THREE.Group): ColossusPart {
  for (let p: THREE.Object3D | null = object; p && p !== root; p = p.parent) {
    if (p.userData.colossusPart) return p.userData.colossusPart as ArmSide;
  }
  return 'body';
}

export function dropArm(rig: ColossusRig, part: ArmSide, world: THREE.Group, up: THREE.Vector3, forward: THREE.Vector3) {
  const arm = rig.arms[part];
  if (!arm.attached) return;
  arm.hp = 0;
  arm.attached = false;
  arm.joint.updateWorldMatrix(true, true);
  const pivot = new THREE.Group();
  const center = new THREE.Box3().setFromObject(arm.joint).getCenter(new THREE.Vector3());
  world.add(pivot);
  pivot.position.copy(world.worldToLocal(center));
  pivot.attach(arm.joint);
  pivot.updateWorldMatrix(true, true);
  const inverse = pivot.matrixWorld.clone().invert(), sample = new THREE.Vector3(), vertices: number[] = [];
  arm.joint.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const transform = new THREE.Matrix4().multiplyMatrices(inverse, node.matrixWorld);
    const positions = node.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      sample.fromBufferAttribute(positions, i).applyMatrix4(transform);
      vertices.push(sample.x, sample.y, sample.z);
    }
  });
  const sign = part === 'leftArm' ? -1 : 1;
  const velocity = new THREE.Vector3().crossVectors(up, forward).multiplyScalar(sign * 5).addScaledVector(up, 2.2);
  rig.fragments.push({pivot, velocity, spin:forward.clone().multiplyScalar(sign * 1.64), vertices, age:0, resting:false});
}

export function animateColossus(rig: ColossusRig, dt: number, speed: number, windup: number, gazeYaw=0, gazePitch=0, held=false) {
  if(rig.motion && rig.head) {
    animateKaiju(rig,rig.motion,rig.head,dt,speed,windup,gazeYaw,gazePitch,held);
    return;
  }
  rig.phase += dt * (1.5 + speed * .26);
  const stride = Math.min(speed / 5, 1), phase = rig.phase;
  rig.legs.forEach((leg, i) => leg.rotation.x = Math.sin(phase + i * Math.PI) * stride * .19);
  for (const [i, arm] of [rig.arms.leftArm, rig.arms.rightArm].entries()) {
    if (arm.attached) {
      arm.joint.rotation.x = Math.sin(phase + i * Math.PI) * (.055 + .18 * stride) - windup * (rig.lastAttack === 'pulse' ? .74 : -.48);
      arm.joint.rotation.z = Math.sin(phase * .75 + i * Math.PI) * .035;
    }
  }
  rig.elbows.forEach((elbow,i)=>{elbow.rotation.x = -.05 + stride*Math.sin(phase+i*Math.PI)*.11 - windup*(i===1?.18:.34);});
  rig.tail.forEach((g, i) => {g.rotation.y = Math.sin(phase * .82 - i * .43) * .095;});
  rig.skeleton.position.y = Math.sin(phase * 2) * stride * .13 + windup * .32;
}

export function updateColossusDebris(rig: ColossusRig, dt: number, collision: CollisionWorld) {
  for (const f of rig.fragments) {
    f.age += dt;
    if (f.resting) continue;
    const up = f.pivot.position.clone().normalize();
    f.velocity.addScaledVector(up, -18 * dt);
    const axis=f.spin.clone().normalize();
    f.pivot.rotateOnWorldAxis(axis, f.spin.length() * dt);
    const localUp = up.clone().applyQuaternion(f.pivot.quaternion.clone().invert());
    let floorDot = 0;
    for (let i = 0; i < f.vertices.length; i += 3) {
      floorDot = Math.min(floorDot, localUp.x*f.vertices[i] + localUp.y*f.vertices[i+1] + localUp.z*f.vertices[i+2]);
    }
    const floor = f.pivot.position.clone().addScaledVector(up, floorDot);
    const hit = collision.sweepMove(floor,f.velocity.clone().multiplyScalar(dt),.95,2.8,undefined,false);
    f.pivot.position.copy(hit.position).addScaledVector(up,-floorDot);
    if (hit.hitGround || hit.hitSolid) {
      f.velocity.multiplyScalar(.3);
      f.spin.multiplyScalar(.6);
      if (f.velocity.length() < 2.2 || f.age > 3) f.resting=true;
    }
  }
}

export function disposeColossus(rig: ColossusRig) {
  rig.releaseSkin?.();
  rig.fragments.forEach(f => f.pivot.removeFromParent());
  rig.fragments.length = 0;
  rig.geometries.forEach(g => g.dispose());
  rig.materials.forEach(m => m.dispose());
  rig.textures.forEach(t => t.dispose());
}
