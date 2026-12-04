import * as T from 'three';
import type { OBBCollider } from '../types';
import { CollisionWorld } from './collision';

export interface BreachRecord { id: string; min: number[]; max: number[] }
export function readBreachBounds(record: Pick<BreachRecord,'min'|'max'>): T.Box3 | null {
  if (![record?.min,record?.max].every(v => Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n)<1200))) return null;
  const box = new T.Box3(new T.Vector3().fromArray(record.min),new T.Vector3().fromArray(record.max));
  return box.isEmpty() ? null : box;
}
const axes = ['x', 'y', 'z'] as const;
const epsilon = .002;

/** Split a convex triangle against the six excavation planes, keeping its original UVs and normals. */
function cutGeometry(source: T.BufferGeometry, hole: T.Box3) {
  const names = Object.keys(source.attributes).filter(name => name !== 'position');
  names.unshift('position');
  const attributes = names.map(name => source.getAttribute(name));
  const width = attributes.reduce((sum, attr) => sum + attr.itemSize, 0);
  const buffers = attributes.map(() => [] as number[]);
  const read = (i: number) => {
    const vertex: number[] = [];
    for (const attr of attributes) for (let k = 0; k < attr.itemSize; k++) vertex.push(attr.getComponent(i, k));
    return vertex;
  };
  const emit = (vertices: number[][]) => {
    for (let j = 1; j + 1 < vertices.length; j++) for (const v of [vertices[0], vertices[j], vertices[j + 1]]) {
      let offset = 0;
      attributes.forEach((attr, a) => {
        for (let k = 0; k < attr.itemSize; k++) buffers[a].push(v[offset++]);
      });
    }
  };
  const index = source.index, position = attributes[0], count = index?.count ?? position.count;
  for (let i = 0; i < count; i += 3) {
    let polygon = [0, 1, 2].map(k => read(index ? index.getX(i + k) : i + k));
    if (axes.some((axis, a) => polygon.every(v => v[a] < hole.min[axis]) || polygon.every(v => v[a] > hole.max[axis]))) {
      emit(polygon);
      continue;
    }
    for (let side = 0; side < 6 && polygon.length; side++) {
      const a = side >> 1, axis = axes[a], sign = side % 2 ? -1 : 1;
      const plane = sign > 0 ? hole.min[axis] : hole.max[axis];
      const inside: number[][] = [], outside: number[][] = [];
      for (let j = 0; j < polygon.length; j++) {
        const p = polygon[j], q = polygon[(j + 1) % polygon.length];
        const dp = (p[a] - plane) * sign, dq = (q[a] - plane) * sign;
        (dp >= 0 ? inside : outside).push(p);
        if ((dp >= 0) === (dq >= 0)) continue;
        const t = dp / (dp - dq), v = new Array<number>(width);
        for (let k = 0; k < width; k++) v[k] = p[k] + t * (q[k] - p[k]);
        inside.push(v); outside.push(v);
      }
      emit(outside);
      polygon = inside;
    }
  }
  const result = new T.BufferGeometry();
  attributes.forEach((attr, a) => result.setAttribute(names[a], new T.Float32BufferAttribute(buffers[a], attr.itemSize)));
  return result;
}

type Remnant = { source: OBBCollider; bounds: T.Box3; id: string };

/** Geometry and physics share a building-local aperture. Only damaged lots leave the intact draw batch. */
export class BuildingBreach {
  readonly holes: T.Box3[] = [];
  readonly boxes = new Map<string, OBBCollider>();
  private readonly originals = new Map<T.Mesh, T.BufferGeometry>();
  private readonly lining: T.Mesh;
  private remnants: Remnant[];
  private readonly world = new T.Matrix4();

  constructor(private group: T.Group, colliders: OBBCollider[], liningMaterial: T.Material) {
    this.world.compose(group.position, group.quaternion, new T.Vector3(1,1,1));
    group.traverse(child => {
      if (child instanceof T.Mesh) this.originals.set(child, child.geometry);
    });
    this.remnants = colliders.map(box => ({
      source: box, id: box.id,
      bounds: new T.Box3(new T.Vector3(box.minX,box.minY,box.minZ),new T.Vector3(box.maxX,box.maxY,box.maxZ)),
    }));
    this.lining = new T.Mesh(new T.BufferGeometry(), liningMaterial);
    this.lining.castShadow = this.lining.receiveShadow = true;
    this.group.add(this.lining);
  }

  add(hole: T.Box3) {
    const next: Remnant[] = [], faces: number[] = [], uvs: number[] = [], colors: number[] = [];
    let seed = Math.imul(Math.round(hole.min.x*100),7919) ^ Math.round(hole.max.z*100);
    const random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0) / 4294967296);
    const vertex = (p:T.Vector3,tint:T.Color,u:number,v:number) => {
      faces.push(p.x,p.y,p.z); colors.push(tint.r,tint.g,tint.b); uvs.push(u,v);
    };
    const concrete = new T.Color(0xbdb3a4), aggregate = new T.Color(0xa08b75), iron = new T.Color(0x74594b);
    const inverseWorld = this.world.clone().invert();
    for (const part of this.remnants) {
      const { source, bounds } = part;
      const boxToLot = new T.Matrix4().compose(source.origin,source.quat,new T.Vector3(1,1,1)).premultiply(inverseWorld);
      const cut = hole.clone().applyMatrix4(boxToLot.clone().invert()).intersect(bounds);
      if (cut.isEmpty() || axes.some(a => cut.max[a] - cut.min[a] < epsilon)) { next.push(part); continue; }
      const core = bounds.clone();
      for (const [a, axis] of axes.entries()) {
        for (const sign of [-1, 1]) {
          const lower = sign < 0, split = lower ? cut.min[axis] : cut.max[axis];
          const thickness = lower ? split - core.min[axis] : core.max[axis] - split;
          if (thickness <= epsilon) continue;
          const slab = core.clone();
          if (lower) { slab.max[axis] = split; core.min[axis] = split; }
          else { slab.min[axis] = split; core.max[axis] = split; }
          next.push({source,bounds:slab,id:part.id + '~' + this.holes.length + axis + (lower ? '-' : '+')});
          const b = axes[(a+1)%3], c = axes[(a+2)%3];
          const corners = [[0,0],[1,0],[1,1],[0,1]].map(([u,v]) => {
            const point = new T.Vector3();
            point[axis] = split; point[b] = u ? cut.max[b] : cut.min[b]; point[c] = v ? cut.max[c] : cut.min[c];
            return point.applyMatrix4(boxToLot);
          });
          for (const i of lower ? [0,1,2,0,2,3] : [2,1,0,3,2,0]) {
            const p = corners[i];
            vertex(p,concrete,p[b]*.5,p[c]*.5);
          }
          // Chipped lips and short bars stay attached to the surviving material at the outside wall.
          for (const [edge,span] of [[b,c],[c,b]] as const) for (const outward of [-1,1]) {
            const faceAt = outward < 0 ? cut.min[edge] : cut.max[edge];
            if (Math.abs(faceAt-(outward<0 ? bounds.min[edge] : bounds.max[edge])) > epsilon) continue;
            const length = cut.max[span]-cut.min[span];
            if (length < .35) continue;
            const point = (along:number, protrusion:number, depth:number) => {
              const p = new T.Vector3();
              p[axis] = split + (lower ? 1 : -1)*protrusion;
              p[edge] = faceAt + outward*depth;
              p[span] = cut.min[span]+along;
              return p.applyMatrix4(boxToLot);
            };
            const draw = (a:T.Vector3,b:T.Vector3,c:T.Vector3,tint:T.Color) => {
              for (const p of [a,b,c]) vertex(p,tint,(p.x+p.z)*.65,p.y*.65);
            };
            const count = Math.min(48,Math.ceil(length/.31));
            let last = point(0,.06,-.045);
            for (let k=0;k<count;k++) {
              const start = length*k/count, end = length*(k+1)/count;
              const outerA = point(start,-.13,.025), outerB = point(end,-.13,.025);
              const tip = point(end,.06+.36*random(),-.04-.14*random());
              draw(outerA,outerB,tip,aggregate); draw(outerA,tip,last,concrete);
              draw(last,tip,point(start,0,-.39),aggregate);
              draw(tip,point(end,0,-.39),point(start,0,-.39),aggregate);
              if (k%5===3 && length>1.4) {
                const rod = .34+.25*random(), mid = (start+end)/2;
                draw(point(mid-.023,0,-.095),point(mid+.023,0,-.095),point(mid+.07,rod,-.15),iron);
                draw(point(mid-.023,0,-.095),point(mid+.07,rod,-.15),point(mid+.028,rod,-.15),iron);
              }
              last = tip;
            }
          }
          if (axis === 'y' && lower) {
            // Settled aggregate is part of the lining mesh and remains visible after reloading.
            const count = Math.min(58,Math.round((cut.max.x-cut.min.x)*(cut.max.z-cut.min.z)*.95));
            for (let k=0;k<count;k++) {
              const x = T.MathUtils.lerp(cut.min.x,cut.max.x,.04+.92*random());
              const z = T.MathUtils.lerp(cut.min.z,cut.max.z,.04+.92*random());
              const radius = .055+.15*random(), top = new T.Vector3(x,split+radius*.8,z).applyMatrix4(boxToLot);
              for (let edge=0;edge<4;edge++) {
                for (const angle of [edge*Math.PI/2,(edge+1)*Math.PI/2]) {
                  const p = new T.Vector3(x+radius*1.4*Math.cos(angle),split+.004,z+radius*Math.sin(angle)).applyMatrix4(boxToLot);
                  vertex(p,aggregate,p.x,p.z);
                }
                vertex(top,concrete,x,z);
              }
            }
          }
        }
      }
    }
    for (const [mesh, original] of this.originals) {
      const current = mesh.geometry;
      current.computeBoundingBox();
      if (!current.boundingBox?.intersectsBox(hole)) continue;
      mesh.geometry = cutGeometry(current,hole);
      if (current !== original) current.dispose();
    }
    const previous = this.lining.geometry;
    if (previous.getAttribute('position')) {
      const clipped = cutGeometry(previous,hole);
      for (const v of clipped.getAttribute('position').array) faces.push(v);
      for (const v of clipped.getAttribute('uv').array) uvs.push(v);
      for (const v of clipped.getAttribute('color').array) colors.push(v);
      clipped.dispose();
    }
    const lining = new T.BufferGeometry();
    lining.setAttribute('position',new T.Float32BufferAttribute(faces,3));
    lining.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
    lining.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    lining.computeVertexNormals();
    this.lining.geometry = lining;
    previous.dispose();
    this.holes.push(hole);
    this.remnants = next;
    this.boxes.clear();
    for (const {source,bounds,id} of next) {
      const center = bounds.getCenter(new T.Vector3()).applyQuaternion(source.quat).add(source.origin);
      const half = bounds.getSize(new T.Vector3()).multiplyScalar(.5);
      this.boxes.set(id, id === source.id ? source : CollisionWorld.makeOrientedBox({
        id, center, quat:source.quat, hx:half.x, hy:half.y, hz:half.z, surface:source.surface,
        isSolid:source.isSolid, isClimbableRoof:source.isClimbableRoof, tag:source.tag, regionId:source.regionId,
      }));
    }
  }

  dispose() {
    for (const [mesh,geometry] of this.originals) {
      if (mesh.geometry !== geometry) mesh.geometry.dispose();
      mesh.geometry = geometry;
    }
    this.lining.removeFromParent();
    this.lining.geometry.dispose();
  }
}
