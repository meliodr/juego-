import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionWorld } from '../world/collision';
import type { DestructibleItem } from '../world/destructibles';
import type { OBBCollider, RegionId } from '../types';

type Fitting = 'balcony' | 'canopy' | 'arcade' | 'plant' | 'skylight';
type Shape = readonly [x: number, y: number, z: number, w: number, h: number, d: number, pitch?: number];
type Attachment = { item: DestructibleItem; matrix: THREE.Matrix4; boxes: OBBCollider[]; enabled: boolean };
type FittingBatch = { entries: Attachment[]; near: THREE.InstancedMesh; far: THREE.InstancedMesh; loaded: boolean };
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

function makeFitting(kind: Fitting, distant = false) {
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
    // The shrubs and extruded arch need indices to share the instanced batch.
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
  if (kind === 'skylight') {
    // Both panes drain outwards from a raised ridge. The curb has a single collider shared by both LODs.
    solid('#857e70',0,.18,0,3.12,.36,2.06);
    for(const side of [-1,1]) {
      const pitch=side*.31;
      finish(new THREE.PlaneGeometry(2.94,1.08),'#526d72',0,.526,side*.48,-Math.PI/2+pitch);
      shapes.push([0,.50,side*.48,2.94,.052,1.08,pitch]);
      if (!distant) {
        for(const x of [-1.44,-.48,.48,1.44]) {
          box('#a3aaa3',x,.544,side*.48,.055,.065,1.09,side*.31);
        }
      }
    }
    if (!distant) {
      box('#a9aaa1',0,.694,0,3.04,.080,.09);
      for (const side of [-1,1]) box('#8f938c',0,.355,side*.98,3.06,.11,.075);
    }
  } else if (kind === 'arcade') {
    const span = 6.4, radius = 2.79, spring = 2.35, rise = 1.31;
    solid(concrete, 0, 3.98, 1.42, span, .31, 3.12);
    for (const side of [-1,1]) {
      solid('#bb9c76', side * 2.995, spring/2, 2.69, .41, spring, .56);
      if (!distant) {
        box('#d0b291',side*2.995,.15,2.69,.48,.30,.68);
        box('#dbc5a3',side*2.995,spring-.08,2.69,.49,.16,.69);
      }
    }
    const arch = new THREE.Shape();
    arch.moveTo(-span/2,3.83);
    arch.lineTo(-span/2,spring);
    arch.lineTo(-radius,spring);
    arch.absellipse(0,spring,radius,rise,Math.PI,0,true,0);
    arch.lineTo(span/2,spring);
    arch.lineTo(span/2,3.83);
    arch.closePath();
    finish(new THREE.ExtrudeGeometry(arch,{depth:.51,bevelEnabled:false,curveSegments:distant?6:12}), '#cfb497',0,0,2.435);
    if (!distant) {
      for (let i=0;i<12;i++) {
        const x=-span/2+(i+.5)*span/12;
        const bottom = spring + rise * Math.sqrt(Math.max(0,1-(x/radius)**2));
        shapes.push([x,(3.83+bottom)/2,2.69,span/12,3.83-bottom,.51]);
      }
      box('#90704f',0,3.86,2.97,span,.10,.11);
      box('#d9c7a6',0,3.61,2.98,.31,.38,.11);
    }
  } else if (distant && kind === 'balcony') {
    box(concrete, 0, 0, .69, 4.7, .17, 1.45);
    face(frontRail, 0, .58, 1.38, 4.54, 1);
    for (const side of [-1,1])
      face(sideRail, side * 2.27, .58, .74, 1.28, 1, side * Math.PI/2);
    box(wood, 0, 1.09, 1.38, 4.64, .066, .085);
  } else if (distant && kind === 'canopy') {
    face(canvasStripes, 0, -.17, .64, 3.8, 1.36, 0, -Math.PI/2 + .24);
    face(canvasStripes, 0, -.18, .64, 3.8, 1.36, 0, Math.PI/2 + .24);
    face(canvasStripes, 0, -.416, 1.29, 3.8, .16);
  } else if (distant) {
    box('#a3a6a1', 0,.55,0, 2.45,1.1,1.45);
    face(intake,0,.596,.728,2.16,.70);
    for (const x of [-.66,.65]) face(fan,x,1.105,0,.86,.86,0,-Math.PI/2);
  } else if (kind === 'balcony') {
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
  private readonly batches = new Map<RegionId, FittingBatch[]>();
  private readonly lastView = new THREE.Vector3(Infinity,Infinity,Infinity);
  private readonly position = new THREE.Vector3();
  private viewDirty = true;
  private readonly material = makeFittingMaterial();

  attach(kind: Fitting, item: DestructibleItem, yaw: number, height: number, depth: number, widthScale = 1) {
    let form = this.forms.get(kind);
    if (!form) { form = makeFitting(kind); this.forms.set(kind,form); }
    const basis = item.baseQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw));
    const origin = new THREE.Vector3(0,height,depth).applyQuaternion(basis).add(item.position);
    const matrix = new THREE.Matrix4().compose(origin,basis,new THREE.Vector3(widthScale,1,1));
    const boxes = form.shapes.map(([x,y,z,w,h,d,pitch=0], i) => {
      const id = item.colliderId + '_' + kind + '_' + i;
      const box = CollisionWorld.makeOrientedBox({id, regionId:item.regionId, center:new THREE.Vector3(x*widthScale,y,z).applyQuaternion(basis).add(origin),
        quat:pitch ? basis.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),pitch)) : basis, hx:w*widthScale/2, hy:h/2, hz:d/2, surface:(kind==='skylight' && pitch) || kind==='plant' ? 'metal' : 'concrete', tag:'wall', isSolid:true, isClimbableRoof:true});
      this.owners.set(id,{owner:item.colliderId,box});
      return box;
    });
    const key = item.regionId + '/' + kind;
    const list = this.entries.get(key) ?? [];
    const entry: Attachment = {item,matrix,boxes,enabled:false};
    list.push(entry);
    this.entries.set(key,list);
    const attachments = this.byPanel.get(item.id) ?? [];
    attachments.push(entry); this.byPanel.set(item.id,attachments);
  }

  finish(scene: THREE.Object3D, loaded: ReadonlySet<RegionId>, collision: CollisionWorld) {
    const distant = new Map<Fitting,THREE.BufferGeometry>();
    for (const [key, entries] of this.entries) {
      const [region, kind] = key.split('/') as [RegionId,Fitting];
      if (!distant.has(kind)) distant.set(kind,makeFitting(kind,true).geometry);
      const near = new THREE.InstancedMesh(this.forms.get(kind)!.geometry,this.material,entries.length);
      const far = new THREE.InstancedMesh(distant.get(kind)!,this.material,entries.length);
      near.name = 'fachadas/' + key;
      far.name = near.name + '/distante';
      near.castShadow = true;
      for (const mesh of [near,far]) {
        mesh.count=0;
        mesh.visible=false;
        mesh.receiveShadow=true;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(mesh);
      }
      const batch: FittingBatch = {entries,near,far,loaded:loaded.has(region)};
      const regionBatches = this.batches.get(region) ?? [];
      regionBatches.push(batch); this.batches.set(region,regionBatches);
    }
    for (const attachments of this.byPanel.values()) this.update(attachments[0].item,loaded.has(attachments[0].item.regionId),collision);
    this.entries.clear();
  }

  update(item: DestructibleItem, loaded: boolean, collision: CollisionWorld) {
    for (const entry of this.byPanel.get(item.id) ?? []) {
      const enabled = loaded && !item.broken;
      if (enabled === entry.enabled) continue;
      entry.enabled = enabled;
      this.viewDirty = true;
      for (const box of entry.boxes) {
        if (loaded && !item.broken) collision.addOBB(box);
        else collision.removeBoxById(box.id);
      }
    }
  }
  stream(region: RegionId, loaded: boolean) {
    for (const batch of this.batches.get(region) ?? []) {
      batch.loaded = loaded;
      if (!loaded) batch.near.visible = batch.far.visible = false;
    }
    this.viewDirty = true;
  }

  updateView(camera: THREE.Vector3) {
    if (!this.viewDirty && this.lastView.distanceToSquared(camera) < 8**2) return;
    this.lastView.copy(camera);
    this.viewDirty = false;
    for (const batches of this.batches.values()) for (const {entries,near,far,loaded} of batches) {
      if (!loaded) continue;
      near.count = far.count = 0;
      for (const entry of entries) {
        if (!entry.enabled) continue;
        const distance = this.position.setFromMatrixPosition(entry.matrix).distanceToSquared(camera);
        if (distance > 560**2) continue;
        const mesh = distance <= 90**2 ? near : far;
        mesh.setMatrixAt(mesh.count++,entry.matrix);
      }
      for (const mesh of [near,far]) {
        mesh.visible = mesh.count > 0;
        if (!mesh.visible) continue;
        mesh.computeBoundingSphere();
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0,mesh.count*16);
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }
  contact(colliderId: string | undefined, point: THREE.Vector3) {
    const fitting = colliderId && this.owners.get(colliderId);
    if (!fitting) return undefined;
    const b=fitting.box, p=point.clone().sub(b.origin).applyQuaternion(b.invQuat);
    return {owner:fitting.owner, distance:Math.hypot(Math.max(0,Math.abs(p.x)-b.maxX),Math.max(0,Math.abs(p.y)-b.maxY),Math.max(0,Math.abs(p.z)-b.maxZ))};
  }
}
