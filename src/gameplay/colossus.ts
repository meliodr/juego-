import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CollisionWorld } from '../world/collision';

export type ColossusKind = 'kaiju' | 'siege_mech';
export type ArmSide = 'leftArm' | 'rightArm';
export type ColossusPart = ArmSide | 'body';
export const isColossusKind = (kind: string): kind is ColossusKind => kind === 'kaiju' || kind === 'siege_mech';

type Arm = { joint: THREE.Group; rest: THREE.Vector3; target: THREE.Object3D; hp: number; maxHp: number; attached: boolean };
type Fragment = { pivot: THREE.Group; velocity: THREE.Vector3; spin: THREE.Vector3; vertices: number[]; age: number; resting: boolean };

export interface ColossusRig {
  kind: ColossusKind;
  skeleton: THREE.Group;
  core: THREE.Object3D;
  idleEmissive: number;
  legs: THREE.Group[];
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
function reptileTorso() {
  const rings = [
    [5.4,-.50,2.25,1.95], [7.0,-.76,3.55,3.10], [9.4,-.72,4.12,3.47],
    [11.2,-.48,3.62,3.00], [13.25,.10,4.42,3.15], [14.90,.25,4.27,2.75],
    [16.08,.60,3.05,2.53], [17.20,1.32,2.48,2.44], [18.68,2.03,2.29,2.15],
    [19.25,2.75,2.05,1.68],
  ];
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
  const size = 128, data = new Uint8Array(size*size*4);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const k=4*(y*size+x);
    const row=Math.floor(y/12), u=((x+8*(row%2))%16)/8-1, v=(y%12)/6-1;
    const noise = Math.sin(x*37.31+y*43.17)*.5+.5;
    const scale = Math.min(1,Math.abs(u)*.64+Math.max(v,-v*.32)*.65);
    const scratch = ((x*3+Math.floor(y*.14))%91===0 && y%30<15) ? 25 : 0;
    const shade = beast ? 155+Math.max(0,1-scale)*60+noise*19 + ((v<-.48&&Math.abs(u)<.65)?12:0)
      : 205+noise*21+Math.sin(y*3.03)*7-scratch;
    data[k]=data[k+1]=data[k+2]=shade;data[k+3]=255;
  }
  const texture = new THREE.DataTexture(data,size,size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(beast?3:2,beast?2:1);
  texture.generateMipmaps=true;texture.minFilter=THREE.LinearMipMapLinearFilter;texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export function createColossus(kind: ColossusKind, root: THREE.Group, glow: THREE.MeshStandardMaterial): ColossusRig {
  const beast = kind === 'kaiju';
  const skeleton = new THREE.Group();
  if (beast) skeleton.scale.setScalar(1.67);
  root.add(skeleton);
  const materials: THREE.Material[] = [];
  const mat = (color: number, metalness: number, roughness: number, emissive = 0) => {
    const m = new THREE.MeshStandardMaterial({color, metalness, roughness, emissive, emissiveIntensity: 1.0, flatShading: beast});
    materials.push(m);
    return m;
  };
  const skin = mat(beast ? 0x637b66 : 0x7b929b, beast ? .05 : .22, beast ? .76 : .40);
  const dark = mat(beast ? 0x344c43 : 0x39454d, beast ? .04 : .30, .56);
  const plate = mat(beast ? 0x839f89 : 0xe1aa60, beast ? .11 : .30, .44);
  const edge = mat(beast ? 0xc2c09d : 0xc9d1cd, .25, .58);
  const light = mat(beast ? 0x71dec1 : 0xffb25a, .12, .25, beast ? 0x24a98d : 0xf47523);
  const under = mat(beast ? 0x9a9673 : 0x8e5341, .10, .71);
  const grain = surfaceGrain(beast);
  for (const m of [skin,dark,plate]) {
    m.map=grain; m.bumpMap=grain; m.bumpScale=beast?.13:.045;
    m.flatShading = false;
  }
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
  const legs: THREE.Group[] = [], tail: THREE.Group[] = [];
  const core = beast
    ? piece(skeleton, oval, under, 0, 11.4, 2.08, 5.45, 7.1, 2.35, .17)
    : piece(skeleton, tube, glow, 0, 12.46, 2.88, 1.67, .62, 1.67, Math.PI / 2);
  if (beast) {
    // A hunched saurian silhouette, from the heavy hips to a long counterbalancing tail.
    piece(skeleton,special,skin,0,0,0,1,1,1);
    piece(skeleton, oval, skin, 0, 19.55, 3.1, 5.32, 3.85, 5.2, .06);
    const palate=mat(0x4a2927,.03,.8);
    piece(skeleton, oval, under, 0, 18.63, 5.78, 4.2, 1.18, 5.25, .09);
    piece(skeleton, oval, palate, 0, 19.17, 5.95, 4.05, .56, 4.85);
    piece(skeleton, oval, skin, 0, 20.22, 5.60, 4.65, 1.51, 5.12, .02);
    piece(skeleton, oval, plate, 0, 20.68, 5.07, 2.3, .75, 4.3);
    for(let i=0;i<6;i++) {
      const y=8.3+i*1.24, z=[2.13,2.51,2.70,2.86,3,3.06][i];
      piece(skeleton,oval,under,0,y,z,4.0+(i%3)*.36,.85,.91,-.05);
    }
    for (const sign of [-1, 1]) {
      piece(skeleton, oval, dark, sign*1.82,20.65,4.85,1.32,1.0,1.61);
      piece(skeleton, oval, glow, sign*1.89,20.65,5.33,1.02,.67,.95);
      piece(skeleton, oval, dark, sign*1.91,20.65,5.80,.18,.58,.14);
      piece(skeleton, oval, plate, sign*1.91,21.10,4.80,1.80,.74,2.34,.12,sign*.24);
      piece(skeleton, oval, dark, sign*1.32,20.34,7.86,.46,.32,.20);
      piece(skeleton, cone, edge, sign*2.1,21.49,2.52,1.26,3.7,1.45,-.47,-sign*.64);
      for(let i=0;i<3;i++) {
        piece(skeleton,cone,plate,sign*(2.74+i*.35),19.2-i*.98,2.36-i*.73,1.35,2.6+i*.50,1.16,-.63,-sign*1.03);
        piece(skeleton,cone,light,sign*(3.49+i*.43),19.7-i*.94,1.92-i*.72,.42,1.38,.47,-.63,-sign*1.03);
      }
      for (let i = 0; i < 5; i++) piece(skeleton, cone, edge, sign*(1.93-i*.19),19.53,5.24+i*.60,.37,i===2?1.05:.70,.48,Math.PI);
      for (let i = 0; i < 5; i++) {
        const y=9.0+i*1.42, z=i<2?1.64:2.0;
        piece(skeleton,oval,plate,sign*(2.05+i*.14),y,z,2.15,1.28,2.3,.03,-sign*.37);
        piece(skeleton,cone,plate,sign*(3.59+i*.11),y+.35,-.85,1.26,2.18,1.44,-.63,-sign*.70);
      }
    }
    for (let i = 0; i < 7; i++) {
      const y = 6.8 + i * 1.86, z = -3.2 + Math.max(0, i - 3) * .65;
      piece(skeleton, cone, plate, 0, y + .6, z, 2.8, 4.0 - Math.abs(i - 4) * .42, 1.25, -.78, .05);
      piece(skeleton, cone, light, 0, y + 1.35, z - .7, 1.20, 1.75, .48, -.78);
    }
    let parent = skeleton;
    for (let i = 0; i < 7; i++) {
      const g = joint(parent, 0, i === 0 ? 7.4 : -.36, i === 0 ? -2.2 : -2.05);
      tail.push(g); parent = g;
      const width = 4.0 - i * .47;
      piece(g, oval, skin, 0, -.15, -1.1, width, width * .84, 3.4);
      piece(g, cone, plate, 0, width * .46, -1.2, width * .46, width * .83, .86, -.6);
    }
  } else {
    // Wide shoulder yoke, suspended cockpit, independent actuators and tracked heel plates.
    piece(skeleton, tube, dark, 0, 8.65, 0, 4.65, 3.7, 3.8);
    piece(skeleton, special, skin, 0, 12.35, -.15, 8.05, 5.55, 4.75);
    piece(skeleton, special, dark, 0, 12.2, 2.24, 4.85, 4.41, 1.08);
    piece(skeleton, tube, edge, 0, 12.46, 2.62, 2.58, .63, 2.58, Math.PI/2);
    for(let i=0;i<8;i++) {
      const a=i*Math.PI/4;
      piece(skeleton,tube,dark,Math.cos(a)*1.04,12.46+Math.sin(a)*1.04,2.99,.23,.17,.23,Math.PI/2);
    }
    piece(skeleton, special, plate, 0, 10.45, 1.64, 3.11, 1.28, 1.50, -.08);
    for(let j=0;j<3;j++) piece(skeleton,special,skin,0,7.61+j*.72,1.68,3.55-j*.43,.56,1.01,.16);
    piece(skeleton, special, dark, 0, 16.24, .31, 3.36, 2.83, 3.05, -.06);
    piece(skeleton, special, edge, 0, 17.42, .38, 3.69, .88, 3.20);
    piece(skeleton, box, dark, 0, 16.44, 1.84, 3.27, .79, .36);
    piece(skeleton, box, glow, 0, 16.52, 2.02, 2.86, .37, .16);
    for(const x of [-.77,0,.77]) piece(skeleton,box,edge,x,16.49,2.12,.10,.61,.10,0,.19);
    for (const sign of [-1, 1]) {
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
      piece(shoulder, oval, plate, sign * .46, .12, 0, 3.65, 2.95, 3.2);
      piece(shoulder, oval, skin, sign * .8, -1.7, .23, 2.7, 4.9, 2.8, -.10, sign * .25);
      target = piece(shoulder, oval, dark, sign * 1.38, -4.6, 1.3, 2.4, 4.35, 2.6, -.48, sign * .06);
      piece(shoulder, oval, skin, sign * 1.46, -6.5, 2.15, 2.2, 2, 2.1);
      for (let i=0;i<3;i++) piece(shoulder,cone,plate,sign*(1.27+i*.24),.54-i*1.35,-.25,1.14,2.35-i*.22,1.28,-.7,-sign*.92);
      for (let i=0;i<3;i++) piece(shoulder,oval,plate,sign*1.59,-3.93-i*.69,2.10+i*.26,1.65,.66,1.02,.12,-sign*.19);
      for (let j = -1; j <= 1; j++) piece(shoulder, cone, edge, sign * 1.5 + j * .56, -7.64, 2.6, .52, 2.05, .60, Math.PI - .35, j * .11);
    } else {
      piece(shoulder, tube, dark, 0, 0, 0, 2.1, 2.8, 2.1, 0, Math.PI / 2);
      piece(shoulder,special,plate,sign*.48,.40,0,3.62,3.02,3.92,0,-sign*.15);
      piece(shoulder,special,edge,sign*.56,.79,1.55,3.17,1.15,1.01,.02,-sign*.12);
      for(let j=0;j<3;j++) piece(shoulder,box,dark,sign*(.57+j*.38),.90,2.06,.24,.68,.14,-.02,-.41);
      piece(shoulder, tube, dark, sign * .65, -2.0, 0, 1.83, 3.4, 2.1);
      piece(shoulder, tube, edge, sign * 1.26, -2.0, .85, .43, 3, .43);
      piece(shoulder,tube,edge,sign*1.76,-3.50,.30,1.48,.69,1.48,0,Math.PI/2);
      piece(shoulder,tube,dark,sign*2.12,-3.50,.30,.85,.21,.85,0,Math.PI/2);
      target = piece(shoulder, special, skin, sign * 1.0, -4.53, .53, 2.88, 3.58, 3.22, -.11);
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
    }
    const maxHp = beast ? 42 : 49;
    return {joint: shoulder, rest: shoulder.position.clone(), target, attached: true, hp: maxHp, maxHp};
  };
  const arms = {leftArm: buildArm('leftArm', -1), rightArm: buildArm('rightArm', 1)};
  for (const sign of [-1, 1]) {
    const leg = joint(skeleton, sign * (beast ? 2.65 : 2.36), beast ? 8.05 : 8.2, -.05);
    legs.push(leg);
    if (beast) {
      piece(leg, oval, skin, sign * .15, -1.4, -.34, 4.25, 5.7, 4.5, -.22);
      piece(leg, oval, dark, sign * .37, -4.7, -.52, 3.05, 4.7, 3.35, .24);
      piece(leg, oval, plate, sign * .33, -7.15, .75, 3.8, 1.8, 5.1);
      for (let j = -1; j <= 1; j++) piece(leg, cone, edge, sign * .33 + j * .99, -7.35, 2.87, .84, 1.9, .78, 1.33, j * .17);
    } else {
      piece(leg, special, skin, 0, -1.56, 0, 2.73, 3.76, 2.75, -.11);
      piece(leg, tube, dark, 0, -3.48, .55, 2.48, 3.19, 2.48, 0, Math.PI / 2);
      piece(leg,special,edge,0,-3.43,1.69,2.58,1.98,.88,-.18);
      piece(leg,special,plate,0,-5.45,-.12,2.93,3.66,3.24,-.10);
      for(let j=0;j<3;j++) piece(leg,special,skin,sign*.16,-4.94-j*.67,1.44-j*.045,2.02-j*.17,.55,.57,-.15);
      piece(leg,tube,edge,sign*1.28,-5.59,-.53,.49,2.46,.49,-.19);
      piece(leg, special, dark, 0, -7.33, .52, 3.84, 1.7, 5.24);
      piece(leg,special,plate,0,-7.06,2.23,3.45,.95,1.63,.28);
      for (let j = 0; j < 4; j++) piece(leg, box, edge, 0, -7.65, -1.07 + j * 1.02, 3.92, .46, .39);
    }
  }
  // Keep each joint independently animated and raycastable while batching rigid parts of the same finish.
  const geometries: THREE.BufferGeometry[] = [box, oval, cone, tube, special];
  const anchors = new Set<THREE.Object3D>([core, arms.leftArm.target, arms.rightArm.target]);
  for (const parent of [skeleton, ...legs, ...tail, arms.leftArm.joint, arms.rightArm.joint]) {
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
  return {kind, skeleton, core, idleEmissive: beast ? 0x22b89e : 0xf8943a, arms, legs, tail, fragments: [], materials, geometries, textures: [grain],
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

export function animateColossus(rig: ColossusRig, dt: number, speed: number, windup: number) {
  rig.phase += dt * (1.5 + speed * .26);
  const stride = Math.min(speed / 5, 1), phase = rig.phase;
  rig.legs.forEach((leg, i) => leg.rotation.x = Math.sin(phase + i * Math.PI) * stride * .19);
  for (const [i, arm] of [rig.arms.leftArm, rig.arms.rightArm].entries()) {
    if (arm.attached) {
      arm.joint.rotation.x = Math.sin(phase + i * Math.PI) * (.055 + .18 * stride) - windup * (rig.lastAttack === 'pulse' ? .74 : -.48);
      arm.joint.rotation.z = Math.sin(phase * .75 + i * Math.PI) * .035;
    }
  }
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
  rig.fragments.forEach(f => f.pivot.removeFromParent());
  rig.fragments.length = 0;
  rig.geometries.forEach(g => g.dispose());
  rig.materials.forEach(m => m.dispose());
  rig.textures.forEach(t => t.dispose());
}
