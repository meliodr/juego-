import * as THREE from 'three';
import type { OBBCollider } from '../types';
import type { CollisionWorld } from './collision';

export interface PavementScarSave {
  colliderId: string;
  point: [number, number, number];
  radius: number;
}
interface Scar {
  data: PavementScarSave;
  support?: OBBCollider;
  mesh?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}
const LIMIT = 20;

function crackMap(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2,2);
  ctx.translate(256,256);
  let seed = 73109;
  const random = () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296);
  const dust = ctx.createRadialGradient(0,0,4,0,0,112);
  dust.addColorStop(0,'rgba(54,47,41,.50)');
  dust.addColorStop(.42,'rgba(96,86,74,.34)');
  dust.addColorStop(1,'rgba(112,103,87,0)');
  ctx.fillStyle = dust;
  ctx.fillRect(-112,-112,224,224);
  const split = (x: number, y: number, heading: number, length: number, width: number, major: boolean) => {
    const steps = major ? 17 : 7;
    const edge: number[][] = [], opposite: number[][] = [], forks: number[][] = [];
    for (let i=0; i<steps; i++) {
      const angle = heading + (random()-.5)*1.14;
      const w = width*(1-i/steps)*(.38+.42*random());
      const ox = Math.sin(angle)*w, oy = -Math.cos(angle)*w;
      edge.push([x+ox,y+oy]); opposite.push([x-ox*.74,y-oy*.74]);
      x+=Math.cos(angle)*length/steps; y+=Math.sin(angle)*length/steps;
      if (major && (i===4 || i===10)) forks.push([x,y,angle+(random()<.5?-.72:.72),length*(.13+random()*.19),w*.75]);
    }
    edge.push([x,y]); opposite.push([x,y]);
    const outline=[...edge,...opposite.reverse()];
    ctx.beginPath(); outline.forEach(([px,py],i)=>i ? ctx.lineTo(px,py) : ctx.moveTo(px,py));
    ctx.closePath(); ctx.fillStyle='rgba(36,33,32,.93)'; ctx.fill();
    ctx.beginPath(); edge.forEach(([px,py],i)=>i ? ctx.lineTo(px,py) : ctx.moveTo(px,py));
    ctx.strokeStyle='rgba(144,137,123,.46)'; ctx.lineWidth=.68; ctx.stroke();
    for (const [fx,fy,fa,fl,fw] of forks) split(fx,fy,fa,fl,fw,false);
  };
  const directions: number[] = [];
  for (let i=0; i<12; i++) {
    const a = (i + random()*.64)*Math.PI/6;
    const start = 3+random()*11;
    directions.push(a);
    split(Math.cos(a)*start,Math.sin(a)*start,a,105+random()*126,2.1+random()*3.7,true);
  }
  // Short transverse cracks separate the compressed pavement into jagged plates near the strike.
  for (let i=0; i<directions.length; i++) {
    if (random()<.19) continue;
    const a=directions[i], b=directions[(i+1)%directions.length];
    const range=18+random()*42, outer=range*(.7+random()*.5);
    const x=Math.cos(a)*range, y=Math.sin(a)*range;
    const dx=Math.cos(b)*outer-x, dy=Math.sin(b)*outer-y;
    split(x,y,Math.atan2(dy,dx),Math.hypot(dx,dy),1.25+random(),false);
  }
  for (let i=0; i<110; i++) {
    const a=random()*Math.PI*2, r=11+random()**1.7*120, x=r*Math.cos(a), y=r*Math.sin(a);
    const size=1.3+random()*4.2;
    ctx.fillStyle = random()<.45 ? 'rgba(166,156,138,.55)' : 'rgba(58,51,46,.62)';
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+size,y-size*.3); ctx.lineTo(x+size*.4,y+size*.65); ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function suitable(box: OBBCollider): boolean {
  if (!box.isSolid || (box.surface !== 'concrete' && box.surface !== 'asphalt')) return false;
  if (box.maxX-box.minX < 1.4 || box.maxZ-box.minZ < 1.4) return false;
  return box.tag === 'road' || (box.tag === 'building' && box.isClimbableRoof === true)
    || (box.tag === 'wall' && /_roof_\d+_\d+$/.test(box.id));
}

// Clip each real top triangle separately so painted asphalt follows crowned and banked ribbons.
function clip(poly: THREE.Vector3[], axis: 'x'|'z', limit: number, sign: number): THREE.Vector3[] {
  const result: THREE.Vector3[] = [];
  let prev = poly[poly.length-1];
  for (const curr of poly) {
    const a = (prev[axis]-limit)*sign, b = (curr[axis]-limit)*sign;
    if ((a >= 0) !== (b >= 0)) result.push(prev.clone().lerp(curr, a/(a-b)));
    if (b>=0) result.push(curr);
    prev=curr;
  }
  return result;
}

function scarGeometry(data: PavementScarSave, box: OBBCollider): THREE.BufferGeometry | null {
  const center = new THREE.Vector3().fromArray(data.point).sub(box.origin).applyQuaternion(box.invQuat);
  const r = data.radius;
  const corners = box.roadTop
    ? box.roadTop.map(p=>p.clone().sub(box.origin).applyQuaternion(box.invQuat))
    : [[box.minX,box.minZ],[box.minX,box.maxZ],[box.maxX,box.minZ],[box.maxX,box.maxZ]]
      .map(([x,z])=>new THREE.Vector3(x,box.maxY,z));
  const positions: number[] = [], uvs: number[] = [];
  const nearest = new THREE.Vector3();
  const faces = [[0,1,2],[1,3,2]];
  const anchored = faces.some(([a,b,c]) => new THREE.Triangle(corners[a],corners[b],corners[c])
    .closestPointToPoint(center,nearest).distanceToSquared(center) < .035**2);
  if (!anchored) return null;
  const angle = (data.point[0]*1.32 + data.point[2]*.72) % (Math.PI*2);
  const cos=Math.cos(angle), sin=Math.sin(angle);
  for (const ids of faces) {
    let poly = ids.map(i=>corners[i]);
    for (const axis of ['x','z'] as const) {
      poly=clip(poly,axis,center[axis]-r,1);
      poly=clip(poly,axis,center[axis]+r,-1);
    }
    for (let i=1; i<poly.length-1; i++) {
      for (const v of [poly[0],poly[i],poly[i+1]]) {
        const dx=v.x-center.x, dz=v.z-center.z;
        positions.push(v.x,v.y+.006,v.z);
        uvs.push(.5+(dx*cos-dz*sin)/(2*r),.5+(dx*sin+dz*cos)/(2*r));
      }
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geometry.computeVertexNormals();
  return geometry;
}

export class PavementScars {
  private readonly scars: Scar[] = [];
  private material?: THREE.MeshStandardMaterial;
  private readonly probe = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene, private readonly collision: CollisionWorld) {}

  land(point: THREE.Vector3, speed: number): boolean {
    if (!Number.isFinite(speed) || speed < 25) return false;
    const support = this.collision.getSupportBelow(point, undefined, .001, .12);
    const box = support.colliderId ? this.collision.getBoxById(support.colliderId) : undefined;
    if (!box || !suitable(box) || point.distanceToSquared(support.point) > .33**2) return false;
    const radius = THREE.MathUtils.lerp(2.6,7,THREE.MathUtils.smoothstep(speed,25,90));
    const nearby = this.scars.find(s=>s.data.colliderId === box.id &&
      this.probe.fromArray(s.data.point).distanceToSquared(support.point) < 1.1**2);
    if (nearby && radius <= nearby.data.radius + .08) return true;
    if (nearby) this.remove(nearby);
    else if (this.scars.length >= LIMIT) this.remove(this.scars[0]);
    this.scars.push({ data:{colliderId:box.id, point:support.point.toArray(), radius} });
    this.sync();
    return true;
  }

  sync(): void {
    for (const scar of this.scars) {
      const box = this.collision.getBoxById(scar.data.colliderId);
      if (!box || !suitable(box)) {
        if (scar.mesh) scar.mesh.visible = false;
        continue;
      }
      if (scar.support !== box) {
        this.disposeMesh(scar);
        scar.support = box;
        const geometry = scarGeometry(scar.data,box);
        if (!geometry) continue;
        this.material ??= new THREE.MeshStandardMaterial({ map:crackMap(), roughness:1, transparent:true,
          depthWrite:false, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1, side:THREE.DoubleSide });
        this.material.forceSinglePass = true;
        scar.mesh = new THREE.Mesh(geometry,this.material);
        scar.mesh.name = 'Pavimento fracturado';
        scar.mesh.receiveShadow = true;
        scar.mesh.renderOrder = 1;
        this.scene.add(scar.mesh);
      }
      if (!scar.mesh) continue;
      scar.mesh.position.copy(box.origin);
      scar.mesh.quaternion.copy(box.quat);
      scar.mesh.visible = true;
    }
  }

  capture(): PavementScarSave[] {
    return this.scars.map(({data})=>({...data,point:[...data.point]}));
  }

  restore(data?: PavementScarSave[]): void {
    this.clear();
    if (!Array.isArray(data)) return;
    for (const entry of data.slice(-LIMIT)) {
      if (!entry || typeof entry.colliderId !== 'string' || entry.colliderId.length > 200 ||
          !Array.isArray(entry.point) || entry.point.length !== 3 ||
          !entry.point.every(n=>Number.isFinite(n) && Math.abs(n)<10000) ||
          !Number.isFinite(entry.radius) || entry.radius < 2.59 || entry.radius > 7.01) continue;
      this.scars.push({data:{colliderId:entry.colliderId, point:[...entry.point], radius:entry.radius}});
    }
    this.sync();
  }

  clear(near?: THREE.Vector3): void {
    for (const scar of [...this.scars]) {
      if (!near || this.probe.fromArray(scar.data.point).distanceToSquared(near) <= 330**2) this.remove(scar);
    }
  }

  private disposeMesh(scar: Scar): void {
    if (scar.mesh) {
      scar.mesh.removeFromParent();
      scar.mesh.geometry.dispose();
      scar.mesh=undefined;
    }
  }

  private remove(scar: Scar): void {
    this.disposeMesh(scar);
    this.scars.splice(this.scars.indexOf(scar),1);
  }
}
