import * as THREE from 'three';
import type { WallMaterialKey } from '../config/gameplayConfig';
import { getProceduralTextures } from '../graphics/textures';
import type { SurfaceType } from '../types';

export type DistrictBuildingSize = [number, number, number];

export interface DistrictBuildingBoxOptions {
  surface?: SurfaceType;
  yaw?: number;
  floor?: boolean;
}

export interface DistrictBuildingOps {
  box(
    id: string, x: number, bottom: number, z: number, size: DistrictBuildingSize,
    material: THREE.Material, options?: DistrictBuildingBoxOptions,
  ): THREE.Mesh;
  wall(
    id: string, x: number, z: number, size: DistrictBuildingSize, material: THREE.Material,
    materialKey?: WallMaterialKey,
  ): THREE.Object3D;
  canopy(id: string, x: number, z: number, width: number, depth: number, height: number): void;
  sign(parent: THREE.Object3D, label: string, width: number, height: number, y: number, z: number, bg: string, ink: string): void;
}

type Opening = { x: number; width: number; height: number };

interface Building {
  id: 'workshop' | 'warehouse';
  label: string;
  x: number;
  width: number;
  front: number;
  rear: number;
  height: number;
  siding: THREE.Material;
  frontGate: Opening;
  rearExit: Opening;
  panelKey: WallMaterialKey;
}

const DECK_Y = 0.12;
const WALL_DEPTH = 0.42;
const ROOF_THICKNESS = 0.26;
const PANEL_DEPTH = 0.24;

function makeMaterials() {
  const texture = getProceduralTextures();
  return {
    workshop: new THREE.MeshStandardMaterial({ color: 0x9bafab, map: texture.containerCorrugated, roughness: 0.83, metalness: 0.12 }),
    warehouse: new THREE.MeshStandardMaterial({ color: 0x697f8e, map: texture.containerCorrugated, roughness: 0.78, metalness: 0.18 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x364443, roughness: 0.56, metalness: 0.34 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0xaca89e, map: texture.concreteWarm, roughness: 0.92 }),
    floor: new THREE.MeshStandardMaterial({ color: 0x898b84, map: texture.concreteDark, roughness: 0.94 }),
    gate: new THREE.MeshStandardMaterial({ color: 0xf6ad57, map: texture.containerCorrugated, roughness: 0.76, metalness: 0.09 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0xe3b142, roughness: 0.76 }),
    white: new THREE.MeshStandardMaterial({ color: 0xbdc5b8, roughness: 0.86 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0xdde9dc, emissive: 0x9dcbc5, emissiveIntensity: 0.72, roughness: 0.42 }),
  };
}

function buildShell(ops: DistrictBuildingOps, building: Building, mat: ReturnType<typeof makeMaterials>): void {
  const { id, x, width, front, rear, height, siding, frontGate, rearExit } = building;
  const prefix = `district_${id}`;
  const left = x - width / 2;
  const right = x + width / 2;
  const depth = rear - front;
  const middle = (front + rear) / 2;
  const wall = { surface: 'metal' } as const;

  ops.box(`${prefix}_finish`, x, DECK_Y + 0.008, middle, [width - WALL_DEPTH, 0.014, depth], mat.floor, { floor: true });
  ops.box(`${prefix}_west`, left + WALL_DEPTH / 2, DECK_Y, middle, [WALL_DEPTH, height, depth], siding, wall);
  ops.box(`${prefix}_east`, right - WALL_DEPTH / 2, DECK_Y, middle, [WALL_DEPTH, height, depth], siding, wall);

  function face(name: string, z: number, opening: Opening): void {
    const westJamb = opening.x - opening.width / 2;
    const eastJamb = opening.x + opening.width / 2;
    ops.box(`${prefix}_${name}_left`, (left + westJamb) / 2, DECK_Y, z, [westJamb - left, height, WALL_DEPTH], siding, wall);
    ops.box(`${prefix}_${name}_right`, (right + eastJamb) / 2, DECK_Y, z, [right - eastJamb, height, WALL_DEPTH], siding, wall);
    ops.box(`${prefix}_${name}_lintel`, opening.x, DECK_Y + opening.height, z,
      [opening.width, height - opening.height, WALL_DEPTH], mat.steel, wall);
  }

  face('front', front, frontGate);
  face('rear', rear, rearExit);
  ops.box(`${prefix}_roof`, x, DECK_Y + height, middle,
    [width + 0.34, ROOF_THICKNESS, depth + WALL_DEPTH + 0.26], mat.steel, wall);

  const panel = ops.wall(`district_gate_${id}`, frontGate.x, front,
    [frontGate.width - 0.035, frontGate.height - 0.025, PANEL_DEPTH], mat.gate, building.panelKey);
  const outward = new THREE.Group();
  outward.rotation.y = Math.PI;
  panel.add(outward);
  ops.sign(outward, 'FRÁGIL', 1.1, 0.25, 0.19, PANEL_DEPTH / 2 + 0.018, '#d9a24a', '#221a12');

  // Sign faces north. The permanent lintel stays readable after the shutter breaks.
  const board = ops.box(`${prefix}_board`, frontGate.x, DECK_Y + frontGate.height + 0.26, front - 0.245,
    [2.5, 0.34, 0.12], mat.steel, { yaw: Math.PI });
  ops.sign(board, building.label, 2.35, 0.295, 0, 0.067, '#304243', '#f2e8cd');
  const rearBoard = ops.box(`${prefix}_rear_board`, rearExit.x, DECK_Y + rearExit.height + 0.17, rear + 0.24,
    [1.55, 0.25, 0.10], mat.steel);
  ops.sign(rearBoard, 'SALIDA', 1.38, 0.215, 0, 0.057, '#304243', '#f2e8cd');

  for (const side of [-1, 1]) {
    const trimX = frontGate.x + side * (frontGate.width / 2 + 0.11);
    ops.box(`${prefix}_front_trim_${side}`, trimX, DECK_Y, front - 0.238,
      [0.19, frontGate.height + 0.1, 0.08], mat.steel);
    ops.box(`${prefix}_approach_${side}`, frontGate.x + side * (frontGate.width / 2 + 0.23), DECK_Y + 0.015, front - 2.1,
      [0.075, 0.013, 3.8], mat.stripe, { floor: true });
    ops.box(`${prefix}_light_${side}`, x + side * width * 0.27, DECK_Y + height - 0.21, middle,
      [0.19, 0.10, depth * 0.53], mat.lamp);
  }
  ops.box(`${prefix}_rear_threshold`, rearExit.x, DECK_Y + 0.022, rear + 0.46,
    [rearExit.width, 0.014, 0.08], mat.white, { floor: true });
}

export interface DistrictPassage {
  id: string;
  entry: { x: number; z: number };
  exit: { x: number; z: number };
}

export function buildDistrictBuildings(ops: DistrictBuildingOps): DistrictPassage[] {
  const mat = makeMaterials();
  const workshop: Building = {
    id: 'workshop', label: 'TALLER', x: -67, width: 12, front: -33, rear: -22.7,
    height: 3.9, siding: mat.workshop, panelKey: 'light_wood',
    frontGate: { x: -67, width: 3.7, height: 2.9 },
    rearExit: { x: -64.5, width: 2.3, height: 2.55 },
  };
  const warehouse: Building = {
    id: 'warehouse', label: 'DEPÓSITO', x: -43.5, width: 13, front: -32, rear: -20,
    height: 4.7, siding: mat.warehouse, panelKey: 'heavy_steel',
    frontGate: { x: -43.5, width: 4.4, height: 3.45 },
    rearExit: { x: -41.1, width: 2.4, height: 2.55 },
  };
  const buildings = [workshop, warehouse];
  for (const building of buildings) buildShell(ops, building, mat);

  // Work surfaces hug the side walls, leaving a continuous route across each building.
  ops.box('district_workshop_bench', -71.7, DECK_Y, -27.5, [1.5, 0.91, 3.8], mat.concrete, { surface: 'concrete' });
  ops.box('district_workshop_bench_top', -71.7, DECK_Y + 0.91, -27.5, [1.5, 0.07, 3.8], mat.steel);
  ops.box('district_workshop_roof_vent', -70.1, DECK_Y + 3.9 + ROOF_THICKNESS, -27.7,
    [1.6, 0.22, 2.9], mat.workshop, { surface: 'metal' });
  ops.box('district_warehouse_loading_platform', -38.55, DECK_Y, -25.8, [1.6, 0.64, 5.7], mat.concrete, { surface: 'concrete' });
  ops.box('district_warehouse_loading_edge', -39.3, DECK_Y + 0.64, -25.8, [0.10, 0.016, 5.7], mat.stripe);
  ops.box('district_warehouse_roof_vent', -46.9, DECK_Y + 4.7 + ROOF_THICKNESS, -26.2,
    [2.1, 0.32, 4.8], mat.warehouse, { surface: 'metal' });

  // The canopy owns its supports and roof collision through the destructible system.
  ops.canopy('district_canopy', -69, -17.9, 8, 5, 3.6);
  for (const x of [-72.7, -65.3]) {
    ops.box(`district_canopy_edge_${x}`, x, DECK_Y + 0.017, -17.9,
      [0.08, 0.014, 4.7], mat.stripe, { floor: true });
  }
  return buildings.map(({ id, front, frontGate, rear, rearExit }) => ({
    id: `district_gate_${id}`,
    entry: { x: frontGate.x, z: front },
    exit: { x: rearExit.x, z: rear + 0.95 },
  }));
}
