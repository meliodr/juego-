import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CityBlockBatch } from '../graphics/cityBlockBatch';
import type { DestructibleSystem } from './destructibles';
import type { OBBCollider, CityId } from '../types';
import { makeFacade } from '../graphics/cityFacade';
import { getProceduralTextures } from '../graphics/textures';
import { CollisionWorld } from './collision';
import { LaserCutBuildings, type CutPart } from './laserCutBuildings';
import { buildUrbanPlaces, makeCourtyardMaterial, makeUrbanSignMaterial, signUV } from './urbanPlaces';
import { footprintGround, placeOnSphere } from './planet';
import type { TangentFrame } from './planet';
import type { RegionManager } from './regionManager';
import { clearTerrainUnderPaving, getHighwayProfiles, makeHighwayCollider, makeHighwayGeometry } from './roads';
import type { HighwayProfile } from './roads';

export const EXPANSION_CITY_IDS = ['costa_ambar', 'altos_de_lumbre', 'villa_olivar', 'nova_austral'] as const;
type NewCity = typeof EXPANSION_CITY_IDS[number];
type Style = 'coast' | 'terraces' | 'courtyard' | 'terminal';
const styles: Record<NewCity, Style> = {
  costa_ambar: 'coast', altos_de_lumbre: 'terraces', villa_olivar: 'courtyard', nova_austral: 'terminal',
};
const landmarks: Record<Style, string> = {
  coast: 'Faro de Ámbar', terraces: 'Torre de Lumbre', courtyard: 'Casa del Olivar', terminal: 'Terminal Austral',
};

export interface UrbanBuilding {
  id: string;
  name?: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  roof: { position: [number, number, number]; colliderId: string };
}
export interface UrbanExpansionReport {
  regionId: CityId;
  buildings: UrbanBuilding[];
  drawCalls: number;
}

function wallTexture(style: 'plaster' | 'metal') {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 384;
  const c = canvas.getContext('2d')!;
  c.scale(2,2);
  c.fillStyle = style === 'plaster' ? '#f4e7cc' : '#c6d2d2';
  c.fillRect(0, 0, 384, 192);
  let noise=307;
  const random=()=>((noise=(Math.imul(noise,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<4600;i++) {
    c.fillStyle=i%2?'rgba(91,80,65,.065)':'rgba(255,249,236,.11)';
    c.fillRect(random()*384,random()*192,random()*2.2+.5,1);
  }
  for (let row = 0; row < 2; row++) {
    const y = row * 96;
    c.fillStyle = style === 'plaster' ? '#d4c6b2' : '#879599';
    c.fillRect(0, y + 91, 384, 4);
    for (let col = 0; col < 4; col++) {
      const x = col * 96;
      if (style === 'metal') {
        for (let rib = 0; rib < 96; rib += 8) {
          c.fillStyle = '#97a5a8'; c.fillRect(x + rib, y, 2, 91);
          c.fillStyle = '#e9eeee'; c.fillRect(x + rib + 2, y, 1, 91);
        }
      }
      const winY = y + (style === 'plaster' ? 18 : 14);
      const h = style === 'plaster' ? 51 : 28;
      const reveal = c.createLinearGradient(0,winY+1,0,winY+h+13);
      reveal.addColorStop(0,'rgba(65,51,45,.31)');reveal.addColorStop(.84,'rgba(76,64,50,.22)');
      reveal.addColorStop(1,'rgba(70,63,58,0)');
      c.fillStyle=reveal;c.fillRect(x+19.5,winY-2,60,h+16);
      c.fillStyle = '#eddfc6'; c.fillRect(x + 18, winY - 4, 60, h + 9);
      c.fillStyle = '#354744'; c.fillRect(x + 22, winY, 52, h);
      const pane = c.createLinearGradient(0, winY, 0, winY + h);
      pane.addColorStop(0, '#a3babb'); pane.addColorStop(.53, '#658086'); pane.addColorStop(1, '#3a5057');
      c.fillStyle = pane; c.fillRect(x + 25, winY + 3, 46, h - 6);
      // Recessed glazing keeps the reveals and the room behind it readable at street distance.
      const revealShadow=c.createLinearGradient(x+24,0,x+36,0);
      revealShadow.addColorStop(0,'rgba(14,26,29,.64)');revealShadow.addColorStop(1,'rgba(22,30,30,0)');
      c.fillStyle=revealShadow;c.fillRect(x+24.5,winY+2,13,h-4);
      if ((col+row*2)%3!==1) {
        c.fillStyle=(row+col)%2?'rgba(84,76,62,.64)':'rgba(231,216,184,.57)';
        c.beginPath();c.moveTo(x+50,winY+3);c.lineTo(x+69,winY+3);
        c.lineTo(x+69,winY+h-3);c.lineTo(x+63,winY+h-3);c.closePath();c.fill();
        c.fillStyle='rgba(56,51,43,.26)';c.fillRect(x+65,winY+4,1,h-8);
      }
      c.fillStyle = '#465957'; c.fillRect(x + 46, winY, 3, h);
      c.fillStyle = '#b7b8a2'; c.fillRect(x+24,winY+5,45,2);
      c.fillStyle = '#667071'; c.fillRect(x+24,winY+h*.59,48,2);
      c.fillStyle = '#b6a68d'; c.fillRect(x+16,winY+h+4,64,3);
      if(style==='plaster' && (row+col)%3===1) {
        c.fillStyle='#b9ae95'; c.fillRect(x+24,winY+3,21,12);
        c.fillStyle='#8f8978'; c.fillRect(x+24,winY+13,21,1);
      }
      if (style === 'plaster' && (row + col) % 3 !== 1) {
        c.fillStyle = '#768879'; c.fillRect(x + 10, winY + 2, 10, h - 3);
        c.fillRect(x + 76, winY + 2, 10, h - 3);
        for (let slat = 6; slat < h; slat += 7) {
          c.fillStyle = '#52665a'; c.fillRect(x + 10, winY + slat, 10, 2); c.fillRect(x + 76, winY + slat, 10, 2);
        }
      }
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: .84 });
}

function projected(frame: TangentFrame, x: number, z: number, height: number) {
  const point = new THREE.Vector3();
  placeOnSphere(frame, x, height, z, point);
  return point;
}

/** Cut each ribbon at junctions so road paint, cross streets and sidewalks own separate surfaces. */
function buildStreets(id: NewCity | 'central', regions: RegionManager, asphalt: THREE.Material, junction: THREE.Material,
  sidewalk: THREE.Material, batch: (material: THREE.Material, geom: THREE.BufferGeometry) => void) {
  const frame = regions.getRegion(id).def.frame;
  const axes = [-120, -60, 0, 60, 120];
  const half = (axis: number) => axis === 0 ? 7.5 : 4.5;
  let sequence = 0;
  function ribbon(crosswise: boolean, center: number, low: number, high: number, width: number, material: THREE.Material) {
    if (high <= low) return;
    const walk = material === sidewalk;
    const get = (side: number, along: number) => crosswise
      ? projected(frame, along, center - side, walk ? .23 : .15)
      : projected(frame, center + side, along, walk ? .23 : .15);
    const profile: HighwayProfile = { id: id + '_calle_' + sequence++, from: id, to: id, stations: [] };
    const count = Math.ceil((high - low) / 12);
    for (let i = 0; i <= count; i++) {
      const along = low + (high - low) * i / count;
      profile.stations.push({ center: get(0, along), left: get(-width / 2, along),
        right: get(width / 2, along), distanceM: along - low, bridge: false });
    }
    if(id==='altos_de_lumbre') {
      for(let i=0;i<count;i++) {
        const a=profile.stations[i],b=profile.stations[i+1];
        clearTerrainUnderPaving(a.left,a.right,b.left,b.right);
      }
      for(const station of profile.stations)station.center.lerpVectors(station.left,station.right,.5);
    }
    batch(material, makeHighwayGeometry(profile));
    for (let i = 0; i < count; i++) {
      const collider = makeHighwayCollider(profile, i);
      if (walk) collider.surface = 'concrete';
      regions.addStaticCollider(id, collider);
    }
  }
  if (id === 'central') {
    for (const x of [-105, 105]) {
      ribbon(false, x, 59, 124, 8, asphalt);
      ribbon(false, x - 5.25, 59, 124, 2.5, sidewalk);
      ribbon(false, x + 5.25, 59, 124, 2.5, sidewalk);
    }
    ribbon(true, 129, -191, -101, 8, asphalt);
    ribbon(false, -185, 66, 129, 8, asphalt);
    ribbon(true, 129 + 5.1, -191, -101, 2.2, sidewalk);
    return;
  }
  // Outer quarters branch off both ends of the existing cross streets. The original
  // cardinal entrance and the traffic circle in the historic center keep their widths.
  for (const side of [-1, 1]) {
    const low = side < 0 ? -181 : 124.5, high = side < 0 ? -124.5 : 181;
    for (const z of [-120, -60, 60, 120]) {
      ribbon(true, z, low, high, 9, asphalt);
      ribbon(true, z + Math.sign(z) * 5.8, low, high, 2.6, sidewalk);
    }
    for (const sign of [-1, 1]) {
      const start = sign < 0 ? -115.5 : 64.5, end = sign < 0 ? -64.5 : 115.5;
      ribbon(false, side * 176.5, start, end, 9, asphalt);
      ribbon(false, side * 182.3, start, end, 2.6, sidewalk);
    }
  }
  for (const crosswise of [false, true]) for (const axis of axes) {
    const hw = half(axis), end = axis === 0 ? 156 : 124.5;
    let from = -end;
    for (let i = 0; i <= axes.length; i++) {
      const crossing = axes[i];
      const to = i < axes.length ? crossing - half(crossing) : end;
      if (to > from) {
        ribbon(crosswise, axis, from, to, hw * 2, asphalt);
        for (const side of [-1, 1]) ribbon(crosswise, axis + side * (hw + 1.45),
          from + (i ? 2.9 : 0), to - (i < axes.length ? 2.9 : 0), 2.9, sidewalk);
      }
      if (i < axes.length) {
        if (!crosswise) ribbon(false, axis, to, crossing + half(crossing), hw * 2, junction);
        from = crossing + half(crossing);
      }
    }
  }
}

export function buildUrbanExpansion(regions: RegionManager, destructibles: DestructibleSystem, asphalt: THREE.Material, junction: THREE.Material, laserCuts: LaserCutBuildings,
  buildBreakableLot: (city: NewCity, id: string, x: number, z: number, width: number, depth: number) => UrbanBuilding) {
  const tex = getProceduralTextures();
  const sidewalk = new THREE.MeshStandardMaterial({ map: tex.asphaltSidewalk, color: 0xdacfbf, roughness: .96 });
  const plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .74 });
  const glass = makeFacade('#6c8590', '#a2c6c9', '#394d55', 4);
  glass.vertexColors = true;
  const stucco = wallTexture('plaster'), siding = wallTexture('metal');
  const signs=makeUrbanSignMaterial(), courtyard=makeCourtyardMaterial();
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const reports: UrbanExpansionReport[] = [];
  function batch(material: THREE.Material, geometry: THREE.BufferGeometry) {
    let parts = batches.get(material);
    if (!parts) { parts = []; batches.set(material, parts); }
    parts.push(geometry);
  }
  for (const id of [...EXPANSION_CITY_IDS, 'central'] as const) {
    const region = regions.getRegion(id);
    const owners=new Map<THREE.BufferGeometry,CityBlockBatch>();
    const lots: Array<Parameters<DestructibleSystem['addCityStructure']>[0]> = [];
    const report: UrbanExpansionReport = { regionId: id, buildings: [], drawCalls: 0 };
    const style = id === 'central' ? 'terraces' : styles[id];
    buildStreets(id, regions, asphalt, junction, sidewalk, batch);
    if(id!=='central') report.drawCalls+=buildUrbanPlaces(id,regions,signs,courtyard,destructibles);

    const paint: Record<Style, readonly number[]> = {
      coast: [0xf1dfb4, 0xe3ad8e, 0xa7cbc2, 0xf0c888, 0xcacdda],
      terraces: [0xa3b9c6, 0xe7c6a4, 0x8aafb0, 0xb8c0c5],
      courtyard: [0xf4e2ad, 0xe9c799, 0xddada1, 0xf2dbbd, 0xc3cbad],
      terminal: [0x98adb8, 0xc2c6b8, 0x9aab9d, 0xb7a792],
    };
    const caps: Record<Style, readonly number[]> = {
      coast: [0xdcb9a2, 0xe6d4b1, 0xc38e71], terraces: [0x677c82, 0xb3a58b],
      courtyard: [0xad664c, 0xb68458, 0x99674f], terminal: [0x687c85, 0x879898, 0x917f69],
    };
    let seq = 0;
    function buildLot(x: number, z: number, w: number, d: number, h: number, accent: boolean, landmark = false, name?: string) {
      const key = id + '_manzana_' + seq;
      const index = seq++;
      // One ordinary lot per new city is assembled from removable walls and roof plates.
      // Its previous solid volume must never be emitted behind those panels.
      if (id !== 'central' && !landmark && z === -77 && x === (id === 'nova_austral' ? 30 : 43)) {
        report.buildings.push(buildBreakableLot(id,key,x,z,w,d));
        return;
      }
      const origin = new THREE.Vector3(), q = new THREE.Quaternion();
      placeOnSphere(region.def.frame, x, 0, z, origin, q);
      const [low,high]=footprintGround(origin,q,w+.3,d+.3);
      const rise=Math.max(0,high+.09);
      origin.addScaledVector(origin.clone().normalize(),rise);
      const floor=Math.min(-.45,low-rise-.30);
      const visual=new CityBlockBatch(origin,q);
      visual.group.name=key;
      const colliders: OBBCollider[]=[];
      const tint = paint[style][index % paint[style].length];
      const tile = caps[style][index % caps[style].length];
      const crossStreet = [-120,-60,0,60,120].reduce((a,b)=>Math.abs(z-a)<Math.abs(z-b)?a:b);
      const front = style==='coast'||style==='terminal' ? Math.sign(crossStreet-z)||1 : z < 0 ? 1 : -1;
      let peak = -Infinity;
      let halfWidth = 0, halfDepth = 0;
      let roof: UrbanBuilding['roof'] | undefined;
      let piece = 0;
      const parts: CutPart[] = [];
      const local = (dx: number, y: number, dz: number) => new THREE.Vector3(dx, y, dz).applyQuaternion(q).add(origin);
      function box(dx: number, low: number, dz: number, width: number, height: number, depth: number,
        mat: THREE.Material, color: number, solid = true, roll = 0, sign?:number) {
        const mid = local(dx, low + height / 2, dz);
        const rotation = roll ? q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll)) : q;
        halfWidth = Math.max(halfWidth, Math.abs(dx) + (width * Math.abs(Math.cos(roll)) + height * Math.abs(Math.sin(roll))) / 2);
        halfDepth = Math.max(halfDepth, Math.abs(dz) + depth / 2);
        const geom = new THREE.BoxGeometry(width, height, depth);
        const uv = geom.getAttribute('uv'), count = uv.count;
        const rgb = new THREE.Color(color), colors = new Float32Array(count * 3);
        for (let v = 0; v < count; v++) {
          rgb.toArray(colors, v * 3);
          if (mat !== plain && sign===undefined) {
            const sideLength = v < 8 ? depth : width;
            const repeatX = Math.max(1, Math.round(sideLength / (mat === glass ? 12 : 14)));
            const repeatY = Math.max(1, Math.round(height / 6.5));
            uv.setXY(v, uv.getX(v) * repeatX, uv.getY(v) * repeatY);
          }
        }
        if(sign!==undefined) signUV(geom,sign);
        geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geom.applyQuaternion(rotation).translate(mid.x, mid.y, mid.z);
        owners.set(geom,visual);
        batch(mat, geom);
        const part: CutPart = { x: dx, bottom: low, z: dz, w: width, h: height, d: depth, roll, color, material: mat };
        parts.push(part);
        laserCuts.trackSource(geom, part);
        if (!solid) return;
        const colliderId = key + '_' + piece++;
        part.collider = CollisionWorld.makeOrientedBox({ id: colliderId, regionId: id, center: mid, quat: rotation,
          hx: width / 2, hy: height / 2, hz: depth / 2, surface: 'concrete', isSolid: true, isClimbableRoof: true, tag: 'building' });
        colliders.push(part.collider);
        if (!roll && low + height > peak) {
          peak = low + height;
          roof = { colliderId, position: local(dx, peak, dz).toArray() as [number, number, number] };
        }
      }
      function floorPlate(dx: number, dz: number, low: number, width: number, height: number, depth: number,
        mat: THREE.Material, coat = tint, trim = tile) {
        box(dx, low, dz, width, height - .32, depth, mat, coat);
        box(dx, low + height - .32, dz, width + .35, .32, depth + .35, plain, trim);
      }
      function door(dx: number, dz: number, width: number, loading = false) {
        const h = loading ? 3.5 : 2.7;
        box(dx, 0, dz, width, h, .13, plain, loading ? 0x606f70 : 0x48636a, false);
        box(dx, h, dz + front * .08, width + .5, .22, .36, plain, loading ? 0xe2a455 : tile, false);
        box(dx, .1, dz + front * .08, .09, h - .1, .06, plain, 0xb9b4a0, false);
      }
      if (landmark && style === 'coast') {
        floorPlate(0, 0, floor, w, 8.2 - floor, d, stucco);
        floorPlate(0, 0, 8.2, 8.2, 18, 8.2, plain, 0xf5e7bf);
        floorPlate(0, 0, 26.2, 7, 8.8, 7, plain, 0xc46f4f);
        floorPlate(0, 0, 35, 6.4, 8.2, 6.4, plain, 0xf8edcd);
        floorPlate(0, 0, 43.2, 8.2, 4.2, 8.2, glass, 0xffe5a4, 0x647c79);
        door(0, front * (d / 2 + .05), 2.3);
      } else if (style === 'terraces') {
        if (id !== 'central' && !landmark && index % 4 === 2) {
          // Lower civic wings break up the tower rows and reveal the stepped crowns behind.
          const hall = 6.4 + index % 4;
          floorPlate(0, 0, floor, w, hall - floor, d, stucco, 0xe0c8a4);
          floorPlate(-w * .16, -d * .19, hall, w * .55, 4.8, d * .48, glass, 0xd2c4a2);
          door(w * .17, front * (d / 2 + .04), 3.4);
        } else {
          const shape = Math.abs(Math.round(x / 8) * 7 + Math.round(z / 9) * 3) % 6;
          const hand = shape % 2 ? -1 : 1;
          const first = Math.min(h * .35, 13.2), crown = h * (shape < 2 ? .31 : accent ? .23 : .16);
          const mainW = w * (shape < 3 ? .68 : .82), mainD = d * (shape < 3 ? .83 : .72);
          const midX = hand * (w - mainW) * .39, midZ = -front * (d - mainD) * .36;
          const crownW = mainW * (shape < 2 ? .61 : .77), crownD = mainD * (shape < 4 ? .74 : .55);
          const topX = midX - hand * (mainW - crownW) * .43, topZ = midZ + front * (mainD - crownD) * .40;
          floorPlate(0, 0, floor, w, first - floor, d, stucco, 0xd4cabb);
          floorPlate(midX, midZ, first, mainW, h - first - crown, mainD, glass, tint);
          floorPlate(topX, topZ, h - crown, crownW, crown, crownD, glass, tint);
          for (const side of [-1, 1]) box(midX + side * (mainW / 2 - .54), first, midZ + front * mainD / 2, .46, h - first - crown, .36,
            plain, accent ? 0xc6a276 : 0xaebdc0, false);
          if (h > 65) {
            for (let skyLobby = first + 21; skyLobby < h - crown - 4; skyLobby += 24) {
              box(midX, skyLobby, midZ, mainW + .65, .64, mainD + .65, plain, 0xb4a68f);
              box(midX, skyLobby + .64, midZ, mainW + .36, 1.1, mainD + .36, glass, 0x766f65);
            }
            floorPlate(topX - hand * crownW * .10, topZ, h, crownW * .58, 5.6, crownD * .52, glass, 0xb9b7a5, 0x707c80);
            for(const side of [-1,1]) {
              const ventX=topX+side*(crownW/2-1.15), ventZ=topZ-crownD/2+1.17;
              box(ventX,h,ventZ,1.85,1.32,2,plain,0x7c898b);
              for(let vent=0;vent<4;vent++) box(ventX,h+.20+vent*.22,ventZ+1.02,
                1.39,.09,.065,plain,0x4e6068,false);
            }
          }
          if (shape < 3) {
            const wingW = (w-mainW)*.68;
            floorPlate(midX-hand*(mainW+wingW)*.5,midZ+front*mainD*.10,first,
              wingW,(h-first-crown)*.57,mainD*.57,glass,0x889f9b,tile);
          }
          door(0, front * (d / 2 + .04), 3);
        }
      } else if (style === 'courtyard') {
        const wing = w * .27, end = d * .31;
        floorPlate(0, -front * (d - end) / 2, floor, w, h - floor, end, stucco);
        for (const side of [-1, 1]) floorPlate(side * (w - wing) / 2, front * end / 2, floor, wing,
          h * (side > 0 || !accent ? .68 : .86) - floor, d - end + .08, stucco);
        door(0, -front * (d / 2 - end - .08), 1.8);
        if (accent) {
          const beam = front * (d / 2 - 1.1);
          for (let i = -1; i <= 1; i++) box(0, 2.8, beam - front * i * .48,
            w * .54, .19, .18, plain, 0x936c4d);
        }
        if (landmark) floorPlate(-w * .34, -front * d * .32, h, w * .25, 5.1, d * .19, stucco, 0xd2bf90);
      } else if (style === 'terminal') {
        floorPlate(0, 0, floor, w, h - floor, d, siding, tint);
        const sawRoof = !landmark && index % 3 === 1;
        if (sawRoof) {
          // Three north-light roof bays: each inclined sheet rests on the roof and its own glazed clerestory.
          const run = w*.22, rise = Math.min(3.45,run*.47), length = d*.69;
          const width = Math.hypot(run,rise), slope = Math.atan2(rise,run);
          for (let bay=0;bay<3;bay++) {
            const cx=(bay-1)*w*.255-w*.035;
            box(cx,h+rise/2-.11,-front*d*.06,width,.22,length,siding,0xa8aaa0,true,slope);
            box(cx+run/2-.10,h,-front*d*.06,.25,rise,length,glass,0xbad1cf);
            box(cx+run/2-.10,h+rise-.02,-front*d*.06,.48,.18,length+.08,plain,tile);
          }
        } else {
          const offset = index % 2 ? -1 : 1;
          floorPlate(offset*w*.23,-front*d*.08,h,w*.32,accent?3.8:2.5,d*.65,glass,0xa6c7c5,tile);
          floorPlate(-offset*w*.22,front*d*.11,h,w*.19,1.48,d*.40,siding,0xb7a998,tile);
        }
        for (const side of [-1,1]) door(side*w*.22,front*(d/2+.05),w*.30,true);
        if (landmark) {
          floorPlate(w * .28, -d * .30, h, 5.4, 24, 5.4, plain, 0xb9ab90);
          floorPlate(w * .28, -d * .30, h + 24, 10, 5.7, 8.3, glass, 0xb8d4d7, 0x997650);
        } else if (accent) {
          for (const side of [-1, 1]) box(side * w * .34, h, -d * .31, 1.8, 3.4, 1.8, plain, 0xa19483);
        }
        const dock=front*(d/2+.53);
        box(0,.10,dock,w*.72,.53,1.18,plain,0x99988b);
        for(let i=0;i<7;i++)box((i-3)*w*.092,.24,front*(d/2+1.14),w*.055,.2,.04,plain,i%2?0xd9af51:0x3a494b,false);
        box(0,4.10,front*(d/2+.085),Math.min(8.4,w*.49),1.05,.16,signs,0xffffff,false,0,index%2?9:10);
      } else {
        const shop = index % 4 !== 1;
        floorPlate(0, 0, floor, w, h - floor, d, stucco);
        if ((index * 7) % 5 < 3) {
          // A low clay gable. Its sloped, overlapping boards use the same transforms for drawing and collision.
          const run = w / 2 + .45, rise = run * (.30 + .045 * (index % 4));
          const slope = Math.atan2(rise, run);
          const clay = [0xaf6249, 0xc0855f, 0xaa7153, 0xba7658][index % 4];
          const layers = Math.ceil(rise / .24);
          for (let step = 0; step < layers; step++) {
            const width = run * 2 * (1 - (step + .5) / layers);
            box(0, h + step * rise / layers, 0, width, rise / layers, d, plain, tint);
          }
          for (const side of [-1, 1]) {
            box(side * run * .5, h + rise * .5 - .14, 0, Math.hypot(run, rise), .28,
              d + .95, plain, clay, true, -side * slope);
          }
          box(0, h + rise - .08, 0, .66, .35, d + .98, plain, clay);
        } else if (accent) floorPlate(w * .09, -front * d * .12, h, w * .62, 3.1, d * .59, stucco);
        for (let level = 3.4; level < h - 1; level += 3.4) {
          if (shop && level < 4.3) continue;
          box(0, level, front * (d / 2 + .16), w * .76, .25, .5, plain, 0xf3e2bf);
        }
        if (accent && !shop) {
          const canopyZ = front * (d / 2 + .65);
          box(0, 3, canopyZ, w * .64, .28, 1.45, plain, 0xd4a276);
          for (const side of [-1, 1]) box(side * w * .27, 0, canopyZ, .21, 3, .21, plain, 0xecddc2);
        }
        door(0, front * (d / 2 + .045), 2.2);
        if(shop) {
          const width = w*.72, end = d/2, color = [0x477a76,0xaa5b48,0xbe904f][index%3];
          // Shopfronts face the nearest public street and keep their fixtures on the parcel.
          for(const side of [-1,1]) {
            box(side*width*.295,.43,front*(end+.095),width*.30,1.95,.14,signs,0xffffff,false,0,12);
            box(side*width*.295,.43,front*(end+.18),.075,1.95,.04,plain,0x35484b,false);
            box(side*width*.295,.37,front*(end+.16),width*.31,.10,.19,plain,0xd3b997,false);
          }
          box(0,2.71,front*(end+.82),width,.18,1.76,plain,color);
          for(let stripe=0;stripe<10;stripe++) {
            const dx=width*((stripe+.5)/10-.5), hue=stripe%2?0xf0dcb4:color;
            box(dx,2.89,front*(end+.82),width/10+.004,.022,1.76,plain,hue,false);
            box(dx,2.49,front*(end+1.685),width/10+.004,.29,.065,plain,hue,false);
          }
          box(0,3.02,front*(end+.13),width*.91,1.13,.18,signs,0xffffff,false,0,index%3);
        }
      }
      // Pedestrian-scale entrances and roof silhouettes share the parent lot's damage and draw batches.
      if (!landmark && style === 'coast') {
        box(0,2.9,front*(d*.5+.34),w*.61,.18,.96,plain,accent?0x739f9c:0xc28162);
        for (const side of [-1,1]) box(side*w*.28,0,front*(d*.5+.57),.17,2.9,.17,plain,0xe9d6b3);
      } else if (!landmark && style === 'terraces') {
        for (const side of [-1,1]) box(side*w*.43,2,front*(d*.5+.08),.29,4.4,.35,plain,0xa78663);
        const roofCenter = new THREE.Vector3(...roof!.position).sub(origin).applyQuaternion(q.clone().invert());
        box(roofCenter.x,peak-.12,roofCenter.z,w*.18,1.45,d*.12,siding,0x829399);
      } else if (!landmark && style === 'courtyard') {
        for(let slat=0;slat<5;slat++) box((slat-2)*w*.092,3.05,front*d*.25,.12,.18,d*.40,plain,0x90654a,false);
        for(const side of [-1,1]) box(side*w*.20,0,front*d*.40,.16,3.25,.16,plain,0xac8162);
      } else if (!landmark && style === 'terminal') {
        box(0,2.95,front*(d*.5+.35),w*.65,.22,1.2,plain,0x91734e);
        for(const side of [-1,1]) box(side*w*.37,0,front*(d*.5+.22),.28,1.1,.28,plain,0xf0bb5a);
      }
      region.group.add(visual.group);
      const title=landmark?landmarks[style]:({coast:'Casa del paseo',terraces:'Edificio de terrazas',courtyard:'Casa de patio',terminal:'Nave del puerto'})[style];
      const spec={id:key, label:title, regionId:id, cityId:id, base:origin, quaternion:q,
        group:visual.group, width:halfWidth*2, depth:halfDepth*2, height:peak,
        memberIds:[], supportIds:[], structuralColliders:colliders, syncBatch:visual.sync, rubbleTints:[tint,tile] as const};
      lots.push(spec);
      laserCuts.register({ id: key, regionId: id, origin, rotation: q, width: halfWidth * 2, depth: halfDepth * 2, height: peak, parts });
      report.buildings.push({ id: key, ...(landmark || name ? { name: name ?? landmarks[style] } : {}),
        x, z, width: halfWidth * 2, depth: halfDepth * 2, height: peak, roof: roof! });
    }

    const nearbyRoad = getHighwayProfiles().flatMap(p => p.stations)
      .filter(s => s.center.distanceTo(region.def.frame.origin) < 260)
      .map(s => s.center.clone().normalize());
    const openLot = (x: number, z: number, w: number, d: number) => {
      const position = projected(region.def.frame, x, z, 0);
      const minDot = Math.cos((Math.hypot(w, d) / 2 + 12) / position.length());
      const direction = position.normalize();
      return !nearbyRoad.some(p => p.dot(direction) > minDot);
    };
    if (id === 'central') {
      // The outer blocks face the two cross streets. Keep the park, crane, plazas and highway corridors open.
      for (const column of [-128, -83, 83, 128]) for (const z of [20, 79, 111]) {
        const x = z === 20 && Math.abs(column) === 83 ? Math.sign(column)*97 : column;
        const w = z === 20 ? 17 : Math.abs(x) === 83 ? 24 : 27, d = z === 20 ? 19 : 24;
        if (!openLot(x, z, w, d)) continue;
        const eastTower = x === 128 && z === 79;
        buildLot(x, z, w, d, eastTower ? 146 : 42 + ((Math.abs(x) + z * 3) % 65), z !== 79, false,
          eastTower ? 'Torre del Estuario' : undefined);
      }
      for (const x of [-165, -206]) for (const z of [76, 107]) {
        if (openLot(x, z, 26, 21)) buildLot(x, z, 26, 21, 31 + Math.abs(x + z) % 39, true);
      }
    } else {
      for (let bx = 0; bx < 4; bx++) for (let bz = 0; bz < 4; bz++) {
        const west = -120 + bx * 60, north = -120 + bz * 60;
        const key = bx * 29 + bz * 17;
        if (style === 'terminal') {
          for (const side of [0, 1]) {
            const at = north + 17 + side * 26;
            const z = Math.abs(at) === 17 ? Math.sign(at) * 20 : at;
            const centralWalk = Math.abs(west + 30) === 30 && Math.abs(z) < 50;
            const x = centralWalk ? Math.sign(west + 30) * 43 : west + 30;
            const landmark = bx === 2 && bz === 3 && side === 0;
            buildLot(x, z, centralWalk ? 18 : 35 + key % 5, 16 + (key + side) % 3, 10 + (key + side * 3) % 7,
              (side + key) % 2 === 0, landmark);
          }
        } else {
          for (const ox of [17, 43]) for (const oz of [17, 43]) {
            const x = west + ox, z = north + oz;
            // The central promenade serves the residents' original two-loop walking graph.
            if (Math.abs(x) < 30 && Math.abs(z) < 50) continue;
            const variant = key + (ox === 17 ? 0 : 3) + (oz === 17 ? 0 : 7);
            const landmark = x === 43 && z === 77;
            const height = style === 'terraces' ? (landmark ? 177 : 33 + variant % 37 + (Math.abs(x) < 60 ? 27 : 0))
              : style === 'coast' ? 8 + (variant % 4) * 4.15 : (landmark ? 15.4 : 5.4 + (variant % 3) * 3.25);
            const setback = (value: number) => Math.abs(value) === 17 ? Math.sign(value) * 20 : value;
            buildLot(setback(x), setback(z), 16.5 + variant % 4, 15.5 + (variant * 3) % 4,
              height, variant % 3 === 0, landmark);
          }
        }
      }
      for (const side of [-1, 1]) for (const end of [-1, 1]) {
        const x = side * 150;
        if (style === 'terminal') {
          if (openLot(x, end * 90, 36, 35)) buildLot(x, end * 90, 36, 35, 15 + (side + end + 2) * 1.7, true);
        } else {
          for (const at of [78, 103]) {
            const z = end * at, high = style === 'terraces' ? 57 + at % 24 : style === 'coast' ? 13 : 10;
            if (openLot(x, z, 33, 20)) buildLot(x, z, 33, 20, high, true);
          }
        }
      }
    }
    for (const [material, pieces] of batches) {
      const geometry = mergeGeometries(pieces)!;
      const mesh = new THREE.Mesh(geometry, material);
      laserCuts.bindBatch(mesh, pieces);
      mesh.castShadow = material !== asphalt && material !== junction && material !== sidewalk;
      mesh.receiveShadow = true;
      mesh.name = 'Barrio ' + region.def.name;
      let vertex=0,indexStart=0;
      let previous: CityBlockBatch | undefined, firstVertex=0,firstIndex=0;
      for(const part of pieces) {
        const owner=owners.get(part);
        if(owner!==previous) {
          previous?.bind(mesh,firstVertex,vertex-firstVertex,firstIndex,indexStart-firstIndex);
          previous=owner;firstVertex=vertex;firstIndex=indexStart;
        }
        vertex+=part.getAttribute('position').count;
        indexStart+=part.index!.count;
        part.dispose();
      }
      previous?.bind(mesh,firstVertex,vertex-firstVertex,firstIndex,indexStart-firstIndex);
      if (previous) geometry.index!.setUsage(THREE.DynamicDrawUsage);
      if (mesh.castShadow && id !== 'central') region.skyline.add(mesh);
      else region.group.add(mesh);
      report.drawCalls++;
    }
    for(const lot of lots) destructibles.addCityStructure(lot);
    batches.clear();
    reports.push(report);
  }
  return reports;
}
