import * as T from 'three';
import type { OBBCollider, RegionId } from '../types';
import { CollisionWorld } from './collision';
import type { DestructibleItem } from './destructibles';
import { furnishShop, shopNames, shopRadioPosition, shopRoomMaterial } from '../graphics/shopRoom';
import type { FrontageStyle } from '../graphics/frontage';

type Use = 'lobby' | 'office' | 'warehouse';
type Box = { x: number; y: number; z: number; w: number; h: number; d: number };
type Template = { geometry: T.BufferGeometry; solids: Box[] };
type Room = {
  id: string; region: RegionId; parent: T.Group; origin: T.Vector3; inverse: T.Quaternion;
  x: number; y: number; width: number; depth: number; height: number; use: Use; style: number;
  windows: DestructibleItem[]; mesh?: T.Mesh; boxes?: OBBCollider[]; collidable: boolean;
  shop?: {style:FrontageStyle;floor:DestructibleItem;ceiling:DestructibleItem;finishes:()=>number;entry:T.Vector3;radio:T.Vector3;finish?:number};
};
const cube = new T.BoxGeometry();
const pot = new T.CylinderGeometry(.52, .40, 1, 10);
const foliage = new T.IcosahedronGeometry(.55, 1);
const walnut = 0xa16c48, brass = 0xc8a56a, stone = 0xd9d2bf, frame = 0x394a4b;
const palettes = [0x396667, 0x45627a, 0x9b5942];

/** A single atlas for floor finishes, the directory, framed prints and workshop labels. */
function roomMaterial(): T.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
  let seed = 891;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let tile = 1; tile <= 3; tile++) {
    const ox = tile * 256;
    g.fillStyle = ['','#eadbca','#e4e4dd','#bfc3ba'][tile]; g.fillRect(ox, 0, 256, 256);
    for (let i = 0; i < 2500; i++) {
      const u = rand() * 256, v = rand() * 256;
      g.fillStyle = rand() > .5 ? 'rgba(255,250,230,.22)' : 'rgba(45,38,28,.13)';
      g.fillRect(ox + u, v, Math.min(256 - u, tile === 1 ? 2 + rand() * 38 : 1.6), tile === 3 ? 2.5 : 1);
    }
    if (tile === 2) {
      g.fillStyle = 'rgba(62,60,52,.28)';
      for (let n = 0; n < 256; n += 32) { g.fillRect(ox + n, 0, 1, 256); g.fillRect(ox, n, 256, 1); }
    }
  }
  [['RECEPCIÓN', 'ACCESO   /   SALAS', '#344e4a'], ['ESTUDIO', 'REUNIONES   /   ARCHIVO', '#38495c'],
    ['MUELLE  OESTE', 'EXPEDICIONES    01—04', '#655b45']].forEach(([title, sub, bg], i) => {
    const ox = 256 * i;
    g.fillStyle = bg; g.fillRect(ox, 256, 256, 256);
    g.fillStyle = '#c6a86a'; g.fillRect(ox + 20, 286, 45, 5);
    g.fillStyle = '#faf4df'; g.font = 'bold 46px sans-serif'; g.fillText(title, ox + 15, 371, 216);
    g.font = '23px sans-serif'; g.fillText(sub, ox + 15, 418, 216);
    g.fillStyle = '#c6a86a'; g.fillRect(ox + 17, 443, 222, 2);
  });
  g.fillStyle = '#d9c8a8'; g.fillRect(768, 256, 256, 256);
  g.fillStyle = '#b76345'; g.beginPath(); g.arc(928, 338, 44, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#487072'; g.beginPath(); g.moveTo(768, 454); g.lineTo(872, 348); g.lineTo(962, 447); g.lineTo(1024, 402); g.lineTo(1024, 512); g.lineTo(768, 512); g.fill();
  const map = new T.CanvasTexture(c); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 4;
  const material = new T.MeshStandardMaterial({ map, vertexColors: true, roughness: .83, metalness: .06 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float roomGlow; varying float vRoomGlow;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoomGlow = roomGlow;');
    shader.fragmentShader = 'varying float vRoomGlow;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vRoomGlow;');
  };
  return material;
}

export class Furnishings {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];
  private glow: number[] = [];
  private indices: number[] = [];
  readonly solids: Box[] = [];
  private color = new T.Color();

  floor(width: number, depth: number, industrial: boolean): void {
    // Sample contact shading around the actual layout, keeping grout at human scale.
    const nx = Math.ceil(width / 1.4), nz = Math.ceil(depth / 1.4);
    const base = new T.Color(industrial ? 0xa3a49b : 0xe0d7c3);
    for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) {
      const first = this.positions.length / 3;
      for (const [u, v] of [[0, 0], [0, 1], [1, 1], [1, 0]]) {
        const x = ((ix + u) / nx - .5) * width, z = ((iz + v) / nz - .5) * depth;
        let distance = Math.min(width / 2 - Math.abs(x), depth / 2 - Math.abs(z)) + .4;
        for (const box of this.solids) {
          if (box.y - box.h / 2 > .65) continue;
          distance = Math.min(distance, Math.hypot(Math.max(0, Math.abs(x - box.x) - box.w / 2),
            Math.max(0, Math.abs(z - box.z) - box.d / 2)));
        }
        const shade = .68 + .32 * Math.min(1, distance / 2.1);
        this.positions.push(x, .020, z); this.normals.push(0, 1, 0);
        this.colors.push(base.r * shade, base.g * shade, base.b * shade);
        this.glow.push(.18);
        this.uvs.push((2 + .015 + ((ix % 4 + u) / 4) * .97) / 4, (1.015 + ((iz % 4 + v) / 4) * .97) / 2);
      }
      this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  }

  part(x: number, bottom: number, z: number, w: number, h: number, d: number,
    color: number, tile = 0, solid = false, shape = cube as T.BufferGeometry, light = .22): void {
    const attr = shape.getAttribute('position'), norm = shape.getAttribute('normal'), uv = shape.getAttribute('uv');
    const first = this.positions.length / 3;
    this.color.setHex(color);
    for (let i = 0; i < attr.count; i++) {
      const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i);
      const shade = .85 + ny * .11 + nx * .035 + nz * .025 + attr.getY(i) * .055;
      this.positions.push(x + attr.getX(i) * w, bottom + (.5 + attr.getY(i)) * h, z + attr.getZ(i) * d);
      const length = Math.hypot(nx / w, ny / h, nz / d) || 1;
      this.normals.push(nx / (w * length), ny / (h * length), nz / (d * length));
      this.colors.push(this.color.r * shade, this.color.g * shade, this.color.b * shade);
      this.uvs.push(((tile % 4) + .015 + uv.getX(i) * .97) / 4, ((tile < 4 ? 1 : 0) + .015 + uv.getY(i) * .97) / 2);
      this.glow.push(light);
    }
    if (shape.index) for (const vertex of shape.index.array) this.indices.push(first + vertex);
    else for (let i = 0; i < attr.count; i++) this.indices.push(first + i);
    if (solid) this.solids.push({ x, y: bottom + h / 2, z, w, h, d });
  }

  plant(x: number, z: number): void {
    this.part(x, .035, z, .62, .60, .62, 0xa68161, 0, false, pot);
    this.part(x, .55, z, .085, 1.2, .085, 0x74583a);
    for (let i = 0; i < 5; i++) {
      const angle = i * 2.4;
      this.part(x + Math.sin(angle) * .26, 1.02 + i * .12, z + Math.cos(angle) * .28,
        .63, .45 + i * .035, .58, i % 2 ? 0x62805b : 0x365f4a, 0, false, foliage);
    }
  }

  chair(x: number, z: number, side: number, color: number): void {
    this.part(x, .035, z, .38, .43, .43, frame);
    this.part(x, .46, z, .60, .13, .6, color);
    this.part(x, .57, z + side * .26, .59, .50, .10, color);
    this.solids.push({ x, y: .51, z, w: .60, h: 1.02, d: .60 });
  }

  sofa(x: number, z: number, width: number, color: number): void {
    this.part(x, .04, z, width - .22, .19, .84, frame);
    this.part(x, .22, z, width, .28, 1.05, color, 3, true);
    this.part(x, .46, z + .42, width, .53, .24, color, 3);
    for (const side of [-1, 1]) this.part(x + side * (width / 2 - .12), .45, z, .24, .30, .94, color, 3);
    for (let j = -1; j <= 1; j++) this.part(x + j * (width - .55) / 3, .50, z - .11, (width - .6) / 3, .11, .65, color, 3);
  }

  shelf(x: number, z: number, width: number, cargo = false): void {
    for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
      this.part(x + dx * (width / 2 - .05), .035, z + dz * .32, .09, 2.82, .09, frame);
    }
    for (let tier = 0; tier < 4; tier++) {
      const y = .14 + tier * .69;
      this.part(x, y, z, width, .085, .8, cargo ? 0xc0833e : walnut, cargo ? 0 : 1);
      const n = cargo ? 3 : 8;
      for (let i = 0; i < n; i++) {
        const dx = width * ((i + .5) / n - .5);
        const hue = cargo ? [0xb89d73, 0xa78960, 0x87999a] : [0x697b72, 0xc7aaa0, 0xa38a5c, 0x667b8a];
        const bh = cargo ? .45 : .33 + ((i + tier) % 3) * .08;
        this.part(x + dx, y + .085, z, width / n * .82, bh, cargo ? .65 : .42, hue[(i + tier) % hue.length]);
        if (cargo) this.part(x + dx, y + .20, z + .33, width / n * .31, .12, .016, stone);
      }
    }
    this.solids.push({ x, y: 1.42, z, w: width, h: 2.84, d: .8 });
  }

  finish(): Template {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('roomGlow', new T.Float32BufferAttribute(this.glow, 1));
    geometry.setIndex(this.indices); geometry.computeBoundingSphere();
    return { geometry, solids: this.solids };
  }
}

function furnish(use: Use, w: number, d: number, h: number, style: number): Template {
  const f = new Furnishings(), accent = palettes[style % 3], sign = style % 2 ? -1 : 1;
  const offset = use === 'lobby' ? .215 : .27;
  const left = -sign * w * offset, right = sign * w * offset, back = -d * .28;
  f.part(0, h - .07, 0, w - .5, .065, d - .5, 0xe8e4d6);
  // Fittings and warm reflected light share the opaque room draw.
  for (const side of [-1, 1]) for (const end of [-1, 1]) {
    const x = side * w * .27, z = end * d * .24;
    f.part(x, h - .16, z, w * .19, .10, .32, frame);
    f.part(x, h - .18, z, w * .185, .04, .24, 0xffdfae, 0, false, cube, 2.7);
  }
  if (use === 'warehouse') {
    for (const side of [-1, 1]) {
      for (const z of [-d * .29, 0, d * .28]) f.shelf(side * w * .29, z, w * .24, true);
      f.part(side * 2.25, .022, 0, .12, .012, d - .75, 0xd4ab52);
    }
    f.part(w * .32, 2.95, back - .35, 3.5, .80, .08, 0xffffff, 6, false, cube, .40);
    f.floor(w - .5, d - .5, true);
    return f.finish();
  }
  const wallH = Math.min(h - .16, use === 'lobby' ? 4.68 : 3.65);
  for (const side of [-1, 1]) f.part(side * 1.8, .021, 0, .05, .01, d - .70, brass);
  if (h > 5.5) {
    if (use === 'lobby') {
      const hoodY = wallH + .1;
      const span = Math.min(w * .36, 8.4);
      for (const side of [-1, 1]) {
        f.part(left + side * (span / 2 - .35), hoodY + .12, back + 2.7, .035, h - hoodY - .2, .035, frame);
      }
      for (let slat = 0; slat < 9; slat++) {
        f.part(left + (slat / 8 - .5) * span, hoodY, back + 2.15, span / 15, .13, 4.5, walnut, 1);
      }
    }
    for (let i = 0; i < 3; i++) {
      const x = right + (i - 1) * .96, z = d * .085 + (i % 2) * .38;
      const low = Math.min(h - 1.0, 3.6 + i * .42);
      f.part(x, low + .2, z, .032, h - low - .25, .032, frame);
      f.part(x, low, z, .80, .23, .80, brass, 0, false, pot);
      f.part(x, low - .024, z, .66, .036, .66, 0xffdea5, 0, false, pot, 2.8);
    }
  }
  const panelW = Math.min(w * .35, 8.2);
  // A transverse backing and a perpendicular return create a real open-sided room at each end of the aisle.
  f.part(left, .022, back, panelW, wallH, .18, stone, 0, true);
  f.part(left - sign * (panelW / 2 - .1), .022, back + d * .10, .18, wallH, d * .20, 0xc9c6b5, 0, true);
  f.part(left, .10, back + .106, panelW - .1, wallH - .24, .055, walnut, 1);
  for (let i = 0; i < 7; i++) f.part(left + (i - 3) * panelW / 7, .16, back + .151, .038, wallH - .35, .04, 0x655345);
  f.part(left, wallH * .44, back + .186, panelW * .55, wallH * .38, .065, brass);
  f.part(left, wallH * .44 + .04, back + .225, panelW * .55 - .08, wallH * .38 - .08, .018, 0xffffff,
    use === 'lobby' ? 4 : 5, false, cube, .55);
  // The opposite suite has a full-height door in the partition opening, with a lintel above it.
  const suiteW = Math.min(w * .34, 7.5), door = Math.min(2.2, suiteW * .38);
  const leaf = (suiteW - door) / 2;
  for (const side of [-1, 1]) f.part(right + side * (leaf + door) / 2, .022, back, leaf, wallH, .19, stone, 0, true);
  f.part(right, 2.34, back, door, wallH - 2.34, .19, stone, 0, true);
  f.part(right, .022, d * .035, suiteW, .022, Math.min(6, d * .43), 0x738881, 3);
  for (const edge of [-1, 1]) {
    f.part(right + edge * (suiteW / 2 - .17), .046, d * .035, .09, .008, Math.min(6, d * .43) - .24, stone);
  }
  const seatWidth = Math.min(3.05, suiteW * .65);
  if (use === 'lobby' || style % 3 === 0) {
    f.sofa(right, d * .12, seatWidth, accent);
    f.part(right, .06, d * .12 - 1.57, 1.54, .39, .62, walnut, 1, true);
    f.part(right, .45, d * .12 - 1.57, 1.75, .075, .80, stone, 2);
    f.part(right - .34, .53, d * .12 - 1.59, .39, .065, .25, accent);
    const deskW = Math.min(4.0, panelW * .70);
    f.part(left, .035, back + 2.1, deskW, .99, .91, walnut, 1, true);
    f.part(left, 1.02, back + 2.1, deskW + .14, .11, 1.04, stone, 2);
    f.part(left, 1.13, back + 2.02, .08, .16, .12, frame);
    f.part(left, 1.28, back + 2.02, .68, .38, .075, frame);
    f.plant(left + sign * (deskW * .65), back + 2);
  } else {
    const tableW = Math.min(3.9, suiteW * .69);
    f.part(right, .04, .4, tableW - .5, .79, .60, frame, 0, true);
    f.part(right, .83, .4, tableW, .10, 1.12, walnut, 1);
    for (const side of [-1, 1]) for (const seat of [-1, 1]) f.chair(right + seat * tableW * .28, .4 + side * .91, side, accent);
    f.shelf(left, back + 1.55, panelW * .65);
    f.part(right, .94, .4, .58, .045, .34, 0xacbec1);
    f.part(right, .975, .27, .58, .36, .045, 0x435c63);
  }
  f.plant(right + sign * (suiteW / 2 - .4), d * .24);
  const pictureX = right + (leaf + door) / 2;
  f.part(pictureX, 1.04, back + .106, leaf * .72, 1.18, .06, frame);
  f.part(pictureX, 1.10, back + .141, leaf * .72 - .1, 1.06, .024, 0xffffff, 7);
  f.floor(w - .5, d - .5, false);
  return f.finish();
}

export class BuildingInteriors {
  private readonly rooms: Room[] = [];
  private readonly templates = new Map<string, Template>();
  private readonly material = roomMaterial();
  private readonly shopMaterials=new Map<FrontageStyle,T.MeshStandardMaterial>();
  private readonly audibleShops=new Set<NonNullable<Room['shop']>>();
  private readonly local = new T.Vector3();

  constructor(private readonly collision: CollisionWorld) {}

  addShop(id:string,region:RegionId,parent:T.Group,style:FrontageStyle,width:number,depth:number,
    layout:number,floor:DestructibleItem,ceiling:DestructibleItem,finishes:()=>number,glass:DestructibleItem[]):void {
    const entry=new T.Vector3(0,.05,depth/2).applyQuaternion(parent.quaternion).add(parent.position);
    const radio=shopRadioPosition(width,depth,layout%3).applyQuaternion(parent.quaternion).add(parent.position);
    this.rooms.push({id,region,parent,origin:parent.position.clone(),inverse:parent.quaternion.clone().invert(),
      x:0,y:0,width,depth,height:3.38,use:'lobby',style:layout%3,windows:glass,collidable:false,shop:{style,floor,ceiling,finishes,entry,radio}});
  }

  /** Returned world-space coordinates belong to the shop. Callers can copy them into an audio node. */
  radioNear(position:T.Vector3):T.Vector3|null {
    let distanceSq=15*15, nearest:T.Vector3|null=null;
    for(const shop of this.audibleShops){
      if(shop.floor.broken)continue;
      const d=position.distanceToSquared(shop.radio);
      if(d<=distanceSq){distanceSq=d;nearest=shop.radio;}
    }
    return nearest;
  }

  add(id: string, region: RegionId, parent: T.Group, use: Use, x: number, y: number, width: number, depth: number,
    height: number, style: number, windows: DestructibleItem[] = []): void {
    this.rooms.push({ id, region, parent, origin: parent.position.clone(), inverse: parent.quaternion.clone().invert(),
      use, x, y, width, depth, height, style: style % 3, windows, collidable: false });
  }

  update(player: T.Vector3): void {
    for (const r of this.rooms) {
      const loaded=r.parent.visible && r.parent.parent?.visible!==false;
      const alive = loaded && !r.shop?.floor.broken && r.parent.position.distanceToSquared(r.origin) < .0001;
      let visible = false, solid = false;
      if (alive) {
        this.local.copy(player).sub(r.origin).applyQuaternion(r.inverse);
        const dx = Math.abs(this.local.x - r.x) - r.width / 2;
        const dz = Math.abs(this.local.z) - r.depth / 2;
        const dy = Math.abs(this.local.y - r.y - r.height / 2) - r.height / 2;
        solid = dx < 5 && dz < 5 && dy < 3;
        visible = dx < 80 && dz < 80 && dy < 28 &&
          (r.use !== 'office' || (dx < 0 && dz < 0 && dy < .5) || r.windows.some(window => window.broken));
      }
      if(r.shop) {
        const nearGlass=loaded && player.distanceToSquared(r.origin)<105**2;
        for(const pane of r.windows) pane.mesh.visible=nearGlass && !pane.broken;
      }
      const nearDetail=r.shop && player.distanceToSquared(r.origin)<((r.shop.finish??0)&16 ? 38 : 32)**2;
      const finish=r.shop && visible ? (r.shop.ceiling.broken?0:1)+r.shop.finishes()+(nearDetail?16:0) : 0;
      if ((visible || solid) && (!r.mesh || (r.shop && r.shop.finish!==finish))) {
        if(r.shop)r.shop.finish=finish;
        const key = [r.shop?.style??r.use, r.width, r.depth, r.height.toFixed(3), r.style,finish].join('/');
        let template = this.templates.get(key);
        if (!template) {
          template = r.shop ? furnishShop(new Furnishings(),r.shop.style,r.width,r.depth,r.height,r.style,finish)
            : furnish(r.use, r.width, r.depth, r.height, r.style);
          this.templates.set(key, template);
        }
        let material=this.material;
        if(r.shop){
          if(!this.shopMaterials.has(r.shop.style))this.shopMaterials.set(r.shop.style,shopRoomMaterial(this.material,r.shop.style));
          material=this.shopMaterials.get(r.shop.style)!;
        }
        if(r.mesh){
          r.mesh.geometry=template.geometry;
        } else {
          r.mesh = new T.Mesh(template.geometry, material);
          r.mesh.name = r.id; r.mesh.receiveShadow = true;
          r.mesh.position.set(r.x, r.y, 0);
          r.parent.add(r.mesh);
        }
        r.boxes ??= template.solids.map((s, i) => CollisionWorld.makeOrientedBox({
          id: `${r.id}_${i}`, center: new T.Vector3(s.x + r.x, s.y + r.y, s.z).applyQuaternion(r.parent.quaternion).add(r.origin),
          quat: r.parent.quaternion, hx: s.w / 2, hy: s.h / 2, hz: s.d / 2, isSolid: true, isClimbableRoof: true,
          surface: 'wood', tag: 'building', regionId: r.region,
        }));
      }
      if (r.mesh) {
        if(r.shop){
          if(visible)this.audibleShops.add(r.shop);else this.audibleShops.delete(r.shop);
        }
        r.mesh.visible = visible;
      }
      if (solid === r.collidable) continue;
      for (const box of r.boxes!) {
        if (solid) this.collision.addOBB(box);
        else this.collision.removeBoxById(box.id);
      }
      r.collidable = solid;
    }
  }

  snapshot() {
    return { total: this.rooms.length, templates: this.templates.size, visible: this.rooms.filter(r => r.mesh?.visible).map(r => r.id),
      colliders: this.rooms.reduce((n, r) => n + (r.collidable ? r.boxes!.length : 0), 0),
      comercios:this.rooms.filter(r=>r.shop).map(r=>({id:r.id,nombre:shopNames[r.shop!.style],region:r.region,entry:r.shop!.entry.toArray(),
        normal:new T.Vector3(0,0,1).applyQuaternion(r.parent.quaternion).toArray(),visible:r.mesh?.visible??false,colliders:r.collidable?r.boxes?.length:0})) };
  }
}
