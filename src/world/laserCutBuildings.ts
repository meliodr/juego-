import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { OBBCollider, RegionId } from '../types';
import type { DestructibleSystem } from './destructibles';
import { CollisionWorld } from './collision';
import type { RegionManager } from './regionManager';
import { BuildingBreach, readBreachBounds, type BreachRecord } from './buildingBreach';

export interface UrbanCutRecord {
  id: string;
  height: number;
  axis: 'x' | 'z';
  side: -1 | 1;
  holes?: Pick<BreachRecord,'min'|'max'>[];
}
export interface CutPart {
  x: number; bottom: number; z: number; w: number; h: number; d: number; roll: number;
  material: THREE.Material; color: number; collider?: OBBCollider;
  range?: { mesh: THREE.Mesh; firstIndex: number; firstVertex: number };
}
export interface CutLot {
  id: string; regionId: RegionId; origin: THREE.Vector3; rotation: THREE.Quaternion;
  width: number; depth: number; height: number; parts: CutPart[];
}
type MovingBox = { box: OBBCollider; center: THREE.Vector3; rotation: THREE.Quaternion };
type Split = {
  lot: CutLot; cut: UrbanCutRecord; lower: THREE.Group; upper: THREE.Group;
  lowerBoxes: MovingBox[]; upperBoxes: MovingBox[];
  progress: number; distance: number; tilt: number;
  openings: BuildingBreach[];
};
type Stroke = {
  lot: CutLot; cut: UrbanCutRecord; min: number; max: number; last: number; needed: number;
  face: number; idle: number; hits: number; sweeping: boolean; glow: THREE.Mesh;
};

const Z = new THREE.Vector3(0, 0, 1);
const X = new THREE.Vector3(1, 0, 0);
const gap = .42;
const vectorArray = (v: THREE.Vector3) => v.toArray() as [number, number, number];

export class LaserCutBuildings {
  private readonly lots = new Map<string, CutLot>();
  private readonly byCollider = new Map<string, { lot: CutLot; part: CutPart }>();
  private readonly sourceParts = new WeakMap<THREE.BufferGeometry, CutPart>();
  private readonly splits = new Map<string, Split>();
  private readonly cap = new THREE.MeshStandardMaterial({ color: 0x70635a, roughness: .96, vertexColors: true });
  private readonly scar = new THREE.MeshBasicMaterial({ color: 0xff9c4b, toneMapped: false });
  private readonly glowGeometry = new THREE.BoxGeometry();
  private stroke: Stroke | null = null;

  constructor(private readonly regions: RegionManager, private readonly collision: CollisionWorld,
    private readonly structures: DestructibleSystem) {}

  get progress(): number | null {
    const s = this.stroke;
    return s ? Math.min(1, (s.max - s.min) / s.needed) : null;
  }
  get sweeping(): boolean { return this.stroke?.sweeping ?? false; }

  trackSource(geometry: THREE.BufferGeometry, part: CutPart) {
    this.sourceParts.set(geometry, part);
  }
  register(lot: CutLot) {
    this.lots.set(lot.id, lot);
    for (const part of lot.parts) if (part.collider) this.byCollider.set(part.collider.id, { lot, part });
  }
  bindBatch(mesh: THREE.Mesh, geometries: THREE.BufferGeometry[]) {
    let firstIndex = 0, firstVertex = 0;
    for (const geometry of geometries) {
      const part = this.sourceParts.get(geometry);
      if (part) part.range = { mesh, firstIndex, firstVertex };
      firstVertex += geometry.getAttribute('position').count;
      firstIndex += geometry.getIndex()!.count;
    }
  }

  private toWorld(lot: CutLot, x: number, y: number, z: number) {
    return new THREE.Vector3(x, y, z).applyQuaternion(lot.rotation).add(lot.origin);
  }
  private stopStroke() {
    if (this.stroke) this.stroke.glow.removeFromParent();
    this.stroke = null;
  }
  hit(colliderId: string | null, worldPoint: THREE.Vector3): boolean {
    const target = colliderId ? this.byCollider.get(colliderId.split('~',1)[0]) : undefined;
    if (!target || this.splits.has(target.lot.id) || !this.structures.canCutCityStructure(target.lot.id)) return false;
    const { lot, part } = target;
    const p = worldPoint.clone().sub(lot.origin).applyQuaternion(lot.rotation.clone().invert());
    if (p.y < .8 || p.y > lot.height - .8) return false;
    const onX = Math.abs(p.x - part.x) / part.w > Math.abs(p.z - part.z) / part.d;
    const axis = onX ? 'z' : 'x';
    const side = (onX ? p.x - part.x : p.z - part.z) >= 0 ? 1 : -1;
    const across = p[axis];
    const face = onX ? p.x : p.z;
    const span = Math.max(onX ? part.d : part.w, .58 * (onX ? lot.depth : lot.width));
    let stroke = this.stroke;
    if (!stroke || stroke.lot !== lot || stroke.cut.axis !== axis || stroke.cut.side !== side ||
        Math.abs(stroke.cut.height - p.y) > Math.max(1.2, Math.min(4, lot.height * .055)) ||
        Math.abs(stroke.last - across) > Math.max(5, span * .42)) {
      this.stopStroke();
      const glow = new THREE.Mesh(this.glowGeometry, this.scar);
      glow.quaternion.copy(lot.rotation);
      this.regions.getRegion(lot.regionId).group.add(glow);
      stroke = { lot, cut: { id: lot.id, height: p.y, axis, side }, min: across, max: across, last: across,
        needed: Math.max(2.5, span * .56), face, idle: 0, hits: 0, sweeping: false, glow };
      this.stroke = stroke;
    }
    stroke.min = Math.min(stroke.min, across);
    stroke.max = Math.max(stroke.max, across);
    // Give the player time to start the stroke. A steady concentrated beam then damages the structure.
    stroke.sweeping = stroke.hits < 2 || Math.abs(across-stroke.last) > Math.max(.05,span*.002);
    stroke.last = across;
    stroke.idle = 0;
    stroke.hits++;
    const middle = (stroke.min + stroke.max) / 2, width = Math.max(.27, stroke.max - stroke.min);
    const outer = stroke.face + stroke.cut.side * .13;
    stroke.glow.position.copy(this.toWorld(lot, onX ? outer : middle, stroke.cut.height, onX ? middle : outer));
    stroke.glow.scale.set(onX ? .14 : width, .14, onX ? width : .14);
    if (width >= stroke.needed && stroke.hits >= 3) {
      this.split(lot, { ...stroke.cut }, false);
      this.stopStroke();
    }
    return true;
  }

  private split(lot: CutLot, cut: UrbanCutRecord, settled: boolean) {
    const existingHoles = this.structures.getBreachShape(lot.id);
    if (existingHoles?.length) cut.holes = existingHoles;
    if (!this.structures.setCityStructureCut(lot.id,true)) return;
    const lower = new THREE.Group(), upper = new THREE.Group();
    const region = this.regions.getRegion(lot.regionId);
    const parent = lot.regionId === 'central' ? region.group : region.skyline;
    parent.add(lower, upper);
    lower.name = 'Base cortada · ' + lot.id;
    upper.name = 'Sección superior · ' + lot.id;
    lower.position.copy(lot.origin);
    lower.quaternion.copy(lot.rotation);
    const width = cut.axis === 'x' ? lot.depth : lot.width;
    const split: Split = { lot, cut, lower, upper, lowerBoxes: [], upperBoxes: [], openings: [],
      progress: settled ? 1 : 0, distance: Math.min(10, Math.max(2.8, width * .36)),
      tilt: THREE.MathUtils.degToRad(9 + Math.min(4, lot.height / 32)) };
    const groups = [new Map<THREE.Material, THREE.BufferGeometry[]>(), new Map<THREE.Material, THREE.BufferGeometry[]>()];
    function enqueue(side: number, mat: THREE.Material, geom: THREE.BufferGeometry) {
      const parts = groups[side].get(mat);
      if (parts) parts.push(geom);
      else groups[side].set(mat, [geom]);
    }
    const addPiece = (part: CutPart, index: number, above: boolean, bottom: number, top: number) => {
      if (top - bottom < .018) return;
      const h = top - bottom, mid = (top + bottom) * .5;
      const local = new THREE.Vector3(part.x, mid - (above ? cut.height : 0), part.z);
      const rotation = new THREE.Quaternion().setFromAxisAngle(Z, part.roll);
      const geom = new THREE.BoxGeometry(part.w, h, part.d);
      const uv = geom.getAttribute('uv'), range = part.range!;
      const originalUV = range.mesh.geometry.getAttribute('uv');
      const rgb = new THREE.Color(part.color), colors = new Float32Array(24 * 3);
      for (let v = 0; v < 24; v++) {
        const first = range.firstVertex + v;
        const sideFace = v < 8 || v >= 16;
        const highV = originalUV.getY(range.firstVertex + (v - v % 4));
        const lowV = originalUV.getY(range.firstVertex + (v - v % 4) + 2);
        const fraction = ((uv.getY(v) > .5 ? top : bottom) - part.bottom) / part.h;
        uv.setXY(v, originalUV.getX(first), sideFace ? lowV+(highV-lowV)*fraction : originalUV.getY(first));
        rgb.toArray(colors, v * 3);
      }
      geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geom.applyQuaternion(rotation).translate(local.x, local.y, local.z);
      enqueue(+above, part.material, geom);
      if (!part.collider) return;
      const box = CollisionWorld.makeOrientedBox({ id: lot.id + (above ? '_upper_' : '_lower_') + index,
        center: new THREE.Vector3(), quat: new THREE.Quaternion(), hx: part.w / 2, hy: h / 2, hz: part.d / 2,
        surface: part.collider.surface, isSolid: true, isClimbableRoof: true, tag: 'building' });
      (above ? split.upperBoxes : split.lowerBoxes).push({ box, center: local, rotation });
      if (bottom > part.bottom + .01 || top < part.bottom + part.h - .01) {
        // Concrete and the dark slab edge show the open cross-section on the actual cut plane.
        const cap = new THREE.BoxGeometry(part.w + .025, .055, part.d + .025);
        cap.setAttribute('color', new THREE.BufferAttribute(new Float32Array(24 * 3).fill(.85), 3));
        cap.translate(local.x, local.y + (above ? -h : h) / 2, local.z);
        enqueue(+above, this.cap, cap);
      }
    };
    lot.parts.forEach((part, i) => {
      const top = part.bottom + part.h;
      if (part.roll) {
        // Each sloping roof panel is a rigid piece; it stays attached on its own side of the cut.
        addPiece(part, i, part.bottom + part.h / 2 >= cut.height, part.bottom, top);
      } else {
        addPiece(part, i, false, part.bottom, Math.min(top, cut.height - gap / 2));
        addPiece(part, i, true, Math.max(part.bottom, cut.height + gap / 2), top);
      }
    });
    groups.forEach((materials, i) => {
      for (const [material, pieces] of materials) {
        const mesh = new THREE.Mesh(mergeGeometries(pieces)!, material);
        for (const piece of pieces) piece.dispose();
        mesh.castShadow = mesh.receiveShadow = true;
        (i ? upper : lower).add(mesh);
      }
    });
    this.splits.set(lot.id, split);
    if (Array.isArray(cut.holes)) for (const [group,parts,yOffset] of [
      [lower,split.lowerBoxes,0],[upper,split.upperBoxes,cut.height],
    ] as const) {
      const offset = new THREE.Vector3(0,-yOffset,0);
      const holes = cut.holes.slice(0,24).map(readBreachBounds).filter(box=>box!==null).map(box=>box.translate(offset));
      if (!holes.length) continue;
      for (const {box,center,rotation} of parts) {
        box.origin.copy(center).applyQuaternion(group.quaternion).add(group.position);
        box.quat.multiplyQuaternions(group.quaternion,rotation);
      }
      const breach = new BuildingBreach(group,parts.map(p=>p.box),this.structures.breachMaterial);
      for (const hole of holes) breach.add(hole);
      const inverse = group.quaternion.clone().invert();
      parts.length = 0;
      for (const box of breach.boxes.values()) parts.push({box,
        center:box.origin.clone().sub(group.position).applyQuaternion(inverse), rotation:inverse.clone().multiply(box.quat)});
      split.openings.push(breach);
    }
    this.pose(split, true);
  }

  private pose(split: Split, register = false) {
    const { lot, cut, upper, progress: t } = split;
    const smooth = t * t * (3 - 2 * t);
    const horizontal = cut.axis === 'x' ? 'z' : 'x';
    const width = cut.axis === 'x' ? lot.depth : lot.width;
    const degrees = split.tilt * smooth;
    // The heavy section slides toward the open face, tips and settles back onto the edge of its stump.
    const offset = new THREE.Vector3(0, cut.height + Math.sin(degrees) * width * .39 + Math.sin(Math.PI * t) * .9, 0);
    offset[horizontal] = split.distance * cut.side * smooth;
    upper.position.copy(offset.applyQuaternion(lot.rotation).add(lot.origin));
    upper.quaternion.copy(lot.rotation).multiply(new THREE.Quaternion().setFromAxisAngle(
      cut.axis === 'x' ? X : Z, degrees * cut.side * (cut.axis === 'x' ? -1 : 1)));
    const sync = (points: MovingBox[], group: THREE.Group) => {
      for (const { box, center, rotation } of points) {
        box.origin.copy(center).applyQuaternion(group.quaternion).add(group.position);
        box.worldCenter.copy(box.origin);
        box.quat.multiplyQuaternions(group.quaternion, rotation);
        box.invQuat.copy(box.quat).invert();
        if (register) this.regions.addStaticCollider(lot.regionId, box);
        else this.regions.syncStaticCollider(lot.regionId, box);
      }
    };
    if (register) sync(split.lowerBoxes, split.lower);
    sync(split.upperBoxes, upper);
  }
  update(dt: number) {
    if (this.stroke && (this.stroke.idle += dt) > .85) this.stopStroke();
    for (const split of this.splits.values()) {
      if (split.progress >= 1) continue;
      split.progress = Math.min(1, split.progress + dt / 1.35);
      this.pose(split);
    }
  }
  private reset(split: Split) {
    const regionId = split.lot.regionId;
    for (const part of [...split.upperBoxes, ...split.lowerBoxes]) this.regions.removeStaticCollider(regionId, part.box);
    for (const opening of split.openings) opening.dispose();
    for (const group of [split.upper, split.lower]) {
      for (const mesh of group.children) (mesh as THREE.Mesh).geometry.dispose();
      group.removeFromParent();
    }
    this.structures.setCityStructureCut(split.lot.id,false);
    this.splits.delete(split.lot.id);
  }
  restoreRegion(regionId: RegionId) {
    if (this.stroke?.lot.regionId === regionId) this.stopStroke();
    for (const split of this.splits.values()) if (split.lot.regionId === regionId) this.reset(split);
  }
  restoreBuilding(id: string) {
    if (this.stroke?.lot.id === id) this.stopStroke();
    const split = this.splits.get(id);
    if (split) this.reset(split);
  }
  restore(records: readonly UrbanCutRecord[] = []) {
    this.stopStroke();
    for (const split of this.splits.values()) this.reset(split);
    for (const cut of records) {
      const lot = this.lots.get(cut.id);
      if (!lot || this.splits.has(cut.id) || !Number.isFinite(cut.height) || cut.height < .8 ||
          cut.height > lot.height - .8 || !['x', 'z'].includes(cut.axis) || ![-1, 1].includes(cut.side)) continue;
      this.split(lot, { ...cut }, true);
    }
  }
  snapshot(): UrbanCutRecord[] { return [...this.splits.values()].map(s => ({ ...s.cut })); }
  private roofProbe(parts: MovingBox[]) {
    const tops = parts.filter(p => p.box.maxX > 1.2 && p.box.maxZ > 1.2).map(({ box }) => {
      const point = new THREE.Vector3(0, box.maxY, 0).applyQuaternion(box.quat).add(box.origin);
      return { box, point };
    }).sort((a, b) => b.point.lengthSq() - a.point.lengthSq());
    for (const { box, point } of tops) {
      const up = point.clone().normalize();
      const support = this.collision.getSupportBelow(point.clone().addScaledVector(up, .12), up, .1, .24);
      if (support.colliderId === box.id) return { point: vectorArray(point), id: box.id };
    }
    return undefined;
  }
  getStatus() {
    const s = this.stroke;
    return { active: s ? { id: s.lot.id, progress: (s.max - s.min) / s.needed, height: s.cut.height } : null,
      cuts: [...this.splits.values()].map(v => {
        const upper = this.roofProbe(v.upperBoxes), lower = this.roofProbe(v.lowerBoxes);
        return { ...v.cut, progress: v.progress, upperColliders: v.upperBoxes.length,
        lowerColliders: v.lowerBoxes.length, displacement: v.distance * v.progress,
        originalCollider: v.lot.parts.find(p => p.collider)?.collider?.id, upperCollider: v.upperBoxes[0]?.box.id,
        lowerCollider: v.lowerBoxes[0]?.box.id, upperProbe: upper?.point, upperProbeCollider: upper?.id,
        lowerProbe: lower?.point, lowerProbeCollider: lower?.id };
      }) };
  }
  getTargets() {
    return [...this.lots.values()].map(lot => {
      const part = lot.parts.find(p => p.collider && !p.roll && p.h >= 2.5)!;
      const y = part.bottom + Math.min(8, part.h * .58);
      if (part.d < lot.depth * .52) {
        // A courtyard's back wing is shallow. Traverse its broad outside wall.
        const side = Math.sign(part.z) || 1, face = part.z + side * part.d / 2;
        const end = (x: number) => vectorArray(this.toWorld(lot, part.x + x, y, face - side * .04));
        return { id: lot.id, regionId: lot.regionId, height: y, colliderId: part.collider!.id,
          start: end(-part.w * .38), end: end(part.w * .38),
          observer: vectorArray(this.toWorld(lot, part.x, y - 1.1, face + side * 5.2)) };
      }
      const x = part.x + part.w / 2;
      const end = (z: number) => vectorArray(this.toWorld(lot, x - .04, y, part.z + z));
      return { id: lot.id, regionId: lot.regionId, height: y, colliderId: part.collider!.id,
        start: end(-part.d * .38), end: end(part.d * .38),
        observer: vectorArray(this.toWorld(lot, x + 15, y - 1.1, part.z)) };
    });
  }
}
