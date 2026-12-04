import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionWorld } from '../world/collision';
import type { DestructibleItem } from '../world/destructibles';
import type { OBBCollider, RegionId } from '../types';

type Fitting = 'balcony' | 'canopy' | 'plant';
type Shape = readonly [x: number, y: number, z: number, w: number, h: number, d: number];
type Attachment = { item: DestructibleItem; matrix: THREE.Matrix4; boxes: OBBCollider[]; slot: number; batch?: THREE.InstancedMesh };
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
const metal = '#374345', concrete = '#c5b395', wood = '#a87e54';

// Pixel regions of the shared 512 px fittings atlas. Gutters isolate the cutouts in mipmaps.
type Tile = readonly [x: number, y: number, w: number, h: number];
const frontRail: Tile = [20, 20, 472, 112];
const sideRail: Tile = [20, 158, 116, 112];
const fan: Tile = [156, 152, 132, 132];
const intake: Tile = [305, 158, 186, 112];
const canvasStripes: Tile = [20, 320, 468, 120];

function makeFittingMaterial() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, 16, 16);

  function paintRail([x, y, w, h]: Tile, bars: number, width: number) {
    // Corner and end posts are real steel. Thin intermediate balusters are cut out of the sheet.
    for (let i = 1; i <= bars; i++) {
      const start = x + i * w / (bars + 1) - width / 2;
      c.fillStyle = '#435050'; c.fillRect(start, y - 3, width, h + 6);
      c.fillStyle = '#788480'; c.fillRect(start, y - 3, width * .26, h + 6);
    }
  }
  paintRail(frontRail, 17, 3.5);
  paintRail(sideRail, 4, 3);

  const [fx, fy, fw, fh] = fan;
  const cx = fx + fw / 2, cy = fy + fh / 2, r = fw / 2;
  c.fillStyle = '#424b4c'; c.beginPath(); c.arc(cx, cy, r - 1, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#798483'; c.lineWidth = 2.6;
  c.beginPath(); c.arc(cx, cy, r - 4, 0, Math.PI * 2); c.stroke();
  // Fan blades and diagonal grille strips share a single circular face on each raised housing.
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    c.fillStyle = '#5d6765';
    c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r - 10, a, a + .53); c.fill();
  }
  for (let y = -43; y <= 43; y += 13) {
    const chord = Math.sqrt((r - 8) ** 2 - y * y);
    c.fillStyle = '#97a19b'; c.fillRect(cx - chord, cy + y, chord * 2, 2.7);
  }
  const [ix, iy, iw, ih] = intake;
  c.fillStyle = '#89928e'; c.fillRect(ix - 2, iy - 2, iw + 4, ih + 4);
  for (let i = 0; i < 7; i++) {
    const y = iy + 3 + i * 15;
    c.fillStyle = '#566260'; c.fillRect(ix, y, iw, 6);
    c.fillStyle = '#aab0a8'; c.fillRect(ix, y + 6, iw, 1.6);
  }

  const [sx, sy, sw, sh] = canvasStripes;
  const stripe = sw / 13;
  for (let i = 0; i < 13; i++) {
    const x = sx + stripe * i;
    c.fillStyle = i % 2 ? '#d7c29a' : '#536a65';
    c.fillRect(x, sy - 4, stripe, sh + 8);
    c.fillStyle = i % 2 ? '#c0ae89' : '#4a605c';
    c.fillRect(x + stripe - 1, sy - 4, 1, sh + 8);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, vertexColors: true, alphaTest: .36, roughness: .78, metalness: .095 });
}

function makeFitting(kind: Fitting) {
  const parts: THREE.BufferGeometry[] = [], shapes: Shape[] = [];
  // Use the white texel for painted solids. A UV tile on a face carries all its fine detail.
  function finish(shape: THREE.BufferGeometry, tint: string, x: number, y: number, z: number,
    pitch = 0, yaw = 0, tile?: Tile) {
    const uv = shape.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      if (tile) uv.setXY(i, (tile[0] + .5 + uv.getX(i) * (tile[2] - 1)) / 512,
        1 - (tile[1] + .5 + (1 - uv.getY(i)) * (tile[3] - 1)) / 512);
      else uv.setXY(i, 8 / 512, 1 - 8 / 512);
    }
    shape.rotateX(pitch).rotateY(yaw).translate(x, y, z);
    const color = new THREE.Color(tint), data = new Float32Array(shape.attributes.position.count * 3);
    for (let i = 0; i < data.length; i += 3) color.toArray(data, i);
    shape.setAttribute('color', new THREE.BufferAttribute(data, 3));
    // The faceted shrubs are the only primitive that is initially non-indexed.
    if (!shape.index) shape.setIndex(Array.from({ length: shape.attributes.position.count }, (_, i) => i));
    parts.push(shape);
  }
  function box(tint: string, x: number, y: number, z: number, w: number, h: number, d: number,
    pitch = 0, tile?: Tile) {
    finish(new THREE.BoxGeometry(w, h, d), tint, x, y, z, pitch, 0, tile);
  }
  function face(tile: Tile, x: number, y: number, z: number, w: number, h: number, yaw = 0, pitch = 0) {
    finish(new THREE.PlaneGeometry(w, h), '#ffffff', x, y, z, pitch, yaw, tile);
  }
  function solid(tint: string, ...s: Shape) { shapes.push(s); box(tint, ...s); }
  if (kind === 'balcony') {
    solid(concrete, 0, 0, .69, 4.7, .17, 1.45);
    box('#82776b', 0, -.103, .69, 4.58, .065, 1.32);
    shapes.push([0,.58,1.38,4.60,1.00,.055]);
    for (const sign of [-1, 1]) {
      face(frontRail, 0, .58, 1.38 + sign * .014, 4.54, 1, sign < 0 ? Math.PI : 0);
    }
    for (const side of [-1,1]) {
      for (const z of [.1, 1.38]) box(metal, side * 2.27, .58, z, .042, 1, .042);
      for (const sign of [-1, 1]) {
        face(sideRail, side * 2.27 + sign * .014, .58, .74, 1.28, 1, sign * Math.PI / 2);
      }
      box(wood, side*2.27, 1.09, .71, .07, .066, 1.39);
      shapes.push([side*2.27,.58,.71,.055,1,1.39]);
    }
    box(wood, 0, 1.09, 1.38, 4.64, .066, .085);
    box(metal, 0, .22, 1.38, 4.55, .044, .048);
    for (const [x, z, r] of [[1.67,.40,.23],[1.36,.57,.17]]) {
      finish(new THREE.CylinderGeometry(r, r*.73, r*1.45, 7, 1, true), '#a46951', x, .09+r*.725, z);
      finish(new THREE.IcosahedronGeometry(r*1.22, 0), '#587159', x, .09+r*2, z);
    }
  } else if (kind === 'canopy') {
    box('#ffffff', 0, -.17, .64, 3.8, .036, 1.36, .24, canvasStripes);
    box('#ffffff', 0, -.416, 1.29, 3.8, .16, .035, 0, canvasStripes);
    box(metal, 0, -.34, 1.26, 3.88, .045, .045);
    for (const x of [-1.61, 1.61]) box(metal, x,-.29,.62,.047,.049,1.33,-.12);
    shapes.push([0,-.19,.66,3.82,.29,1.27]);
  } else {
    solid('#a3a6a1', 0,.55,0, 2.45,1.1,1.45);
    box('#697576',0,.065,0,2.59,.13,1.57);
    for (const x of [-.66,.65]) {
      finish(new THREE.CylinderGeometry(.43,.43,.06,12,1,true),'#545f5e',x,1.13,0);
      face(fan,x,1.162,0,.86,.86,0,-Math.PI/2);
    }
    face(intake,0,.596,.728,2.16,.70);
  }
  const geometry = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return {geometry, shapes};
}

/** Instanced street and roof details share each supporting wall's damage and region state. */
export class FacadeFittings {
  private readonly forms = new Map<Fitting, ReturnType<typeof makeFitting>>();
  private readonly entries = new Map<string, Attachment[]>();
  private readonly owners = new Map<string, { owner: string; box: OBBCollider }>();
  private readonly byPanel = new Map<string, Attachment[]>();
  private readonly batches = new Map<RegionId, THREE.InstancedMesh[]>();
  private readonly material = makeFittingMaterial();

  attach(kind: Fitting, item: DestructibleItem, yaw: number, height: number, depth: number, widthScale = 1) {
    let form = this.forms.get(kind);
    if (!form) { form = makeFitting(kind); this.forms.set(kind,form); }
    const basis = item.baseQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw));
    const origin = new THREE.Vector3(0,height,depth).applyQuaternion(basis).add(item.position);
    const matrix = new THREE.Matrix4().compose(origin,basis,new THREE.Vector3(widthScale,1,1));
    const boxes = form.shapes.map(([x,y,z,w,h,d], i) => {
      const id = item.colliderId + '_' + kind + '_' + i;
      const box = CollisionWorld.makeOrientedBox({id, regionId:item.regionId, center:new THREE.Vector3(x*widthScale,y,z).applyQuaternion(basis).add(origin),
        quat:basis, hx:w*widthScale/2, hy:h/2, hz:d/2, surface:kind==='plant'?'metal':'concrete', tag:'wall', isSolid:true, isClimbableRoof:true});
      this.owners.set(id,{owner:item.colliderId,box});
      return box;
    });
    const key = item.regionId + '/' + kind;
    const list = this.entries.get(key) ?? [];
    const entry: Attachment = {item,matrix,boxes,slot:list.length};
    list.push(entry);
    this.entries.set(key,list);
    const attachments = this.byPanel.get(item.id) ?? [];
    attachments.push(entry); this.byPanel.set(item.id,attachments);
  }

  finish(scene: THREE.Object3D, loaded: ReadonlySet<RegionId>, collision: CollisionWorld) {
    for (const [key, entries] of this.entries) {
      const [region, kind] = key.split('/') as [RegionId,Fitting];
      const batch = new THREE.InstancedMesh(this.forms.get(kind)!.geometry,this.material,entries.length);
      batch.name = 'fachadas/' + key;
      batch.castShadow = batch.receiveShadow = true;
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (const entry of entries) {
        entry.batch = batch;
        batch.setMatrixAt(entry.slot,entry.matrix);
      }
      batch.computeBoundingSphere();
      for (const entry of entries) this.update(entry.item,loaded.has(region),collision);
      batch.visible = loaded.has(region);
      scene.add(batch);
      const regionBatches = this.batches.get(region) ?? [];
      regionBatches.push(batch); this.batches.set(region,regionBatches);
    }
    this.entries.clear();
  }

  update(item: DestructibleItem, loaded: boolean, collision: CollisionWorld) {
    for (const entry of this.byPanel.get(item.id) ?? []) {
      if (!entry.batch) continue;
      entry.batch.setMatrixAt(entry.slot,item.broken ? hidden : entry.matrix);
      entry.batch.instanceMatrix.needsUpdate = true;
      for (const box of entry.boxes) {
        if (loaded && !item.broken) collision.addOBB(box);
        else collision.removeBoxById(box.id);
      }
    }
  }
  stream(region: RegionId, loaded: boolean) {
    for (const batch of this.batches.get(region) ?? []) batch.visible=loaded;
  }
  contact(colliderId: string | undefined, point: THREE.Vector3) {
    const fitting = colliderId && this.owners.get(colliderId);
    if (!fitting) return undefined;
    const b=fitting.box, p=point.clone().sub(b.origin).applyQuaternion(b.invQuat);
    return {owner:fitting.owner, distance:Math.hypot(Math.max(0,Math.abs(p.x)-b.maxX),Math.max(0,Math.abs(p.y)-b.maxY),Math.max(0,Math.abs(p.z)-b.maxZ))};
  }
}
