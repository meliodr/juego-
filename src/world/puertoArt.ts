import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getProceduralTextures } from '../graphics/textures';
import { CollisionWorld } from './collision';
import { type DestructibleItem, type DestructibleSystem } from './destructibles';
import { placeOnSphere } from './planet';
import { type RegionManager } from './regionManager';

export interface PuertoArtReport {
  frontPanels: number;
  breachPanelId: string | null;
  colliderIds: string[];
  staticDrawCalls: number;
  panelDrawCalls: number;
}

type Batch = Map<THREE.Material, THREE.BufferGeometry[]>;

function addToBatch(batch: Batch, material: THREE.Material, geometry: THREE.BufferGeometry): void {
  let parts = batch.get(material);
  if (!parts) {
    parts = [];
    batch.set(material, parts);
  }
  parts.push(geometry);
}

function flushBatch(batch: Batch, group: THREE.Object3D, castShadow: boolean): number {
  let drawCalls = 0;
  for (const [material, parts] of batch) {
    const geometry = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    if (!geometry) throw new Error('Las piezas del lote portuario tienen atributos incompatibles');
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    drawCalls++;
  }
  return drawCalls;
}

function signMaterial(): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#163137';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#d8ad62';
  ctx.fillRect(0, 0, 512, 7);
  ctx.fillRect(20, 28, 4, 75);
  ctx.fillStyle = '#f7eed5';
  ctx.font = 'bold 48px system-ui';
  ctx.fillText('PUERTO DELTA', 43, 68);
  ctx.font = '500 18px system-ui';
  ctx.fillText('ALMACÉN  02', 45, 101);
  ctx.textAlign = 'right';
  ctx.fillText('PASEO  DE  LA  BAHÍA', 484, 101);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: texture, roughness: 0.73, emissive: 0xad986c, emissiveMap: texture, emissiveIntensity: 0.18,
  });
}

/** Details stay with their owning panel so breaking or restoring it changes the entire facade. */
export function attachPuertoArt(regions: RegionManager, destructibles: DestructibleSystem): PuertoArtReport {
  const regionId = 'puerto_delta';
  const region = regions.getRegion(regionId);
  const frame = region.def.frame;
  const texture = getProceduralTextures();
  const masonry = new THREE.MeshStandardMaterial({
    color: 0xc5ac90, map: texture.concreteWarm, bumpMap: texture.concreteBump, bumpScale: 0.034, roughness: 0.89,
  });
  const brick = new THREE.MeshStandardMaterial({ color: 0xa36551, map: texture.concreteWarm, roughness: 0.9 });
  const tintedGlass = new THREE.MeshStandardMaterial({
    color: 0x52808a, roughness: 0.22, metalness: 0.35, emissive: 0x34636e, emissiveIntensity: 0.12,
  });
  const deepGlass = new THREE.MeshStandardMaterial({ color: 0x142d36, roughness: 0.35, metalness: 0.28 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x223d42, roughness: 0.56, metalness: 0.38 });
  const roof = new THREE.MeshStandardMaterial({
    color: 0x7d9896, map: texture.containerCorrugated, roughness: 0.61, metalness: 0.37,
  });
  const door = new THREE.MeshStandardMaterial({
    color: 0x8aada9, map: texture.containerCorrugated, metalness: 0.35, roughness: 0.66,
  });
  const setback = new THREE.MeshStandardMaterial({ color: 0x2d443f, roughness: 0.93 });
  const plaster = new THREE.MeshStandardMaterial({ color: 0xdad2bc, roughness: 0.79 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x777c7a, map: texture.concreteDark, roughness: 0.88 });
  const paving = new THREE.MeshStandardMaterial({
    color: 0xaaa497, map: texture.asphaltSidewalk, bumpMap: texture.concreteBump, bumpScale: 0.022, roughness: 0.94,
  });
  const paint = new THREE.MeshStandardMaterial({ color: 0xd5ba76, roughness: 0.87 });
  const palePaint = new THREE.MeshStandardMaterial({ color: 0xc9ddd6, roughness: 0.86 });
  const terracotta = new THREE.MeshStandardMaterial({ color: 0x9a6052, roughness: 0.85 });
  const headlamp = new THREE.MeshStandardMaterial({
    color: 0xf9e6ba, emissive: 0xffd390, emissiveIntensity: 1.6, roughness: 0.5,
  });
  const wood = new THREE.MeshStandardMaterial({ color: 0x96694d, roughness: 0.82 });
  const dirt = new THREE.MeshStandardMaterial({ color: 0x514438, roughness: 1 });
  const foliage = new THREE.MeshStandardMaterial({ color: 0x4c6851, roughness: 1, flatShading: true });

  // Upgrade the original approach slabs in place to retain their tested collider planes.
  const patchStart = new THREE.Vector3();
  placeOnSphere(frame, 32, 0, 8, patchStart);
  for (const child of region.group.children) {
    if (!(child instanceof THREE.Mesh) || !(child.geometry instanceof THREE.BoxGeometry)) continue;
    const { width, height, depth } = child.geometry.parameters;
    if (width === 36 && height === 0.4 && depth === 24 &&
        child.position.clone().sub(patchStart).dot(frame.right) > 0) child.material = paving;
  }

  const root = new THREE.Group();
  root.name = 'Puerto Delta · Almacén 02 y paseo V49';
  region.group.add(root);
  const solidBatch: Batch = new Map();
  const paintedBatch: Batch = new Map();
  const colliderIds: string[] = [];
  const where = new THREE.Vector3();
  const orient = new THREE.Quaternion();
  const local = new THREE.Vector3();

  // Preserve the current approach and use the exact road surface under fixtures.
  function surfaceAt(x: number, z: number): { pos: THREE.Vector3; quat: THREE.Quaternion } {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    placeOnSphere(frame, x, 0, z, pos, quat);
    let height = pos.length();
    for (const collider of region.staticColliders) {
      if (collider.tag !== 'road') continue;
      local.copy(pos).sub(collider.origin).applyQuaternion(collider.invQuat);
      if (local.x < collider.minX || local.x > collider.maxX || local.z < collider.minZ || local.z > collider.maxZ) continue;
      local.y = collider.maxY;
      local.applyQuaternion(collider.quat).add(collider.origin);
      if (local.length() <= height) continue;
      height = local.length();
      quat.copy(collider.quat);
    }
    pos.setLength(height);
    return { pos, quat };
  }

  function part(
    name: string, x: number, y: number, z: number, width: number, height: number, depth: number,
    material: THREE.Material, type: 'road' | 'building' | 'detail', restingOnPavement = false,
  ): void {
    if (restingOnPavement) {
      const support = surfaceAt(x, z);
      orient.copy(support.quat);
      where.set(0, y + height / 2, 0).applyQuaternion(orient).add(support.pos);
    } else {
      placeOnSphere(frame, x, y + height / 2, z, where, orient);
    }
    const geometry = new THREE.BoxGeometry(width, height, depth);
    geometry.applyQuaternion(orient);
    geometry.translate(where.x, where.y, where.z);
    addToBatch(type === 'detail' ? paintedBatch : solidBatch, material, geometry);
    if (type === 'detail') return;
    const id = `puerto_art_${name}`;
    regions.addStaticCollider(regionId, CollisionWorld.makeOrientedBox({
      id, center: where.clone(), quat: orient.clone(), hx: width / 2, hy: height / 2, hz: depth / 2,
      surface: material === steel || material === roof ? 'metal' : 'concrete', isSolid: true,
      isClimbableRoof: true, tag: type,
    }));
    colliderIds.push(id);
  }

  // Align the entry court with the existing walkway. Low slabs leave the route clear.
  for (let col = 0; col < 5; col++) {
    const x = 40 + col * 7.2;
    part(`apron_${col}`, x, -0.16, 24.1, 7.26, 0.43, 8.3, paving, 'road');
    const seamZ = 21.6 + (col % 2) * 0.07;
    part(`seam_${col}`, x, 0.008, seamZ, 7.15, 0.009, 0.035, stone, 'detail', true);
  }

  // The glazed storefront pattern belongs to the local facade. The loading door is a breaching panel.
  const target = new THREE.Vector3();
  placeOnSphere(frame, 51.5, 6.06, 28, target);
  const panels = [...destructibles.items.values()].filter(item =>
    item.regionId === regionId && /_shell_.*_front_1_\d+$/.test(item.id));
  panels.sort((a, b) => a.basePos.distanceToSquared(target) - b.basePos.distanceToSquared(target));
  const warehouse = panels[0]?.id.replace(/_front_\d+_\d+$/, '');
  const building = warehouse ? [...destructibles.items.values()].filter(item => item.id.startsWith(`${warehouse}_`)) : [];
  const facade = building.filter(item => /_front_\d+_\d+$/.test(item.id));
  const loadingPanel = facade.find(item => item.id.endsWith('_front_0_2'));
  const panelSign = signMaterial();
  let panelDrawCalls = 0;

  function changeWallMaterial(item: DestructibleItem, material: THREE.Material): void {
    const wall = item.mesh.children[0];
    if (wall instanceof THREE.Mesh) wall.material = material;
  }

  for (const item of building) {
    if (/_roof_/.test(item.id)) {
      changeWallMaterial(item, roof);
      continue;
    }
    const coordinates = item.id.match(/_(front|back|left|right)_(\d+)_(\d+)$/);
    if (!coordinates) continue;
    const row = Number(coordinates[2]);
    const col = Number(coordinates[3]);
    changeWallMaterial(item, row === 0 ? brick : masonry);
    if (coordinates[1] !== 'front' && coordinates[1] !== 'right') continue;
    const details: Batch = new Map();
    const atFront = coordinates[1] === 'front';
    const width = (atFront ? item.halfExtents.x : item.halfExtents.z) * 2;
    const face = atFront ? item.halfExtents.z : item.halfExtents.x;

    function trim(x: number, y: number, extension: number, w: number, h: number, depth: number, material: THREE.Material): void {
      const geometry = new THREE.BoxGeometry(w, h, depth);
      if (atFront) geometry.translate(x, y, -face - extension);
      else {
        geometry.rotateY(-Math.PI / 2);
        geometry.translate(face + extension, y, x);
      }
      addToBatch(details, material, geometry);
    }

    trim(0, item.halfExtents.y - 0.14, 0.032, width, 0.22, 0.07, steel);
    trim(-width / 2 + 0.15, 0, 0.018, 0.24, item.halfExtents.y * 2 - 0.08, 0.05, plaster);
    if (row === 0) {
      // Only 2.875 m of this row are above grade. Center signage and door on that exposed section.
      trim(0, 1.2, 0.012, width - 0.24, 0.28, 0.03, stone);
      if (item === loadingPanel) {
        trim(0, 2.07, 0.015, 4.75, 2.16, 0.042, steel);
        trim(0, 2.11, 0.041, 4.44, 1.95, 0.023, door);
        trim(0, 2.73, 0.06, 1.05, 0.18, 0.018, paint);
      } else {
        trim(0, 2.21, 0.015, width * 0.68, 1.1, 0.05, steel);
        trim(0, 2.23, 0.043, width * 0.63, 0.92, 0.018, deepGlass);
        for (const x of [-1.12, 0, 1.12]) trim(x, 2.23, 0.062, 0.045, 0.92, 0.034, plaster);
      }
    } else {
      const hasSign = item.id.endsWith('_front_1_2');
      for (const y of hasSign ? [1.22] : [-0.98, 1.22]) {
        trim(0, y, 0.012, width - 0.86, 1.53, 0.032, steel);
        trim(0, y, 0.036, width - 1.06, 1.27, 0.019, (row + col) % 3 === 0 ? deepGlass : tintedGlass);
        trim(0, y - 0.72, 0.069, width - 0.72, 0.12, 0.124, plaster);
        trim(0, y + 0.62, 0.068, width - 0.84, 0.13, 0.11, stone);
        for (const x of [-width * 0.24, 0, width * 0.24]) trim(x, y, 0.054, 0.055, 1.29, 0.036, steel);
      }
      if (hasSign) {
        trim(0, -1.62, 0.084, width - 0.72, 1.28, 0.034, steel);
        const sign = new THREE.PlaneGeometry(width - 0.83, 1.14);
        sign.rotateY(Math.PI);
        sign.translate(0, -1.62, -face - 0.108);
        addToBatch(details, panelSign, sign);
      }
    }
    const panel = new THREE.Group();
    panel.name = `Detalle ${item.id}`;
    item.mesh.add(panel);
    panelDrawCalls += flushBatch(details, panel, false);
  }

  // Render and register the same volumes for the freestanding canopy and furnishings.
  for (const x of [45.8, 57.3]) {
    part(`porch_post_${x}`, x, 0, 24.05, 0.25, 3.07, 0.28, steel, 'building', true);
    part(`porch_foot_${x}`, x, 0, 24.05, 0.49, 0.21, 0.52, stone, 'building', true);
  }
  part('porch_roof', 51.55, 3.07, 25.45, 12.2, 0.24, 3.46, roof, 'building', true);
  part('porch_fascia', 51.55, 2.98, 23.73, 12.16, 0.38, 0.28, steel, 'building', true);
  for (const x of [47.5, 51.55, 55.6]) {
    part(`porch_diffuser_${x}`, x, 2.96, 25.45, 1.35, 0.045, 0.16, headlamp, 'detail', true);
    part(`loading_marker_${x}`, x, 0.012, 25.7, 0.06, 0.007, 3.13, paint, 'detail', true);
  }
  part('loading_threshold', 51.5, 0.013, 23.85, 8.12, 0.007, 0.08, paint, 'detail', true);

  for (const [x, z] of [[39, 23.5], [73, 13]]) {
    part(`lamp_base_${x}`, x, 0, z, 0.36, 0.12, 0.36, stone, 'building', true);
    part(`lamp_post_${x}`, x, 0.12, z, 0.13, 3.12, 0.13, steel, 'building', true);
    part(`lamp_cap_${x}`, x - 0.22, 3.22, z, 0.66, 0.13, 0.32, steel, 'building', true);
    part(`lamp_diffuser_${x}`, x - 0.33, 3.19, z, 0.33, 0.035, 0.21, headlamp, 'detail', true);
  }

  for (const z of [10, 15.6]) {
    part(`planter_${z}`, 75.5, 0, z, 1.6, 0.65, 3.6, terracotta, 'building', true);
    part(`planter_soil_${z}`, 75.5, 0.651, z, 1.48, 0.01, 3.42, dirt, 'detail', true);
    for (const dz of [-0.99, 0, 0.99]) {
      const support = surfaceAt(75.5, z + dz);
      const shrub = new THREE.IcosahedronGeometry(0.63, 0);
      shrub.scale(0.83, 0.62, 1);
      shrub.applyQuaternion(support.quat);
      const pos = new THREE.Vector3(0, 0.86, 0).applyQuaternion(support.quat).add(support.pos);
      addToBatch(paintedBatch, foliage, shrub.translate(pos.x, pos.y, pos.z));
    }
  }

  for (const z of [2.6, 5, 17.9]) {
    part(`promenade_bollard_${z}`, 78.1, 0, z, 0.24, 0.76, 0.24, steel, 'building', true);
    part(`promenade_cap_${z}`, 78.1, 0.71, z, 0.245, 0.057, 0.245, paint, 'detail', true);
  }
  for (const z of [3.6, 5.8, 8, 10.2, 12.4, 14.6, 16.8, 19, 21.2]) {
    part(`pedestrian_guide_${z}`, 67, 0.012, z, 0.13, 0.007, 1.03, palePaint, 'detail', true);
  }
  for (const x of [41.6, 60.8, 68.7]) {
    part(`drain_${x}`, x, 0.009, 26.85, 0.83, 0.011, 0.31, stone, 'detail', true);
    for (let slit = -3; slit <= 3; slit++) {
      part(`drain_${x}_${slit}`, x + slit * 0.11, 0.022, 26.85, 0.044, 0.004, 0.24, steel, 'detail', true);
    }
  }

  // The existing shells are hollow. A floor and cargo bench make the breach readable from both sides.
  part('interior_floor', 48, -0.18, 38, 27, 0.46, 19.6, paving, 'road');
  part('interior_spine', 51.5, 0.012, 34, 1.05, 0.006, 10.6, paint, 'detail', true);
  part('interior_workbench', 56.4, 0.07, 35.8, 2.27, 0.97, 1.28, wood, 'building', true);
  part('interior_cargo_base', 42.2, 0.06, 40.05, 3.2, 1.08, 2, setback, 'building', true);
  part('interior_cargo_tier', 42.15, 1.14, 40, 3.02, 0.93, 1.83, door, 'building', true);
  part('interior_inv_light', 51.5, 3.4, 31.6, 1.92, 0.06, 0.23, headlamp, 'detail', true);

  // Two shadow-free practical lights, distance-limited to this corner.
  for (const [x, z, y, intensity] of [[51.5, 25.5, 2.9, 61], [73, 13, 3.13, 47]]) {
    const { pos, quat } = surfaceAt(x, z);
    const light = new THREE.PointLight(0xffd6a2, intensity, 14, 2);
    light.position.set(0, y, 0).applyQuaternion(quat).add(pos);
    root.add(light);
  }

  const staticDrawCalls = flushBatch(solidBatch, root, true) + flushBatch(paintedBatch, root, false);
  return { frontPanels: facade.length, breachPanelId: loadingPanel?.id ?? null, colliderIds, staticDrawCalls, panelDrawCalls };
}
