import * as THREE from 'three';
import { getProceduralTextures } from '../graphics/textures';
import type { SharedPhysicsProp, SurfaceType } from '../types';
import { CollisionWorld } from './collision';
import { DestructibleSystem } from './destructibles';
import { getUpAt, type TangentFrame } from './planet';
import { RegionManager } from './regionManager';
import { makeYardFragment, type YardFragmentStyle } from './yardFragments';
import { buildDistrictBuildings, type DistrictPassage } from './yardDistrictBuildings';
import { attachDistrictVehicleVisual } from './yardDistrictVehicleVisual';
import type { UnifiedVehicle, VehicleSystem } from '../gameplay/vehicles';
import type { VehicleDamageState } from '../types';

type Dimensions = [number, number, number];
type AssetSlot = { id: string; status: 'idle' | 'loading' | 'loaded' | 'error' };
type Stock = {
  label: string;
  file: string;
  size: Dimensions;
  kg: number;
  family: YardFragmentStyle;
  surface: SurfaceType;
  health: number;
  resistance: number;
  tint: number;
  flammable?: boolean;
};

const REGION = 'zona_pruebas';
const PANEL = 'yard_loading_panel';
const VAN = 'yard_cover_van';
const DECK_Y = 0.12;
const GATE_X = -54;
const GATE_Z = -61.8;
const CONNECTOR_Z = -43;
const CANOPY = 'district_canopy';

const STOCK = {
  barrel: { label: 'Bidón inflamable', file: 'Barrel_02.glb', size: [0.4882, 0.88, 0.4846], kg: 18, family: 'plastic', surface: 'concrete', health: 24, resistance: 6, tint: 0x99482f, flammable: true },
  generator: { label: 'Generador portátil', file: 'portable_generator.glb', size: [0.8183, 0.5769, 0.564], kg: 50, family: 'machine', surface: 'metal', health: 50, resistance: 16, tint: 0x8d6940 },
  barrier: { label: 'Barrera metálica', file: 'fk_traffic_barrier_2m.glb', size: [2, 0.45, 0.3], kg: 36, family: 'metal', surface: 'metal', health: 37, resistance: 11, tint: 0xc6a142 },
  pallet: { label: 'Palé de madera', file: 'fk_pallet_wood.glb', size: [1.2, 0.144, 0.8], kg: 22, family: 'wood', surface: 'wood', health: 23, resistance: 5, tint: 0xa78965 },
  carton: { label: 'Caja de cartón', file: 'fk_box_closed.glb', size: [0.604, 0.4012, 0.4008], kg: 8, family: 'cardboard', surface: 'wood', health: 12, resistance: 2, tint: 0xa87b55 },
  smallCarton: { label: 'Paquete pequeño', file: 'fk_item_box.glb', size: [0.3, 0.20, 0.2012], kg: 3, family: 'cardboard', surface: 'wood', health: 9, resistance: 2, tint: 0xb0916b },
  cone: { label: 'Cono de tráfico', file: 'gs_cone_traffic.glb', size: [0.36, 0.70, 0.36], kg: 4, family: 'plastic', surface: 'concrete', health: 18, resistance: 4, tint: 0xcc6d38 },
  drum: { label: 'Bidón de combustible', file: 'fk_barrel_steel.glb', size: [0.601, 0.88, 0.601], kg: 27, family: 'metal', surface: 'metal', health: 36, resistance: 10, tint: 0x99482f, flammable: true },
  jerry: { label: 'Garrafa de acero vacía', file: 'gs_jerry_can.glb', size: [0.336, 0.47243, 0.158], kg: 5, family: 'metal', surface: 'metal', health: 25, resistance: 7, tint: 0x67664b },
  tire: { label: 'Neumático', file: 'gs_tire.glb', size: [0.206, 0.654, 0.654], kg: 12, family: 'rubber', surface: 'concrete', health: 34, resistance: 13, tint: 0x3d4144 },
  oil: { label: 'Envase de aceite vacío', file: 'gs_prod_oil_5l_a.glb', size: [0.2, 0.328, 0.12], kg: 2, family: 'plastic', surface: 'concrete', health: 12, resistance: 3, tint: 0x85836b },
} satisfies Record<string, Stock>;

const FRAGMENT_LABELS: Record<YardFragmentStyle, string> = {
  cardboard: 'Cartón rasgado', wood: 'Madera desprendida', metal: 'Chapa doblada',
  plastic: 'Plástico roto', rubber: 'Banda de caucho', machine: 'Pieza del generador',
};

const DISTRICT_CARS: Array<{
  id: string; label: string; model: string; variant: UnifiedVehicle['variant']; size: Dimensions;
  x: number; z: number; yaw: number; mass: number; health: number; tint: number;
}> = [
  { id: 'compact', label: 'Compacto', model: 'Compact', variant: 'sedan', size: [4.10, 1.49, 1.78], x: -67, z: -37.6, yaw: 0, mass: 1.05, health: 53, tint: 0x89564c },
  { id: 'sedan', label: 'Sedán', model: 'Sedan', variant: 'sedan', size: [4.65, 1.48, 1.84], x: -59.0, z: -29.0, yaw: Math.PI, mass: 1.3, health: 65, tint: 0x527383 },
  { id: 'suv', label: 'SUV', model: 'SUV', variant: 'suv', size: [4.78, 1.76, 1.94], x: -43.5, z: -38, yaw: 0, mass: 1.7, health: 78, tint: 0x617467 },
  { id: 'bus', label: 'Autobús', model: 'Bus', variant: 'truck', size: [11.70, 3.22, 2.52], x: -76.5, z: -28, yaw: Math.PI, mass: 4.5, health: 135, tint: 0x417576 },
  { id: 'truck', label: 'Camión', model: 'Truck', variant: 'truck', size: [6.45, 3.30, 2.48], x: -48.0, z: -16.6, yaw: Math.PI / 2, mass: 3.2, health: 105, tint: 0x8f665c },
];

export class MapYard {
  public readonly start = new THREE.Vector3();
  public readonly forward = new THREE.Vector3();
  public readonly districtStart = new THREE.Vector3();
  public readonly districtForward = new THREE.Vector3();
  private readonly group = new THREE.Group();
  private readonly frame: TangentFrame;
  private readonly sources = new Map<string, Promise<THREE.Group>>();
  private readonly drumBand = new THREE.CylinderGeometry(1,1,1,24,1,true);
  private drumLabel?: THREE.MeshStandardMaterial;
  private readonly slots: AssetSlot[] = [];
  private readonly assets: Array<{ id: string; load: () => Promise<void> }> = [];
  private readonly props: Array<{ prop: SharedPhysicsProp; family: YardFragmentStyle }> = [];
  private readonly districtVehicles: Array<{ vehicle: UnifiedVehicle; model: string; updateVisual?: (state: VehicleDamageState) => void }> = [];
  private districtPassages: DistrictPassage[] = [];
  private readonly cover: Array<{ id: string; mesh: THREE.Object3D }> = [];
  private readonly started = new Set<string>();

  constructor(
    private readonly regions: RegionManager,
    private readonly collision: CollisionWorld,
    private readonly destructibles: DestructibleSystem,
    private readonly vehicles: VehicleSystem,
    private readonly arenaDeckTop: THREE.Vector3
  ) {
    this.frame = regions.getRegion(REGION).def.frame;
    const facing = new THREE.Quaternion();
    this.place(GATE_X, DECK_Y + 0.08, -54.5, this.start, facing);
    this.forward.set(0, 0, -1).applyQuaternion(facing);
    this.place(GATE_X, DECK_Y + 0.08, -39.25, this.districtStart);
    this.districtForward.copy(this.forward).negate();
    this.group.name = 'Patio de carga';
    regions.getRegion(REGION).group.add(this.group);
    this.build();
    this.buildDistrict();
  }

  private place(x: number, y: number, z: number, pos: THREE.Vector3, quat?: THREE.Quaternion, yaw = 0): void {
    pos.set(x, y, z).applyQuaternion(this.frame.quat).add(this.arenaDeckTop);
    quat?.copy(this.frame.quat).multiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw));
  }

  private box(
    name: string, x: number, bottom: number, z: number, size: Dimensions,
    material: THREE.Material, options: { surface?: SurfaceType; yaw?: number; floor?: boolean } = {}
  ): THREE.Mesh {
    const [width, height, depth] = size;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    this.place(x, bottom + height / 2, z, mesh.position, mesh.quaternion, options.yaw);
    mesh.name = name;
    mesh.castShadow = !options.floor;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    if (options.surface) {
      this.regions.addStaticCollider(REGION, CollisionWorld.makeOrientedBox({
        id: name, center: mesh.position, quat: mesh.quaternion,
        hx: width / 2, hy: height / 2, hz: depth / 2, surface: options.surface,
        isSolid: true, isClimbableRoof: Boolean(options.floor), tag: options.floor ? 'road' : 'building',
      }));
    }
    return mesh;
  }

  private build(): void {
    const tex = getProceduralTextures();
    const concrete = new THREE.MeshStandardMaterial({ map: tex.concreteWarm, color: 0xa7a6a0, roughness: 0.91 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x344a4e, roughness: 0.56, metalness: 0.36 });
    const cladding = new THREE.MeshStandardMaterial({ map: tex.containerCorrugated, color: 0x71868d, roughness: 0.79, metalness: 0.19 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xe4b337, roughness: 0.71 });
    const white = new THREE.MeshStandardMaterial({ color: 0xdedbd0, roughness: 0.78 });
    this.box('yard_deck', -54, 0, -56, [27, DECK_Y, 25], concrete, { surface: 'concrete', floor: true });

    const left = this.box('yard_receiving', -59.7, DECK_Y, GATE_Z, [6, 3, 0.53], concrete, { surface: 'concrete' });
    const right = this.box('yard_office', -49.8, DECK_Y, GATE_Z, [3, 3, 0.235], concrete, { surface: 'concrete' });
    const lamp = this.box('yard_lamp', -64.5, DECK_Y, -56.2, [0.15, 3.87, 0.15], steel, { surface: 'metal' });
    this.queueVisual('yard_receiving', 'urban-industrial.glb', left, 'Façade_Industrial_Receiving_6m', true);
    this.queueVisual('yard_office', 'urban-industrial.glb', right, 'Façade_Industrial_Entry_3m', true);
    this.queueVisual('yard_lamp', 'urban-industrial.glb', lamp, 'Prop_Lantern', true);

    const van = this.box(VAN, -61.2, DECK_Y, -56.9, [5.12, 2.22, 2.03], steel, { surface: 'metal', yaw: Math.PI * 0.08 });
    this.cover.push({ id: VAN, mesh: van });
    this.queueVisual(VAN, 'IB_Traffic_Van.glb', van);
    this.box('yard_gate_left', GATE_X - 2.12, DECK_Y, GATE_Z, [0.26, 3.56, 0.5], steel, { surface: 'metal' });
    this.box('yard_gate_right', GATE_X + 2.12, DECK_Y, GATE_Z, [0.26, 3.56, 0.5], steel, { surface: 'metal' });
    this.box('yard_gate_header', GATE_X, DECK_Y + 3.05, GATE_Z, [4.5, 0.52, 0.58], steel, { surface: 'metal' });
    this.box('yard_west_return', -62.6, DECK_Y, -64.55, [0.3, 3.55, 5.65], cladding, { surface: 'metal' });
    this.box('yard_east_return', -48.45, DECK_Y, -64.55, [0.3, 3.55, 5.65], cladding, { surface: 'metal' });
    this.box('yard_west_bulkhead', -59.3, DECK_Y, -67.35, [6.75, 3.55, 0.3], cladding, { surface: 'metal' });
    this.box('yard_east_bulkhead', -50.1, DECK_Y, -67.35, [3.45, 3.55, 0.3], cladding, { surface: 'metal' });
    this.box('yard_west_infill', -56.45, DECK_Y, -61.96, [0.55, 3.55, 0.44], cladding, { surface: 'metal' });
    this.box('yard_east_infill', -51.56, DECK_Y, -61.96, [0.44, 3.55, 0.44], cladding, { surface: 'metal' });
    this.box('yard_west_transom', -59.48, DECK_Y + 3, -61.94, [6.43, 0.55, 0.42], cladding, { surface: 'metal' });
    this.box('yard_east_transom', -49.92, DECK_Y + 3, -61.94, [3.56, 0.55, 0.42], cladding, { surface: 'metal' });
    this.box('yard_roof', -55.53, DECK_Y + 3.55, -64.52, [14.9, 0.27, 6.29], steel, { surface: 'metal' });
    const panelMaterial = new THREE.MeshStandardMaterial({
      map: tex.containerCorrugated, color: 0xe3a052, roughness: 0.81, metalness: 0.08,
    });
    const panel = this.addGate(PANEL, GATE_X, GATE_Z, [3.98, 3.05, 0.24], panelMaterial, 'light_wood');
    this.addSign(panel, 'FRÁGIL', 1.36, 0.36, 0.08, 0.123, '#d69e3b', '#201b13');
    const header = this.group.getObjectByName('yard_gate_header')!;
    this.addSign(header, 'CARGA 04', 2.1, 0.36, 0, 0.293, '#344a4e', '#faf2d3');

    this.box('yard_loading_left_line', GATE_X - 2, DECK_Y + 0.03, -57.2, [0.12, 0.012, 8.8], yellow, { floor: true });
    this.box('yard_loading_right_line', GATE_X + 2, DECK_Y + 0.03, -57.2, [0.12, 0.012, 8.8], yellow, { floor: true });
    this.box('yard_stop_line', GATE_X, DECK_Y + 0.035, -59.7, [4.1, 0.012, 0.14], yellow, { floor: true });
    this.box('yard_exit_line', GATE_X, DECK_Y + 0.04, -64.4, [3.7, 0.012, 0.14], white, { floor: true });
    this.box('yard_parking_front', -61.2, DECK_Y + 0.03, -55.1, [6.4, 0.012, 0.12], white, { floor: true });
    this.box('yard_parking_back', -61.2, DECK_Y + 0.03, -58.65, [6.4, 0.012, 0.12], white, { floor: true });
    this.addProp('yard_barrel', STOCK.barrel, -54, -57);
    this.addProp('yard_generator', STOCK.generator, -50.9, -56.6);
    const barrier = this.addProp('yard_cover_barrier', STOCK.barrier, -57.6, -58.7, Math.PI / 2);
    this.cover.push({ id: barrier.id, mesh: barrier.mesh });
    this.addProp('yard_pallet', STOCK.pallet, -49.8, -59.35);
    this.addProp('yard_pallet_2', STOCK.pallet, -43.4, -59.9, -0.1);
    this.addProp('yard_cover_barrier_2', STOCK.barrier, -61.9, -50.0, Math.PI / 2);

    // Keep the central launch lane clear. Each piece has room to be grabbed at ground level.
    const rows: Array<[string, Stock, Array<[number, number]>]> = [
      ['carton', STOCK.carton, [[-46.8, -50.7], [-45.2, -53.0], [-46.8, -55.5], [-43.9, -51.3], [-43.8, -54.1], [-44.1, -56.8]]],
      ['small_carton', STOCK.smallCarton, [[-45.6, -48.8], [-44, -48.4], [-42.5, -48.9]]],
      ['cone', STOCK.cone, [[-57.2, -49.4], [-50.5, -49.5], [-57.1, -46.0], [-50.4, -46.1]]],
      ['steel_drum', STOCK.drum, [[-50.2, -54.2], [-65.9, -46.8], [-63.7, -45.6]]],
      ['jerry', STOCK.jerry, [[-59.5, -47.2], [-60.7, -45.7], [-62.8, -48.0]]],
      ['tire', STOCK.tire, [[-46.6, -45.9], [-44.7, -45.8], [-42.6, -45.6]]],
      ['oil', STOCK.oil, [[-47.8, -58.0], [-46.5, -58.5], [-45.4, -59.5]]],
    ];
    for (const [name, stock, locations] of rows) {
      locations.forEach(([x, z], index) => this.addProp(`yard_${name}_${index + 1}`, stock, x, z, (index % 3 - 1) * 0.14));
    }
  }

  private buildDistrict(): void {
    const tex = getProceduralTextures();
    const concrete = new THREE.MeshStandardMaterial({ color: 0x9a9d95, map: tex.concreteWarm, roughness: 0.94 });
    const painted = new THREE.MeshStandardMaterial({ color: 0xcaccc0, roughness: 0.75 });
    const centerLine = new THREE.MeshStandardMaterial({ color: 0xe1b44d, roughness: 0.76 });
    this.box('district_deck', -56.5, 0, -28, [45, DECK_Y, 29], concrete, { surface: 'concrete', floor: true });
    this.box('district_connector', GATE_X, 0, CONNECTOR_Z, [5.4, DECK_Y, 1], concrete, { surface: 'concrete', floor: true });
    for (const x of [-56.7, -51.3]) {
      this.box(`district_lane_edge_${x}`, x, DECK_Y + 0.014, -32.5, [0.13, 0.01, 20.9], painted, { floor: true });
    }
    for (const z of [-40.8, -36.2, -31.6, -27, -23]) {
      this.box(`district_lane_mark_${z}`, GATE_X, DECK_Y + 0.015, z, [0.11, 0.012, 1.9], centerLine, { floor: true });
    }
    const parking = [
      { x: -76.5, z: -28, w: 3.05, d: 12.1 },
      { x: -59.0, z: -29, w: 2.9, d: 5.45 },
      { x: -48.0, z: -16.6, w: 7.25, d: 3.05 },
    ];
    parking.forEach(({ x, z, w, d }, i) => {
      this.box(`district_parking_start_${i}`, x - w / 2, DECK_Y + 0.02, z, [0.09, 0.012, d], painted, { floor: true });
      this.box(`district_parking_end_${i}`, x + w / 2, DECK_Y + 0.02, z, [0.09, 0.012, d], painted, { floor: true });
    });

    this.districtPassages = buildDistrictBuildings({
      box: this.box.bind(this),
      sign: this.addSign.bind(this),
      wall: this.addGate.bind(this),
      canopy: (id, x, z, width, depth, height) => {
        const position = new THREE.Vector3();
        const quaternion = new THREE.Quaternion();
        this.place(x, DECK_Y, z, position, quaternion);
        this.destructibles.addCollapsibleBuildingOnFrame(this.frame, REGION, id, REGION, x, 0, z, width, depth, 0.32,
          { position, quaternion, canopy: true, columnHeight: height });
      },
    });

    for (const spec of DISTRICT_CARS) this.addDistrictVehicle(spec);
    const rows: Array<[string, Stock, Array<[number, number]>]> = [
      ['drum', STOCK.drum, [[-63.0, -36.4], [-63.0, -38.8], [-49.8, -35.0], [-47.9, -36.4]]],
      ['crate', STOCK.carton, [[-59.5, -39.0], [-59.8, -35.7], [-48.8, -29.9], [-46.8, -27.1]]],
      ['tire', STOCK.tire, [[-62.5, -34.6], [-46.8, -34.2], [-42.0, -26.0]]],
      ['cone', STOCK.cone, [[-60.1, -41.0], [-49.2, -40.2], [-74.8, -34.6]]],
      ['can', STOCK.jerry, [[-69.8, -27.4], [-70.9, -34.7]]],
      ['pallet', STOCK.pallet, [[-39.3, -34.8]]],
      ['generator', STOCK.generator, [[-49.5, -37.9]]],
    ];
    for (const [name, stock, locations] of rows) {
      locations.forEach(([x, z], index) => this.addProp(`district_${name}_${index + 1}`, stock, x, z, (index % 3 - 1) * 0.14));
    }
  }

  private addGate(
    id: string, x: number, z: number, size: Dimensions, material: THREE.Material,
    materialKey: Parameters<DestructibleSystem['addWallModuleOnFrame']>[11] = 'reinforced_concrete',
  ): THREE.Object3D {
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    this.place(x, DECK_Y + size[1] / 2, z, position, quaternion);
    this.destructibles.addWallModuleOnFrame(this.frame, REGION, id, REGION, x, 0, z, ...size, 0xe3a052, materialKey, material,
      { position, quaternion });
    return this.destructibles.items.get(id)!.mesh;
  }

  private addDistrictVehicle(spec: typeof DISTRICT_CARS[number]): void {
    const id = `district_car_${spec.id}`;
    const pos = new THREE.Vector3();
    const facing = new THREE.Quaternion();
    this.place(spec.x, DECK_Y + 0.025, spec.z, pos, facing, spec.yaw);
    const up = getUpAt(pos);
    const heading = new THREE.Vector3(0, 0, 1).applyQuaternion(facing).projectOnPlane(up).normalize();
    const [length, height, width] = spec.size;
    const vehicle = this.vehicles.spawnVehicleWorld({
      id, label: spec.label, cityId: REGION, regionId: REGION, variant: spec.variant, pos, up, forward: heading,
      colorHex: spec.tint, mode: 'stopped', mass: spec.mass, health: spec.health, dimensions: { width, height, length },
      onDisabled: value => this.releaseVehicleFragments(value),
    });
    const entry: (typeof this.districtVehicles)[number] = { vehicle, model: spec.model };
    this.districtVehicles.push(entry);
    this.queueAsset(id, `IB_Traffic_${spec.model}.glb`, source => {
      entry.updateVisual = attachDistrictVehicleVisual(vehicle, source);
    });
  }

  private releaseVehicleFragments(vehicle: UnifiedVehicle): void {
    const right = new THREE.Vector3().crossVectors(vehicle.up, vehicle.forward).normalize();
    for (const side of [-1, 1]) {
      const direction = right.clone().multiplyScalar(side).addScaledVector(vehicle.forward, 0.18).normalize();
      const position = vehicle.position.clone().addScaledVector(right, side * (vehicle.halfWidth + 0.42));
      const wheel = side < 0;
      const visual = makeYardFragment(wheel ? 'rubber' : 'metal', 1, wheel ? [0.5, 0.39, 0.38] : [0.66, 0.18, 0.42]);
      this.destructibles.spawnFragment({
        parentId: vehicle.id, label: wheel ? 'Caucho del vehículo' : 'Chapa del vehículo', visual, position, direction,
        cityId: REGION, regionId: REGION, mass: wheel ? 0.012 : 0.007, surface: wheel ? 'concrete' : 'metal',
      });
    }
  }

  private addSign(parent: THREE.Object3D, label: string, width: number, height: number, y: number, z: number, bg: string, ink: string): void {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    ctx.fillStyle = ink;
    ctx.font = 'bold 57px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 2);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshStandardMaterial({ map, roughness: 0.76 }));
    sign.position.set(0, y, z);
    sign.receiveShadow = true;
    // Box placeholders can be hidden after loading. Signs are attached only to permanent geometry.
    parent.add(sign);
  }

  private addProp(id: string, stock: Stock, x: number, z: number, localYaw = 0): SharedPhysicsProp {
    const { label, file, size, kg, family, health, resistance, tint, surface } = stock;
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    this.place(x, DECK_Y + 0.014 + size[1] / 2, z, position, quaternion, localYaw);
    const prop = this.destructibles.addSharedPropOnFrame(this.frame, REGION, {
      id, label, kind: 'crate', cityId: REGION, lx: x, lyOffset: 0, lz: z,
      placement: { position, quaternion },
      size, mass: kg / 1000, colorHex: tint, surface, collisionShape: 'box', permanent: true,
      breakage: {
        health, resistance, dustColor: tint, flammable:stock.flammable, fragmentLabel: FRAGMENT_LABELS[family],
        makeFragment: (index, dimensions) => makeYardFragment(family, index, dimensions),
      },
    });
    this.props.push({ prop, family });
    if (stock.flammable) {
      this.drumLabel ??= this.makeDrumLabel();
      const band = new THREE.Mesh(this.drumBand,this.drumLabel);
      band.scale.set(size[0]*.519,size[1]*.32,size[2]*.519);
      band.position.y=size[1]*.04;
      prop.mesh.add(band);
    }
    this.queueVisual(id, file, prop.mesh.children[0] as THREE.Mesh);
    return prop;
  }

  private makeDrumLabel(): THREE.MeshStandardMaterial {
    const canvas=document.createElement('canvas');
    canvas.width=256; canvas.height=96;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#af492e';ctx.fillRect(0,0,256,96);
    ctx.fillStyle='#dca653';ctx.fillRect(0,0,256,7);ctx.fillRect(0,89,256,7);
    ctx.beginPath();ctx.moveTo(40,10);ctx.lineTo(75,48);ctx.lineTo(40,84);ctx.lineTo(6,48);ctx.closePath();
    ctx.fillStyle='#f4dcad';ctx.fill();
    ctx.beginPath();ctx.moveTo(40,23);ctx.bezierCurveTo(45,38,64,45,50,63);
    ctx.bezierCurveTo(30,78,19,55,32,43);ctx.quadraticCurveTo(34,50,39,49);ctx.quadraticCurveTo(34,37,40,23);
    ctx.fillStyle='#482c23';ctx.fill();
    ctx.fillStyle='#fff0cc';ctx.font='bold 23px sans-serif';ctx.fillText('INFLAMABLE',81,55);
    const map=new THREE.CanvasTexture(canvas);
    map.colorSpace=THREE.SRGBColorSpace;map.wrapS=THREE.RepeatWrapping;map.repeat.x=3;map.anisotropy=4;
    return new THREE.MeshStandardMaterial({map,roughness:.86,metalness:.08});
  }

  private queueVisual(id: string, file: string, proxy: THREE.Mesh, nodeName?: string, groundAlign = false): void {
    this.queueAsset(id, file, source => {
      const node = nodeName ? source.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(nodeName)) : source;
      if (!node) throw new Error(`No se encontró el nodo ${nodeName} en ${file}`);
      const visual = node.clone(true);
      visual.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(visual, true);
      if (bounds.isEmpty()) throw new Error(`Sin geometría en ${file}`);
      const center = bounds.getCenter(new THREE.Vector3());
      const dimensions = bounds.getSize(new THREE.Vector3());
      const base = new THREE.Group();
      visual.position.sub(center);
      if (groundAlign) visual.position.y += (dimensions.y - (proxy.geometry as THREE.BoxGeometry).parameters.height) / 2;
      visual.traverse(part => {
        if (part instanceof THREE.Mesh) {
          part.castShadow = true;
          part.receiveShadow = true;
        }
      });
      base.position.copy(proxy.position);
      base.quaternion.copy(proxy.quaternion);
      base.add(visual);
      proxy.parent!.add(base);
      proxy.visible = false;
    });
  }

  private queueAsset(id: string, file: string, mount: (source: THREE.Group) => void): void {
    const slot: AssetSlot = { id, status: 'idle' };
    this.slots.push(slot);
    const load = async () => {
      slot.status = 'loading';
      try {
        let request = this.sources.get(file);
        if (!request) {
          request = import('three/addons/loaders/GLTFLoader.js')
            .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(file === STOCK.generator.file
              ? './assets/generator/model.glb' : `./map-yard/${file}`))
            .then(gltf => gltf.scene);
          this.sources.set(file, request);
        }
        mount(await request);
        slot.status = 'loaded';
      } catch (error) {
        slot.status = 'error';
        console.error('Recurso del patio', id, error);
      }
    };
    this.assets.push({ id, load });
  }

  public load(area: 'yard' | 'district' = 'yard'): void {
    if (this.started.has(area)) return;
    this.started.add(area);
    for (const asset of this.assets) {
      if (asset.id.startsWith(`${area}_`)) void asset.load();
    }
  }

  public contains(position: THREE.Vector3): boolean {
    return !this.containsDistrict(position) && this.start.distanceToSquared(position) < 19 ** 2;
  }

  public containsDistrict(position: THREE.Vector3): boolean {
    const offset = position.clone().sub(this.arenaDeckTop);
    const x = offset.dot(this.frame.right);
    const z = offset.dot(this.frame.forward);
    return x > -84.75 && x < -32 && z >= -43.5 && z < -10.5 && Math.abs(offset.dot(this.frame.up)) < 21;
  }

  private slotsFor(area: 'yard' | 'district') {
    return this.slots.filter(slot => slot.id.startsWith(`${area}_`));
  }

  private statusOf(id: string) {
    return this.slots.find(slot => slot.id === id)!.status;
  }

  private get gate() {
    return this.destructibles.items.get(PANEL)!;
  }

  public getEntry(area: 'yard' | 'district') {
    const district = area === 'district';
    return {
      position: (district ? this.districtStart : this.start).clone(),
      forward: (district ? this.districtForward : this.forward).clone(),
      name: district ? 'Manzana de Talleres' : 'Patio de Carga',
    };
  }

  public update(position: THREE.Vector3): void {
    if (!this.regions.isRegionLoaded(REGION)) return;
    if (this.containsDistrict(position)) this.load('district');
    if (this.start.distanceToSquared(position) < 40 ** 2) this.load('yard');
    for (const { vehicle, updateVisual } of this.districtVehicles) updateVisual?.(vehicle.damageState);
  }

  private propState(prop: SharedPhysicsProp) {
    return {
      id: prop.id, label: prop.label, held: prop.isHeld, hasCollider: Boolean(this.collision.getBoxById(prop.colliderId)),
      position: prop.position.toArray(), velocity: prop.velocity.toArray(), radius: prop.radius, halfHeight: prop.halfHeight,
    };
  }

  private propStates(area: 'yard' | 'district') {
    return this.props.filter(({ prop }) => prop.id.startsWith(`${area}_`)).map(({ prop, family }) => ({
      ...this.propState(prop), family, status: this.statusOf(prop.id),
      breakable: Boolean(prop.breakage), flammable: Boolean(prop.breakage?.flammable), broken: Boolean(prop.broken), health: prop.hp, maxHealth: prop.maxHp,
    }));
  }

  private fragmentsFor(area: 'yard' | 'district') {
    return this.destructibles.sharedProps.filter(prop => prop.parentPropId?.startsWith(`${area}_`))
      .map(prop => ({ ...this.propState(prop), parentId: prop.parentPropId }));
  }

  public snapshot(position: THREE.Vector3, render: { calls: number; triangles: number }) {
    const slots = this.slotsFor('yard');
    return {
      ready: slots.every(slot => slot.status === 'loaded'), active: this.contains(position), start: this.start.toArray(), forward: this.forward.toArray(),
      deckUp: this.frame.up.toArray(),
      props: this.propStates('yard'),
      explosions: this.destructibles.getExplosionState(),
      fragments: this.fragmentsFor('yard'),
      targets: [{
        id: this.gate.id, broken: this.gate.broken,
        hasCollider: Boolean(this.collision.getBoxById(this.gate.colliderId)), position: this.gate.position.toArray(),
      }],
      cover: this.cover.map(({ id, mesh }) => ({
        id, hasCollider: Boolean(this.collision.getBoxById(id) ?? this.collision.getBoxById(`col_prop_${id}`)), position: mesh.position.toArray(),
      })),
      assets: slots.map(slot => ({ ...slot })),
      render: { calls: render.calls, triangles: render.triangles },
    };
  }

  public districtSnapshot(position: THREE.Vector3, render: { calls: number; triangles: number }) {
    const point = (x: number, z: number) => {
      const world = new THREE.Vector3();
      this.place(x, DECK_Y + 0.04, z, world);
      return world.toArray();
    };
    const itemState = (id: string) => {
      const item = this.destructibles.items.get(id)!;
      return { id, position: item.position.toArray(), broken: item.broken, hasCollider: Boolean(this.collision.getBoxById(item.colliderId)), health: item.hp };
    };
    const canopy = this.destructibles.buildings.get(CANOPY)!;
    return {
      ready: this.slotsFor('district').every(slot => slot.status === 'loaded'),
      active: this.containsDistrict(position), start: this.districtStart.toArray(),
      forward: this.districtForward.toArray(), deckUp: this.frame.up.toArray(), connector: point(GATE_X, CONNECTOR_Z),
      vehicles: this.districtVehicles.map(({ vehicle, model }) => ({
        id: vehicle.id, model, status: this.statusOf(vehicle.id), label: vehicle.label, health: vehicle.hp, maxHealth: vehicle.maxHp,
        mode: vehicle.mode, damageState: vehicle.damageState, held: vehicle.mode === 'held',
        position: vehicle.position.toArray(), velocity: vehicle.velocity.toArray(), hasCollider: Boolean(this.collision.getBoxById(vehicle.colliderId)),
        dimensions: [vehicle.halfWidth * 2, vehicle.halfHeight * 2, vehicle.halfLength * 2],
      })),
      props: this.propStates('district'),
      explosions: this.destructibles.getExplosionState(),
      buildings: [
        ...this.districtPassages.map(({ id, entry, exit }) => ({
          ...itemState(id), kind: 'gate', supports: [], entry: point(entry.x, entry.z), exit: point(exit.x, exit.z),
        })),
        {
          id: CANOPY, kind: 'canopy', position: canopy.center.toArray(), broken: canopy.collapsed,
          roofActive: Boolean(this.collision.getBoxById(canopy.upperColliderId)),
          rubbleActive: Boolean(this.collision.getBoxById(canopy.rubbleColliderId)),
          supports: canopy.columnIds.map(itemState), roofVisible: canopy.upperMesh.visible,
        },
      ],
      fragments: this.fragmentsFor('district'),
      render: { calls: render.calls, triangles: render.triangles },
    };
  }

  public poseForQa(id: string, yawDeg: number, distance: number, area: 'yard' | 'district' = 'yard') {
    if (!Number.isFinite(yawDeg) || !Number.isFinite(distance)) return null;
    const prop = this.destructibles.sharedProps.find(value => value.id === id && !value.broken
      && (value.id.startsWith(`${area}_`) || value.parentPropId?.startsWith(`${area}_`)));
    const vehicle = area === 'district' && this.districtVehicles.find(value => value.vehicle.id === id)?.vehicle;
    const item = area === 'district' && id.startsWith('district_') && this.destructibles.items.get(id);
    const target = prop || vehicle || item;
    if (!target) return null;
    const heading = area === 'district' ? this.districtForward : this.forward;
    const forward = heading.clone().applyAxisAngle(this.frame.up, THREE.MathUtils.degToRad(yawDeg));
    const position = target.position.clone().addScaledVector(forward, -THREE.MathUtils.clamp(distance, 0.8, 7));
    const altitude = position.clone().sub(this.arenaDeckTop).dot(this.frame.up);
    position.addScaledVector(this.frame.up, DECK_Y + 0.06 - altitude);
    return { position, forward };
  }

  public probeCover() {
    const { id, mesh } = this.cover[0];
    const outward = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
    const up = getUpAt(mesh.position);
    const feet = mesh.position.clone().addScaledVector(outward, 2.8).addScaledVector(up, -1.04);
    const crossing = outward.clone().multiplyScalar(-5.6);
    const origin = feet.clone().addScaledVector(up, 1.0);
    const ray = this.collision.raycastSolid(origin, origin.clone().add(crossing));
    const sweep = this.collision.sweepMove(feet, crossing, 0.38, 1.85);
    return {
      id, hitColliderId: sweep.hitColliderId, hitSolid: sweep.hitSolid, rayColliderId: ray.colliderId,
      stoppedBeforeCentre: sweep.position.clone().sub(mesh.position).dot(outward) > 0.5,
    };
  }
}
