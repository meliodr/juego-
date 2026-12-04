import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { OBBCollider, RegionId, SurfaceType } from '../types';
import { makeFacade } from '../graphics/cityFacade';
import { architecturalSurface, scaleCladdingUVs } from '../graphics/architecturalSurfaces';
import { getProceduralTextures } from '../graphics/textures';
import { CollisionWorld } from './collision';
import type { DestructibleSystem } from './destructibles';
import { PLANET_RADIUS, getPlanetElevation, footprintGround, placeOnSphere } from './planet';
import type { RegionManager } from './regionManager';
import type { BuildingInteriors } from './buildingInteriors';

type DistrictRegion = 'central' | 'forja_sur' | 'bazar_alba' | 'puerto_delta';
type Tier = readonly [width: number, depth: number, height: number, eastOffset?: number];
type Building = {
  id: string; name: string; x: number; z: number; height: number;
};
type Tower = Building & { tiers: readonly Tier[]; cladding: number; entryYaw?: number };
type CityDistrict = {
  name: string;
  kind: 'metropolis' | 'industrial' | 'market';
  focus: readonly [number, number];
  landmarks: readonly Building[];
};

const towers: Tower[] = [
  { id: 'cobalto', name: 'Mirador de Cobalto', x: -49, z: -146, height: 168,
    tiers: [[38, 32, 12], [25, 26, 105, -4.4], [21, 21, 37, .5], [12, 14, 14, 4.2]], cladding: 0 },
  { id: 'prisma', name: 'Prisma del Mercado', x: 49, z: -146, height: 145,
    tiers: [[37, 28, 10], [27, 22, 114, 3], [19, 16, 21, 5]], cladding: 1 },
  { id: 'darsena', name: 'Torre Dársena', x: -99, z: -83, height: 128,
    tiers: [[35, 32, 13], [26, 25, 81], [17, 19, 34, 4]], cladding: 2 },
  { id: 'lucerna', name: 'Torre Lucerna', x: 101, z: -101, height: 116,
    tiers: [[39, 30, 9], [30, 21, 94, -2], [22, 16, 13, -3]], cladding: 0 },
  { id: 'alineo', name: 'Torre Alineo', x: 86, z: -9, height: 102,
    tiers: [[33, 32, 12], [24, 24, 73], [18, 18, 17, 2]], cladding: 1 },
  // Staggered blocks frame the flight approach, with their lobbies facing the sidewalk.
  { id: 'umbral', name: 'Umbral Norte', x: -33, z: -183, height: 46, entryYaw: Math.PI / 2,
    tiers: [[22, 16, 6.8], [20.2, 14.8, 27], [17.6, 12.2, 12.2, -1.1]], cladding: 2 },
  { id: 'trazado', name: 'Casa del Trazado', x: 34, z: -174, height: 39, entryYaw: -Math.PI / 2,
    tiers: [[20, 17, 6.5], [17.6, 14.6, 22.8], [15.1, 12, 9.7, 1]], cladding: 1 },
];

export const CITY_DISTRICTS: Record<DistrictRegion, CityDistrict> = {
  central: { name: 'Distrito Financiero', kind: 'metropolis', focus: [0, -82], landmarks: towers },
  forja_sur: { name: 'Patio de Laminación', kind: 'industrial', focus: [0, -80], landmarks: [
    { id: 'laminacion', name: 'Nave de Laminación', x: 61, z: -104, height: 18 },
    { id: 'silo', name: 'Silos de la Fundición', x: 86, z: -60, height: 29 },
  ] },
  bazar_alba: { name: 'Soportales del Alba', kind: 'market', focus: [0, 5], landmarks: [
    { id: 'azahar', name: 'Corredor del Azahar', x: 72, z: -22, height: 6.3 },
    { id: 'patios', name: 'Casas de los Patios', x: -76, z: 27, height: 10 },
  ] },
  puerto_delta: { name: 'Muelle Oeste', kind: 'industrial', focus: [-74, 16], landmarks: [
    { id: 'almacen_oeste', name: 'Almacén del Muelle Oeste', x: -48, z: 38, height: 18 },
  ] },
};

export function getCityDistrict(regionId: RegionId): CityDistrict | undefined {
  return CITY_DISTRICTS[regionId as DistrictRegion];
}

export interface CityDistrictLandmark extends Building {
  colliderId: string;
  wallColliderId?: string;
  roof: [number, number, number];
  front: [number, number, number];
}
export interface CityDistrictReport {
  regionId: DistrictRegion;
  name: string;
  kind: CityDistrict['kind'];
  focus: CityDistrict['focus'];
  landmarks: CityDistrictLandmark[];
  colliders: string[];
  paving: string[];
  drawCalls: number;
}

type Lot = { position: THREE.Vector3; rotation: THREE.Quaternion };
type Batches = Map<THREE.Material, THREE.BufferGeometry[]>;
type Structure = {
  id: string;
  group: THREE.Group;
  batches: Batches;
  colliders: OBBCollider[];
  supportIds: string[];
  memberIds: string[];
};
type Entrance = { x: number; width: number; height: number; breach?: boolean };
type PartOptions = {
  shape?: 'box' | 'cylinder';
  cylinderTop?: number;
  surface?: SurfaceType;
  structure?: Structure;
};

const UP = new THREE.Vector3(0, 1, 0);
const FOUNDATION_TOP = .20;
const DISTRICT_SIGNS = [
  ['MIRADOR  /  COBALTO', '#193647'],
  ['FORJA  /  LAMINACIÓN', '#743323'],
  ['BAZAR  /  DEL ALBA', '#254944'],
  ['PUERTO  /  MUELLE OESTE', '#243c47'],
] as const;

function shade(color: number, roughness = .85, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function makeSigns(): THREE.MeshStandardMaterial {
  const surface = document.createElement('canvas');
  surface.width = 512; surface.height = DISTRICT_SIGNS.length * 64;
  const ctx = surface.getContext('2d')!;
  DISTRICT_SIGNS.forEach(([word, background], i) => {
    const top = i * 64;
    ctx.fillStyle = background; ctx.fillRect(0, top, 512, 64);
    ctx.fillStyle = '#ddb77d'; ctx.fillRect(12, top + 12, 4, 40);
    ctx.fillStyle = '#fff2dd'; ctx.font = 'bold 31px system-ui';
    ctx.fillText(word, 32, top + 43);
  });
  const texture = new THREE.CanvasTexture(surface);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: texture, roughness: .72, emissive: 0xa89979, emissiveIntensity: .13 });
}

function lotAt(region: ReturnType<RegionManager['getRegion']>, x: number, z: number): Lot {
  const position = new THREE.Vector3(), rotation = new THREE.Quaternion();
  placeOnSphere(region.def.frame, x, 0, z, position, rotation);
  position.setLength(PLANET_RADIUS + getPlanetElevation(position.clone().normalize()));
  return { position, rotation };
}

function localToWorld(lot: Lot, x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z).applyQuaternion(lot.rotation).add(lot.position);
}

export function buildCityDistricts(regions: RegionManager, destructibles: DestructibleSystem, interiors?: BuildingInteriors): CityDistrictReport[] {
  const materials = getProceduralTextures();
  const concrete = architecturalSurface('concrete');
  const pavers = new THREE.MeshStandardMaterial({ color: 0xc7c0af, map: materials.asphaltSidewalk, roughness: .91 });
  const pavedLine = shade(0xe7be75);
  const roof = shade(0x596d72);
  const roofPaint = new THREE.MeshBasicMaterial({ color: 0xf2d38c, side: THREE.DoubleSide });
  const darkMetal = shade(0x353e45, .57, .43);
  const steel = shade(0x697980, .49, .43);
  const ochre = shade(0xb97e45, .66, .29);
  const decoStone = architecturalSurface('travertine');
  const agedCopper = architecturalSurface('copper');
  const silverFin = shade(0xbfc8bd, .43, .48);
  const kiln = architecturalSurface('terracotta');
  const shutter = new THREE.MeshStandardMaterial({ color: 0x5d7980, map: materials.containerCorrugated, roughness: .56, metalness: .43 });
  const loadingPanel = new THREE.MeshStandardMaterial({ color: 0xab8047, map: materials.containerCorrugated, roughness: .70, metalness: .31 });
  const plaster = [shade(0xd9bd90), shade(0x95b0aa), shade(0xc68467), shade(0xe7d4b3)];
  const pottery = architecturalSurface('terracotta');
  const awning = [shade(0xa7483a), shade(0xcd994e), shade(0x456f68)];
  const facades = [makeFacade('#385e69', '#74aeb8', '#314b51', 0, 'copper'),
    makeFacade('#b89c79', '#a9bec0', '#665346', 5, 'travertine'),
    makeFacade('#a29e8d', '#a9c5bd', '#555c56', 2, 'concrete')];
  // The +Z face of each instanced curtain bay faces its room. Preserve its frames
  // while opening the clear area onto the actual city outside.
  for (const facade of facades) {
    const finish = facade.onBeforeCompile.bind(facade);
    facade.onBeforeCompile = (shader, renderer) => {
      finish(shader, renderer);
      shader.vertexShader = 'varying float vInsideGlass;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vInsideGlass = 0.;
        #ifdef USE_INSTANCING
          vInsideGlass = step(.9, normal.z);
        #endif`);
      shader.fragmentShader = 'varying float vInsideGlass;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        vec2 roomPane = fract(vMapUv * vec2(8.,6.));
        if (vInsideGlass > .5 && roomPane.x > .12 && roomPane.x < .89 && abs(roomPane.x - .51) > .035 &&
            roomPane.y > .19 && roomPane.y < .79) discard;`);
    };
  }
  const signs = makeSigns();
  const lobbyGlass = new THREE.MeshStandardMaterial({ color: 0x7c9da7, metalness: .28, roughness: .22,
    transparent: true, opacity: .17, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  lobbyGlass.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>',
      '#include <alphamap_fragment>\ndiffuseColor.a = mix(diffuseColor.a,.98,smoothstep(45.,77.,length(vViewPosition)));');
  };

  function build(regionId: DistrictRegion): CityDistrictReport {
    const region = regions.getRegion(regionId);
    const district = CITY_DISTRICTS[regionId];
    const root = new THREE.Group();
    root.name = district.name;
    region.group.add(root);
    const report: CityDistrictReport = { regionId, name: district.name, kind: district.kind, focus: district.focus,
      landmarks: [], colliders: [], paving: [], drawCalls: 0 };
    const batches: Batches = new Map();
    function enqueue(batch: Batches, material: THREE.Material, geometry: THREE.BufferGeometry): void {
      const queue = batch.get(material);
      if (queue) queue.push(geometry);
      else batch.set(material, [geometry]);
    }
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, position: THREE.Vector3, rotation: THREE.Quaternion) => {
      geometry.applyQuaternion(rotation).translate(position.x, position.y, position.z);
      enqueue(batches, material, geometry);
    };

    function addAt(geometry: THREE.BufferGeometry, material: THREE.Material, lot: Lot,
      x: number, y: number, z: number, yaw: number, structure?: Structure): void {
      if (yaw) geometry.rotateY(yaw);
      if (structure) enqueue(structure.batches, material, geometry.translate(x, y, z));
      else add(geometry, material, localToWorld(lot, x, y, z), lot.rotation);
    }

    function flush(batch: Batches, target: THREE.Group): void {
      for (const [material, parts] of batch) {
        const geometry = mergeGeometries(parts);
        for (const data of parts) data.dispose();
        if (!geometry) throw new Error(`Geometrías incompatibles en ${regionId}`);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = material !== roofPaint && material !== pavers;
        mesh.receiveShadow = true;
        target.add(mesh);
        report.drawCalls++;
      }
    }

    function part(lot: Lot, id: string | null, x: number, bottom: number, z: number,
      width: number, height: number, depth: number, material: THREE.Material, options: PartOptions = {}): string {
      const position = localToWorld(lot, x, bottom + height / 2, z);
      const geometry = options.shape === 'cylinder'
        ? new THREE.CylinderGeometry(options.cylinderTop ?? width / 2, width / 2, height, 24)
        : new THREE.BoxGeometry(width, height, depth);
      scaleCladdingUVs(geometry, material, width, height, depth);
      addAt(geometry, material, lot, x, bottom + height / 2, z, 0, options.structure);
      const colliderId = id ? `v50_${regionId}_${id}` : '';
      const addCollider = (name: string, center: THREE.Vector3, hx: number, hz: number) => {
        const collider = CollisionWorld.makeOrientedBox({
          id: name, center, quat: lot.rotation, hx, hy: height / 2, hz,
          surface: options.surface ?? 'concrete', isSolid: true, isClimbableRoof: true,
          tag: options.surface === 'asphalt' ? 'road' : 'building',
        });
        if (options.structure) options.structure.colliders.push(collider);
        else regions.addStaticCollider(regionId, collider);
        report.colliders.push(name);
      };
      if (id && options.shape === 'cylinder') {
        const radius = options.cylinderTop ?? width / 2;
        const stripe = radius * .38;
        for (let i = -2; i <= 2; i++) {
          const farX = (Math.abs(i) + .5) * stripe;
          addCollider(`${colliderId}_${i}`, localToWorld(lot, x + i * stripe, bottom + height / 2, z),
            stripe / 2 + .001, Math.sqrt(radius * radius - farX * farX));
        }
      } else if (id) {
        addCollider(colliderId, position, width / 2, depth / 2);
      }
      return colliderId;
    }

    function founded(lot: Lot, id: string, width: number, depth: number, material = concrete): void {
      // The plinth projects past the walls so its exposed faces never overlap the facade plane.
      const curb = .26;
      const [low] = footprintGround(lot.position,lot.rotation, width + curb, depth + curb);
      const bottom = Math.min(-.5, low - .45);
      part(lot, id, 0, bottom, 0, width + curb, FOUNDATION_TOP - bottom, depth + curb, material);
    }

    function panel(lot: Lot, x: number, y: number, z: number, width: number, height: number, angle: number,
      material: THREE.Material, repeatU = 1, repeatV = 1, signBand?: number, structure?: Structure): void {
      const geom = new THREE.PlaneGeometry(width, height);
      const uv = geom.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * repeatU, signBand === undefined ? uv.getY(i) * repeatV :
          (DISTRICT_SIGNS.length - 1 - signBand + uv.getY(i)) / DISTRICT_SIGNS.length);
      }
      addAt(geom, material, lot, x, y, z, angle, structure);
    }

    function paintedRoof(lot: Lot, x: number, y: number, z: number, structure: Structure): void {
      const geom = new THREE.RingGeometry(3.5, 3.68, 32);
      geom.rotateX(-Math.PI / 2);
      addAt(geom, roofPaint, lot, x, y + .012, z, 0, structure);
      part(lot, null, x - .9, y + .012, z, .18, .014, 2.7, roofPaint, { structure });
      part(lot, null, x + .9, y + .012, z, .18, .014, 2.7, roofPaint, { structure });
      part(lot, null, x, y + .012, z, 1.8, .014, .18, roofPaint, { structure });
    }

    function crownBeam(lot: Lot, structure: Structure, name: string, a: THREE.Vector3, b: THREE.Vector3,
      width: number, depth: number, material: THREE.Material): void {
      const span = b.clone().sub(a), length = span.length();
      const pivot = a.clone().lerp(b,.5);
      const axis = new THREE.Quaternion().setFromUnitVectors(UP,span.normalize());
      const beam = new THREE.BoxGeometry(width,length,depth);
      scaleCladdingUVs(beam, material, width, length, depth);
      beam.applyQuaternion(axis).translate(pivot.x,pivot.y,pivot.z);
      enqueue(structure.batches,material,beam);
      const id = `v50_${regionId}_${structure.id}_${name}`;
      structure.colliders.push(CollisionWorld.makeOrientedBox({id,
        center:localToWorld(lot,pivot.x,pivot.y,pivot.z), quat:lot.rotation.clone().multiply(axis),
        hx:width/2,hy:length/2,hz:depth/2,surface:'metal',tag:'building',isSolid:true,isClimbableRoof:true}));
      report.colliders.push(id);
    }

    function pave(id: string, x: number, z: number, length: number, width: number): void {
      const count = Math.ceil(length / 5);
      const step = length / count;
      for (let i = 0; i < count; i++) {
        const lot = lotAt(region, x + (i - (count - 1) / 2) * step, z);
        const [low, high] = footprintGround(lot.position,lot.rotation, step + .05, width);
        const top = high + .028;
        const floor = part(lot, `${id}_${i}`, 0, low - .10, 0, step + .05, top - low + .10, width, pavers,
          { surface: 'asphalt' });
        report.paving.push(floor);
        if (i % 2 === 0) part(lot, null, 0, top + .003, width / 2 - .37, step * .64, .014, .10, pavedLine);
      }
    }

    function record(spec: Building, lot: Lot, x: number, y: number, z: number, depth: number, colliderId: string, wallColliderId?: string): void {
      report.landmarks.push({ ...spec, colliderId, wallColliderId,
        roof: localToWorld(lot, x, y, z).toArray(),
        front: localToWorld(lot, x, y * .52, z + depth / 2 + 9).toArray(),
      });
    }

    function startStructure(spec: Building, lot: Lot, revision = 51): Structure {
      const id = `v${revision}_${spec.id}`;
      const group = new THREE.Group();
      group.name = `${id}_upper`;
      group.position.copy(lot.position);
      group.quaternion.copy(lot.rotation);
      root.add(group);
      return { id, group, batches: new Map(), colliders: [], memberIds: [], supportIds: [] };
    }

    function finishStructure(spec: Building, lot: Lot, structure: Structure, width: number, depth: number): void {
      flush(structure.batches, structure.group);
      destructibles.addCityStructure({
        id: structure.id, regionId, cityId: region.def.cityId, label: spec.name,
        base: lot.position, quaternion: lot.rotation, group: structure.group,
        structuralColliders: structure.colliders, supportIds: structure.supportIds, memberIds: structure.memberIds,
        width, depth, height: spec.height, failedSupports: 2,
      });
    }

    function addSupport(lot: Lot, structure: Structure, index: number, x: number, z: number,
      height: number, width: number, material: THREE.Material, industrial = false) {
      const id = `${structure.id}_support_${index}`;
      const item = destructibles.addCityMember({
        id, regionId, cityId: region.def.cityId, structureId: structure.id, role: 'support',
        center: localToWorld(lot, x, FOUNDATION_TOP + height / 2, z), quaternion: lot.rotation,
        size: [width, height, width], material,
        materialKey: industrial ? 'heavy_steel' : 'reinforced_concrete', health: 56, resistance: 7,
      });
      structure.supportIds.push(id);
      structure.memberIds.push(id);
      report.colliders.push(item.colliderId);
      return item;
    }

    // The slab is the walkable structure. The curtain wall has no solid body behind it.
    function towerTier(lot: Lot, structure: Structure, id: string, face: THREE.Material,
      x: number, base: number, width: number, height: number, depth: number, cladding: number, tier: number): string {
      const rows = Math.ceil(height / 10);
      const pitch = height / rows;
      const slab = .34;
      const skin = .22;
      const trim = cladding === 2 ? concrete : cladding === 1 ? ochre : steel;
      // Flush trim is attached to the real slabs and piers, leaving the glass bay open when breached.
      const overhang = cladding === 1 ? .39 : .13;
      const pierWidth = cladding === 2 ? 1.08 : .76;
      let roofId = '';
      for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
        part(lot, `${id}_pier_${dx}_${dz}`, x + dx * (width / 2 - 1.25), base,
          dz * (depth / 2 - 1.25), pierWidth, height - slab, pierWidth, trim, { structure });
      }
      for (let row = 0; row < rows; row++) {
        const windows = [];
        const bottom = base + row * pitch;
        const slabId = row === rows - 1 ? id : `${id}_slab_${row}`;
        roofId = part(lot, slabId, x, bottom + pitch - slab, 0, width + overhang * 2,
          slab, depth + overhang * 2, trim, { structure });
        for (const side of ['front', 'back', 'left', 'right'] as const) {
          const alongX = side === 'front' || side === 'back';
          const sign = side === 'front' || side === 'left' ? -1 : 1;
          const span = alongX ? width : depth - 2 * skin;
          const columns = Math.ceil(span / 12);
          const bay = span / columns;
          const yaw = alongX ? (sign < 0 ? 0 : Math.PI) : -sign * Math.PI / 2;
          const quaternion = lot.rotation.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
          for (let col = 0; col < columns; col++) {
            const offset = (col + .5) * bay - span / 2;
            const localX = x + (alongX ? offset : sign * (width - skin) / 2);
            const localZ = alongX ? sign * (depth - skin) / 2 : offset;
            const member = destructibles.addCityMember({
              id: `${structure.id}_${id}_${side}_${row}_${col}`,
              regionId, cityId: region.def.cityId, structureId: structure.id, role: 'cladding',
              center: localToWorld(lot, localX, bottom + (pitch - slab) / 2, localZ), quaternion,
              size: [bay, pitch - slab, skin], material: face, health: 32, resistance: 8, curtainWall: true,
            });
            structure.memberIds.push(member.id);
            report.colliders.push(member.colliderId);
            windows.push(member);
          }
        }
        interiors?.add(`interior_${id}_${row}`, regionId, structure.group, 'office',
          x, bottom, width, depth, pitch - slab, cladding + tier + row, windows);
      }
      return roofId;
    }

    function podium(lot: Lot, structure: Structure, width: number, depth: number, top: number,
      front: Entrance[], rear: Entrance, industrial: boolean, faceMaterial: THREE.Material,
      finish?: THREE.Material): string | undefined {
      const members = finish ?? (industrial ? shutter : concrete);
      const thickness = industrial ? .29 : .40;
      const clearHeight = top - FOUNDATION_TOP;
      let breachCollider: string | undefined;

      function section(name: string, x: number, bottom: number, z: number, span: number, height: number,
        yaw: number, breach = false): void {
        const id = `${structure.id}_${name}`;
        const quaternion = lot.rotation.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
        const item = destructibles.addCityMember({
          id, regionId, cityId: region.def.cityId, structureId: structure.id, role: 'cladding',
          center: localToWorld(lot, x, bottom + height / 2, z), quaternion,
          size: [span, height, thickness], material: breach ? loadingPanel : members,
          materialKey: industrial || breach ? 'heavy_steel' : 'reinforced_concrete',
          ...(breach ? { health: 39, resistance: 6 } : {}),
        });
        structure.memberIds.push(id);
        report.colliders.push(item.colliderId);
        if (breach) {
          breachCollider = item.colliderId;
          if (regionId === 'central') {
            const rails: THREE.BufferGeometry[] = [];
            const rail = (x: number, y: number, w: number, h: number, z = 0, d = .13) =>
              rails.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
            for (const side of [-1, 1]) {
              rail(side * (span / 2 - .055), 0, .11, height);
              rail(0, side * (height / 2 - .08), span, .16);
              rail(side * .060, 0, .095, height);
              rail(side * .24, 1.2 - height / 2, .05, .56, thickness / 2 + .05, .09);
            }
            rail(0, .98 - height / 2, span, .055);
            const casing = item.mesh.children[0] as THREE.Mesh;
            casing.geometry.dispose();
            casing.geometry = mergeGeometries(rails); casing.material = darkMetal;
            rails.forEach(g => g.dispose());
            item.mesh.add(new THREE.Mesh(new THREE.PlaneGeometry(span - .15, height - .16), lobbyGlass));
            item.mesh.userData.glassCladding = true;
            report.drawCalls++;
            return;
          }
          const barrierStripe = new THREE.Mesh(new THREE.BoxGeometry(span - .42, .10, .025), pavedLine);
          barrierStripe.position.set(0, .82 - height / 2, thickness / 2 + .014);
          item.mesh.add(barrierStripe);
          report.drawCalls++;
          return;
        }
        if (industrial || finish || height < 3) return;

        // Glass stays with its cladding member so it cannot cover a broken opening.
        // A low sill and real mullions frame the furnished lobby behind each breakable pane.
        const paneHeight = Math.min(height - .56, 5.4);
        const sill = .43, lower = -height / 2;
        const beam = (x: number, y: number, w: number, h: number) => {
          const geometry = new THREE.BoxGeometry(w, h, thickness);
          scaleCladdingUVs(geometry, members, w, h, thickness);
          return geometry.translate(x, y, 0);
        };
        const crown = height - paneHeight - sill;
        const pieces = [beam(0, lower + sill / 2, span, sill),
          beam(0, height / 2 - crown / 2, span, crown)];
        const bays = Math.max(1, Math.round(span / 2.65));
        for (let i = 0; i <= bays; i++) {
          pieces.push(beam((i / bays - .5) * (span - .12), lower + sill + paneHeight / 2, .12, paneHeight));
        }
        pieces.push(beam(0, lower + sill + paneHeight * .7, span - .12, .085));
        const casing = item.mesh.children[0] as THREE.Mesh;
        casing.geometry.dispose();
        casing.geometry = mergeGeometries(pieces);
        pieces.forEach(g => g.dispose());
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(span - .12, paneHeight), lobbyGlass);
        glass.position.y = lower + sill + paneHeight / 2;
        item.mesh.add(glass);
        item.mesh.userData.glassCladding = true;
        report.drawCalls++;
      }

      function endWall(side: 1 | -1, entrances: Entrance[]): void {
        const face = side > 0 ? 'front' : 'rear';
        const z = side * (depth / 2 - thickness / 2);
        const yaw = side > 0 ? 0 : Math.PI;
        let edge = -width / 2;
        for (const [index, entrance] of entrances.entries()) {
          const left = entrance.x - entrance.width / 2;
          section(`${face}_side_${index}`, (left + edge) / 2, FOUNDATION_TOP, z, left - edge, clearHeight, yaw);
          section(`${face}_lintel_${index}`, entrance.x, FOUNDATION_TOP + entrance.height, z,
            entrance.width, clearHeight - entrance.height, yaw);
          if (entrance.breach) section('panel', entrance.x, FOUNDATION_TOP, z, entrance.width - .04, entrance.height - .035, yaw, true);
          edge = entrance.x + entrance.width / 2;
        }
        section(`${face}_side_end`, (width / 2 + edge) / 2, FOUNDATION_TOP, z, width / 2 - edge, clearHeight, yaw);
      }

      endWall(1, front);
      endWall(-1, [rear]);
      for (const side of [-1, 1]) {
        section(side < 0 ? 'west' : 'east', side * (width / 2 - thickness / 2), FOUNDATION_TOP, 0,
          depth - 2 * thickness, clearHeight, side * Math.PI / 2);
      }

      const postWidth = industrial ? 1.06 : 1.48;
      const postX = width / 2 - 4.3;
      const postZ = depth / 2 - 4.7;
      for (const [index, [x, z]] of [[-postX, postZ], [postX, postZ], [-postX, -postZ], [postX, -postZ]].entries()) {
        const item = addSupport(lot, structure, index, x, z, clearHeight, postWidth,
          industrial ? steel : members, industrial);
        const marker = new THREE.Mesh(new THREE.BoxGeometry(postWidth + .036, .48, postWidth + .036), ochre);
        marker.position.y = 1.45 - clearHeight / 2;
        item.mesh.add(marker);
        report.drawCalls++;
      }
      return breachCollider;
    }

    if (regionId === 'central') {
      for (const tower of towers) {
        const lot = lotAt(region, tower.x, tower.z);
        const first = tower.tiers[0];
        const approach = tower.entryYaw !== undefined;
        if (tower.entryYaw !== undefined) {
          lot.rotation.multiply(new THREE.Quaternion().setFromAxisAngle(UP, tower.entryYaw));
        }
        const [,high]=footprintGround(lot.position,lot.rotation,first[0]+.26,first[1]+.26);
        lot.position.addScaledVector(lot.position.clone().normalize(),Math.max(0,high+.09-FOUNDATION_TOP));
        const structure = startStructure(tower, lot, approach ? 52 : 51);
        // The upper curtain walls share one instanced draw per tower.
        report.drawCalls++;
        const face = facades[tower.cladding];
        founded(lot, `${tower.id}_base`, first[0], first[1]);
        const gate = podium(lot, structure, first[0], first[1], first[2] - .42,
          [{ x: 0, width: approach ? 4.8 : 6.4, height: 3.85, breach: true }],
          { x: 0, width: 4, height: 3.65 }, false, face);
        part(lot, `${tower.id}_tier_0`, 0, first[2] - .42, 0, first[0], .42, first[1], concrete, { structure });
        if (tower.id === 'cobalto') panel(lot, 0, 5.34, first[1] / 2 + .052, 13, 1.62, 0, signs, 1, 1, 0, structure);

        if (tower.id === 'cobalto') {
          // A narrower office bar rises beside the main shaft, sharing its podium and leaving two usable terraces.
          towerTier(lot, structure, 'cobalto_ala_este', face, 13.2, first[2], 10.2, 71, 19, 0, 1);
          towerTier(lot, structure, 'cobalto_ala_alta', face, 11.6, first[2]+71, 6.8, 19, 14, 0, 2);
        }
        if (tower.id === 'prisma') {
          // A terraced limestone shoulder carries the copper ribs up the side of the taller office shaft.
          towerTier(lot, structure, 'prisma_galeria', face, -14.2, first[2], 7.5, 63, 25, 1, 1);
          towerTier(lot, structure, 'prisma_galeria_alta', face, -12.7, first[2]+63, 4.3, 25, 17, 1, 2);
          for (const side of [-1, 1]) {
            for (let bay = 0; bay < 4; bay++) {
              const px = -9.6 + bay * 8.4;
              const end = 113 - Math.abs(bay - 2) * 11;
              part(lot, `prisma_contrafuerte_${side}_${bay}`, px, first[2], side * 11.52,
                1.65, end, 1.24, decoStone, { structure });
              part(lot, `prisma_nervio_${side}_${bay}`, px, first[2], side * 12.20,
                .52, end - 1.6, .26, agedCopper, { structure, surface: 'metal' });
            }
          }
          // Open gallery on the front plinth: its columns leave the glazed entrance reachable from the sidewalk.
          const [galleryGround] = footprintGround(lot.position,lot.rotation, 33.2, 34.4);
          const galleryBase = Math.min(-.35, galleryGround - .25);
          part(lot, 'prisma_galeria_acceso', 0, galleryBase, 15.32, 33.2,
            FOUNDATION_TOP-galleryBase, 3.45, decoStone);
          for (const cx of [-15, -6.3, 6.3, 15]) {
            part(lot, `prisma_columna_${cx}`, cx, FOUNDATION_TOP, 16.35, .85,
              4.66, .85, decoStone, { structure });
          }
          part(lot, 'prisma_marquesina', 0, FOUNDATION_TOP+4.66, 15.28,
            32.8, .58, 3.30, agedCopper, { structure, surface: 'metal' });
        }

        let base = first[2];
        for (let i = 1; i < tower.tiers.length; i++) {
          const [w, d, h, x = 0] = tower.tiers[i];
          const body = towerTier(lot, structure, `${tower.id}_tier_${i}`, face, x, base, w, h, d, tower.cladding, i);
          if (tower.id==='cobalto') {
            // A pale folded edge picks out each offset volume against the darker curtain wall.
            const edge = x + (i % 2 ? -1 : 1) * (w/2 - .52);
            for (const side of [-1,1]) {
              part(lot,`cobalto_aleta_${i}_${side}`,edge,base,side*(d/2+.35),
                .47,h,.88,silverFin,{structure,surface:'metal'});
              part(lot,`cobalto_aleta_borde_${i}_${side}`,edge+(i%2 ? .60 : -.60),base,
                side*(d/2+.17),.23,h,.46,steel,{structure,surface:'metal'});
            }
          }
          base += h;
          if (i === tower.tiers.length - 1) {
            if (tower.id === 'cobalto' || tower.id === 'darsena') paintedRoof(lot, x, base, 0, structure);
            record(tower, lot, x, base, 0, d, body, gate);
            part(lot, `${tower.id}_access`, x + w/2 - 2, base, -d/2 + 2,
              2, 1.55, 2.35, darkMetal, { surface: 'metal', structure });
            if (tower.id==='cobalto') {
              for(const side of [-1,1]) {
                const cx=x+side*(w/2-.48), near=d/2-.66, far=-near;
                const height=side<0?18.8:13.4;
                crownBeam(lot,structure,`aguja_${side}`,new THREE.Vector3(cx,base,far),new THREE.Vector3(cx,base+height,far),.55,.62,steel);
                crownBeam(lot,structure,`diagonal_${side}`,new THREE.Vector3(cx,base+.26,near),new THREE.Vector3(cx,base+height,far),.52,.53,steel);
                for(let level=2;level<height-1.6;level+=2.65) {
                  const end=THREE.MathUtils.lerp(near,far,level/height);
                  part(lot,null,cx,base+level,(end+far)/2,.2,.18,end-far,steel,{structure});
                }
              }
            } else if(tower.id==='prisma') {
              const edge = -d/2 + 1.5;
              const ridge = new THREE.Vector3(x + 2.7, base + 28.5, edge);
              for (const [corner, px] of [x - w/2 + 1.1, x + w/2 - 1.2].entries()) {
                part(lot, `prisma_remate_${corner}`, px, base, edge, 2.1, 4.1, 2.65, decoStone, { structure });
                crownBeam(lot, structure, `radio_${corner}`, new THREE.Vector3(px,base+4.1,edge), ridge, .74,.86,agedCopper);
              }
              crownBeam(lot, structure, 'contraflecha', new THREE.Vector3(x + 2.7,base,edge+4.7), ridge, .61,.74,agedCopper);
              crownBeam(lot, structure, 'asta', new THREE.Vector3(ridge.x,base,edge), ridge, .70,.76,agedCopper);
            }
            if (tower.id==='cobalto' || tower.id==='lucerna') {
              const px=x-w/2+2.1, pz=d/2-2.1;
              const mast=tower.id==='cobalto'?15.5:6.8;
              part(lot, `${tower.id}_antenna_base`,px,base,pz,1.65,1.85,1.65,darkMetal,{surface:'metal',structure});
              part(lot, `${tower.id}_antenna`,px,base+1.85,pz,.36,mast,.36,steel,{surface:'metal',structure});
              for (let y=2.7;y<mast;y+=2.1) {
                part(lot,null,px,base+y,pz,1.35,.10,.14,ochre,{structure});
              }
            } else {
              // Screen the roof plant along one edge. The central landing area stays clear.
              const px=x-w*.5+1.45, width=2.3, depth=d*.53;
              part(lot,`${tower.id}_roof_plant`,px,base,0,width,2.5,depth,darkMetal,{surface:'metal',structure});
              for(let y=.22;y<2.45;y+=.32) for(const side of [-1,1]) {
                part(lot,null,px+side*(width/2+.025),base+y,0,.12,.13,depth+.12,steel,{structure});
              }
            }
          }
        }
        interiors?.add(`interior_${tower.id}_vestibulo`, regionId, structure.group, 'lobby',
          0, FOUNDATION_TOP, first[0], first[1], first[2] - .42 - FOUNDATION_TOP, tower.cladding);
        finishStructure(tower, lot, structure, first[0], first[1]);
        if (approach) {
          const sidewalkEdge = 22.75;
          const approachEnd = Math.abs(tower.x) - first[1] / 2 - .26;
          pave(`acceso_${tower.id}`, Math.sign(tower.x) * (sidewalkEdge + approachEnd) / 2,
            tower.z, approachEnd - sidewalkEdge, 4.2);
        }
      }
      pave('paseo_cobalto', -35.7, -123, 24, 5);
      pave('paseo_prisma', 35.7, -123, 24, 5);
    } else if (regionId === 'forja_sur') {
      const spec = district.landmarks[0];
      const lot = lotAt(region, spec.x, spec.z);
      const structure = startStructure(spec, lot);
      founded(lot, 'nave_cimiento', 47, 30);
      const gate = podium(lot, structure, 47, 30, 12,
        [{ x: -15, width: 8.5, height: 8.25 }, { x: 0, width: 6.4, height: 4.8, breach: true }],
        { x: 0, width: 6, height: 5.4 }, true, shutter);
      part(lot, 'nave_techumbre', 0, 12, 0, 45, 2.4, 27, darkMetal, { surface: 'metal', structure });
      const deck = part(lot, 'central_tecnica', 10, 14.4, 0, 18, 3.6, 13, ochre, { surface: 'metal', structure });
      for (const [x, width, y] of [[-15, 8.5, 8.45], [0, 6.4, 5]]) {
        part(lot, null, x, y, 15.04, width + .44, .30, .16, ochre, { structure });
      }
      panel(lot, -11, 10.23, 15.05, 14, 1.75, 0, signs, 1, 1, 1, structure);
      record(spec, lot, 10, spec.height, 0, 13, deck, gate);
      finishStructure(spec, lot, structure, 47, 30);
      const other = district.landmarks[1];
      for (const [index, [dx, height]] of [[0, 28.25], [18, 23.5], [35, 20]].entries()) {
        const silo = { id: `silo_fundicion_${index + 1}`, name: `Silo de la Fundición ${index + 1}`,
          x: other.x + dx, z: other.z, height: height + .75 };
        const siloLot = lotAt(region, silo.x, silo.z);
        const tank = startStructure(silo, siloLot);
        founded(siloLot, `silo_base_${dx}`, 14, 14, darkMetal);
        // Round skins use several inscribed box strips. The steel cap defines a square roof deck.
        part(siloLot, `silo_${dx}`, 0, 0, 0, 12, height, 12, steel, { shape: 'cylinder', surface: 'metal', structure: tank });
        for (const y of [height * .26, height * .61]) {
          part(siloLot, null, 0, y, 0, 12.24, .38, 12.24, ochre, { shape: 'cylinder', structure: tank });
        }
        const top = part(siloLot, `silo_cubierta_${dx}`, 0, height, 0, 12.2, .75, 12.2, darkMetal, { surface: 'metal', structure: tank });
        if (index === 0) record(other, siloLot, 0, other.height, 0, 12.2, top);
        finishStructure(silo, siloLot, tank, 12, 12);
      }
      const chimney = { id: 'chimenea_fundicion', name: 'Chimenea de la Fundición', x: 100, z: -108, height: 51 };
      const chimneyLot = lotAt(region, chimney.x, chimney.z);
      const stack = startStructure(chimney, chimneyLot);
      founded(chimneyLot, 'chimenea_base', 9, 9);
      part(chimneyLot, 'chimenea', 0, 0, 0, 7.4, chimney.height, 7.4, kiln,
        { shape: 'cylinder', cylinderTop: 3, surface: 'concrete', structure: stack });
      for (const y of [14, 48.5]) {
        part(chimneyLot, null, 0, y, 0, 7.5, 1, 7.5, darkMetal, { shape: 'cylinder', structure: stack });
      }
      finishStructure(chimney, chimneyLot, stack, 7.4, 7.4);

      const workshop = { id: 'taller_fundicion', name: 'Taller de la Fundición', x: -72, z: -106, height: 13.5 };
      const workshopLot = lotAt(region, workshop.x, workshop.z);
      const shop = startStructure(workshop, workshopLot);
      founded(workshopLot, 'taller_base', 33, 29);
      podium(workshopLot, shop, 33, 29, 6,
        [{ x: 0, width: 5.4, height: 4.1, breach: true }], { x: 0, width: 4.4, height: 3.8 },
        true, shutter, kiln);
      part(workshopLot, 'taller_fundicion', 0, 6, 0, 33, 6, 29, kiln, { structure: shop });
      part(workshopLot, 'taller_cubierta', 0, 12, 0, 33.5, 1.5, 29.5, darkMetal, { surface: 'metal', structure: shop });
      for (const x of [-10, 0, 10]) panel(workshopLot, x, 7.2, 14.55, 8, 4, 0, facades[2], 1, 1, undefined, shop);
      finishStructure(workshop, workshopLot, shop, 33, 29);
      pave('patio_laminacion', 26.6, -81, 31, 7);
      pave('muelle_laminacion', 64, -82.5, 43.8, 9);
      pave('paseo_fundicion', -25.6, -83, 34, 5);
    } else if (regionId === 'puerto_delta') {
      const dock = district.landmarks[0];
      const lot = lotAt(region, dock.x, dock.z);
      lot.rotation.multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI));
      const structure = startStructure(dock, lot, 52);
      founded(lot, 'muelle_oeste_cimiento', 26, 20);
      const gate = podium(lot, structure, 26, 20, 5.45,
        [{ x: 0, width: 5.2, height: 4.25, breach: true }],
        { x: 0, width: 4.6, height: 4.1 }, true, shutter);
      part(lot, 'muelle_oeste_oficinas', 0, 5.45, 0, 26, 12.15, 20, concrete, { structure });
      const roofId = part(lot, 'muelle_oeste_azotea', 0, 17.6, 0, 26.2, .4, 20.2, darkMetal,
        { surface: 'metal', structure });
      for (const x of [-8.6, 0, 8.6]) {
        panel(lot, x, 13.9, 10.025, 6.25, 4.95, 0, facades[1], 1, 1, undefined, structure);
        panel(lot, x, 13.9, -10.025, 6.25, 4.95, Math.PI, facades[1], 1, 1, undefined, structure);
      }
      part(lot, null, 0, 4.56, 10.085, 6.15, .36, .16, ochre, { structure });
      panel(lot, 0, 6.95, 10.027, 10.6, 1.28, 0, signs, 1, 1, 3, structure);
      record(dock, lot, 0, dock.height, 0, 20, roofId, gate);
      interiors?.add('interior_muelle_almacen', regionId, structure.group, 'warehouse',
        0, FOUNDATION_TOP, 26, 20, 5.45 - FOUNDATION_TOP, 0);
      finishStructure(dock, lot, structure, 26, 20);
    } else {
      const market = district.landmarks[0], house = district.landmarks[1];
      const lot = lotAt(region, market.x, market.z);
      const gallery = startStructure(market, lot, 52);
      founded(lot, 'galeria_base', 23, 12, concrete);
      for (const x of [-10.2, -5.1, 0, 5.1, 10.2]) {
        for (const z of [-5, 5]) {
          const item = addSupport(lot, gallery, gallery.supportIds.length, x, z,
            4.2 - FOUNDATION_TOP, .7, plaster[0]);
          const marker = new THREE.Mesh(new THREE.BoxGeometry(.95, .33, .95), pottery);
          marker.position.y = 1.815;
          item.mesh.add(marker);
          report.drawCalls++;
        }
      }
      part(lot, 'galeria_alero', 0, 4.2, 0, 23, .44, 12, pottery, { structure: gallery });
      const canopy = part(lot, 'galeria_azotea', 0, 4.64, -.7, 21, 1.66, 8.8, plaster[1], { structure: gallery });
      panel(lot, 0, 4.45, 6.04, 8, .76, 0, signs, 1, 1, 2, gallery);
      for (let i = 0; i < 4; i++) {
        part(lot, null, (i - 1.5) * 5.1, 3.58, 6.58, 4.3, .14, 2.15, awning[i % 3], { structure: gallery });
        part(lot, null, (i - 1.5) * 5.1, 3.34, 7.56, 4.3, .27, .10, awning[i % 3], { structure: gallery });
      }
      record(market, lot, 0, market.height, -.7, 12, canopy);
      const stalls = [[-7.65, 2.9], [-2.55, -2.9], [7.65, -2.9]];
      stalls.forEach(([x, z], i) => {
        part(lot, `puesto_${i}`, x, .2, z, 2.25, .82, 1.25, pottery, { structure: gallery });
        part(lot, null, x, 1.02, z, 2.4, .12, 1.4, awning[i], { structure: gallery });
        for (const [dx, dz] of [[-.62, -.25], [0, .21], [.62, -.16]]) {
          part(lot, null, x + dx, 1.14, z + dz, .46, .22, .48, ochre, { structure: gallery });
          for (const shift of [-.13, .13]) {
            const produce = new THREE.SphereGeometry(.092, 6, 4);
            addAt(produce, awning[(i + (shift > 0 ? 1 : 2)) % 3], lot, x + dx + shift, 1.40, z + dz, 0, gallery);
          }
        }
      });
      finishStructure(market, lot, gallery, 23, 12);

      const housePlots = [[house.x, house.z, 10], [-96, 31, 8.5], [-78, -22, 12.3],
        [75, 27, 9.8], [94, 30, 7.9], [97, -24, 8.4]];
      for (let i = 0; i < housePlots.length; i++) {
        const [x, z, height] = housePlots[i];
        const h = lotAt(region, x, z);
        const w = 15 + i % 3, d = 12 + (i + 1) % 3;
        const landmark = i === 0;
        const spec = landmark ? house : { id: `patios_${i + 1}`, name: `Casa de los Patios ${i + 1}`, x, z, height };
        const structure = startStructure(spec, h, landmark ? 52 : 51);
        const podiumTop = landmark ? 3.65 : 3.25;
        const wall = plaster[i % plaster.length];
        founded(h, `patio_cimiento_${i}`, w, d);
        const gate = podium(h, structure, w, d, podiumTop,
          [{ x: 0, width: landmark ? 2.65 : 3.4, height: landmark ? 2.48 : 2.6, breach: true }],
          { x: 0, width: landmark ? 2.6 : 3.2, height: landmark ? 2.4 : 2.6 }, false, darkMetal, wall);
        part(h, `patio_${i}`, 0, podiumTop, 0, w, height - .28 - podiumTop, d, wall, { structure });
        for (let floor = 1; floor <= Math.floor((height - 1) / 3); floor++) {
          for (const ux of [-w*.28, 0, w*.28]) {
            const y = floor * 3 - .55;
            if (y < podiumTop) continue;
            panel(h, ux, y, d/2 + .03, 1.95, 1.42, 0, darkMetal, 1, 1, undefined, structure);
            part(h, null, ux, y - .76, d/2 + .18, 2.2, .12, .55, plaster[3], { structure });
            part(h, null, ux - 1.03, y - .77, d/2 + .09, .14, 1.5, .21, awning[i % 3], { structure });
          }
        }
        part(h, null, 0, 2.9, d/2 + .62, 7.6, .16, 1.35, awning[i % 3], { structure });
        const top = part(h, `patio_cubierta_${i}`, 0, height - .28, 0, w + .26, .28, d + .26, pottery, { structure });
        if (landmark) record(house, h, 0, height, 0, d, top, gate);
        finishStructure(spec, h, structure, w, d);
      }
      pave('corredor_azahar', 74, -12.5, 27, 5);
      pave('paseo_patios', -74, 12.6, 27, 5);
    }
    flush(batches, root);
    return report;
  }

  return (Object.keys(CITY_DISTRICTS) as DistrictRegion[]).map(build);
}
