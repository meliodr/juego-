import type { PickupModel, PickupShape } from './worldPickups';
import { handheldStone, rockAt, rockForCity } from '../graphics/geology';
import { addPalmFronds } from '../graphics/streetCanopy';
import * as THREE from 'three';
import { DistantFacades, shellOwnerId } from '../graphics/distantFacades';
import { scaleCladdingUVs } from '../graphics/architecturalSurfaces';
import { FractureEdges } from '../graphics/fractureEdges';
import { fractureGeometry } from '../graphics/fractureGeometry';
import { cityRubbleGeometry,cityRubbleTexture } from '../graphics/cityRubble';
import { addAvenueTree, addCoastalFronds } from '../graphics/avenueTrees';
import { treeGrowth } from './treeGrowth';
import { makeStorePanel } from '../graphics/frontage';
import { FacadeFittings } from '../graphics/facadeFittings';
import { makeWindowPanel } from '../graphics/windowPanel';
import { disposeOwnedHierarchy } from '../graphics/dispose';
import {
  CityId,
  DestructibleKind,
  GrabbableKind,
  OBBCollider,
  PropBreakage,
  RegionId,
  SurfaceType,
  SharedPhysicsProp,
  WallMaterialKey,
} from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { getProceduralTextures } from '../graphics/textures';
import { CollisionWorld } from './collision';
import {
  PLANET_RADIUS,
  SEA_LEVEL,
  TangentFrame,
  UP_Y,
  getPlanetElevation,
  getUpAt,
  placeOnSphere,
} from './planet';
import { VfxManager } from '../character/vfx';
import { BuildingBreach, readBreachBounds, type BreachRecord } from './buildingBreach';

export interface ImpactEvent {
  source: 'player' | 'enemy' | 'prop';
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  radius: number;
  force: number;
  speed: number;
  attackId: string;
  radial?: boolean;
  perforate?: boolean;
}

const MAX_CHAIN = 4;
const BURST_RADIUS = 9.5;
function forceAtDistance(ev: ImpactEvent, meters: number): number {
  return ev.force * (ev.radial
    ? 1 - THREE.MathUtils.smoothstep(meters, 0, ev.radius)
    : Math.max(.35, 1 - meters / (ev.radius + .5)));
}
function directionAt(ev: ImpactEvent, position: THREE.Vector3): THREE.Vector3 {
  if (!ev.radial) return ev.dir;
  const outward = position.clone().sub(ev.pos);
  return outward.lengthSq() > .0001 ? outward.normalize() : ev.dir;
}

export interface DestructibleItem {
  batchedStone?: { setVisible: (visible:boolean)=>void; isVisible: ()=>boolean };
  pickupShape?: PickupShape;
  pickupLabel?: string;
  id: string;
  cityId: CityId;
  regionId: RegionId;
  kind: DestructibleKind;
  materialKey: WallMaterialKey;
  position: THREE.Vector3;
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  halfExtents: THREE.Vector3;
  hp: number;
  maxHp: number;
  resistance: number;
  broken: boolean;
  mesh: THREE.Object3D;
  colliderId: string;
  buildingId?: string;
  cityStructureId?: string;
  fallVel: THREE.Vector3;
  fallRotAxis: THREE.Vector3;
  fallAngle: number;
  fallTargetAngle: number;
  settling: boolean;
  appliedAttacks: Set<string>;
}

export interface CollapsibleBuilding {
  id: string;
  cityId: CityId;
  regionId: RegionId;
  center: THREE.Vector3;
  baseUp: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  width: number;
  depth: number;
  upperHeight: number;
  upperMesh: THREE.Group;
  rubbleMesh: THREE.Mesh;
  upperColliderId: string;
  rubbleColliderId: string;
  columnIds: string[];
  columnHeight: number;
  canopy: boolean;
  collapsed: boolean;
  collapseProgress: number;
}

interface CityMemberSpec {
  id: string;
  regionId: RegionId;
  cityId: CityId;
  structureId: string;
  role: 'cladding' | 'support';
  curtainWall?: boolean;
  center: THREE.Vector3;
  quaternion: THREE.Quaternion;
  size: readonly [number, number, number];
  material: THREE.Material;
  materialKey?: WallMaterialKey;
  health?: number;
  resistance?: number;
}

export interface CityStructureSpec {
  id: string;
  regionId: RegionId;
  cityId: CityId;
  label: string;
  base: THREE.Vector3;
  quaternion: THREE.Quaternion;
  group: THREE.Group;
  structuralColliders: OBBCollider[];
  supportIds: string[];
  memberIds: string[];
  width: number;
  depth: number;
  height: number;
  failedSupports?: number;
  rubbleTints?: readonly [number,number];
  syncBatch?: (state: 'intact'|'falling'|'rubble') => void;
}

interface CityStructure extends CityStructureSpec {
  breach?: BuildingBreach;
  up: THREE.Vector3;
  pieces: Array<{ box: OBBCollider; localCenter: THREE.Vector3; localOrientation: THREE.Quaternion }>;
  tilt: THREE.Vector3;
  health: number;
  maxHealth: number;
  appliedAttacks: Set<string>;
  rubble: THREE.Group;
  rubbleCollider: OBBCollider;
  collapsed: boolean;
  progress: number;
}

interface MinorFragment {
  physicsDebt: number;
  cityId?: CityId;
  transform: THREE.Object3D;
  size: THREE.Vector3;
  color: THREE.Color;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  life: number;
  resting: boolean;
  supportId?: string | null;
  clearance: number;
}

function makeGlazingPane(): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  // The adjacent bays and slabs cover the thin edges. Both glass faces remain visible inside a breach.
  const normals = geometry.getAttribute('normal');
  geometry.setIndex(Array.from(geometry.index!.array).filter(vertex => Math.abs(normals.getZ(vertex)) > .5));
  geometry.clearGroups();
  return geometry;
}

function makeBrokenGlazing(): THREE.BufferGeometry {
  // Each triangle clings to the top rail or the sill. The centre stays open.
  const vertices = [
    -.5, .5, -.48,   -.40, .5, -.48,   -.48, .38, -.50,
    -.42, .5, -.43,  -.30, .5, -.43,   -.32, .45, -.80,
    -.36, .5, -.44,  -.22, .5, -.44,   -.27, .40, -.53,
    -.06, .5, -.47,   .02, .5, -.47,    .01, .46, -.41,
    .23, .5, -.44,    .31, .5, -.44,    .29, .44, -.66,
    .40, .5, -.43,    .50, .5, -.43,    .47, .39, -.49,
    -.5, -.5, -.46,  -.35, -.5, -.46,  -.45, -.40, -.54,
    -.37, -.5, -.42, -.29, -.5, -.42,  -.31, -.46, -.36,
    -.08, -.5, -.43,  .05, -.5, -.43,   .01, -.455, -.50,
    .18, -.5, -.42,   .23, -.5, -.42,   .22, -.47, -.60,
    .32, -.5, -.42,   .50, -.5, -.42,   .46, -.41, -.52,
    .49, -.45, -.46,  .50, -.30, -.46,  .46, -.40, -.50,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export const GLASS_FRAGMENTS_PER_BREACH = 22;

export class DestructibleSystem {
  private readonly fractureEdges = new FractureEdges();
  public readonly facadeFittings = new FacadeFittings();
  public readonly distantFacades = new DistantFacades();
  private readonly shellBatches = new Map<RegionId, THREE.InstancedMesh[]>();
  private readonly shellPanels = new Map<string, { batch: THREE.InstancedMesh; slot: number; matrix: THREE.Matrix4 }>();
  private readonly hiddenPanel = new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6);
  private readonly glazingPane = makeGlazingPane();
  private readonly brokenGlazing = makeBrokenGlazing();
  private readonly shardMaterial = new THREE.MeshStandardMaterial({
    color: 0xa5c9d0, metalness: .32, roughness: .20, side: THREE.DoubleSide,
    transparent: true, opacity: .72, depthWrite: false, forceSinglePass: true,
  });
  private readonly glassEdges = new Map<THREE.InstancedMesh, { mesh: THREE.InstancedMesh; ids: string[]; slots: Map<string, number> }>();
  public onProjectileSweep?: (from: THREE.Vector3, to: THREE.Vector3, velocity: THREE.Vector3, radius: number, attackId: string, mass: number, colliderId: string) => boolean;
  public onExternalImpact?: (event:ImpactEvent)=>number;
  public onNpcHit?: (id:string,velocity:THREE.Vector3)=>void;
  public readonly items = new Map<string, DestructibleItem>();
  public readonly buildings = new Map<string, CollapsibleBuilding>();
  private readonly fallingStructures = new Set<CityStructure>();
  private readonly cityStructures = new Map<string, CityStructure>();
  private readonly cutStructures = new Set<string>();
  private readonly cityStructuresByCollider = new Map<string, CityStructure>();
  public readonly sharedProps: SharedPhysicsProp[] = [];
  private readonly homeProps = new Map<
    string,
    { pos: THREE.Vector3; quat: THREE.Quaternion; regionId: RegionId; mass: number }
  >();
  private readonly ambientPropIds=new Set<string>();
  private readonly propRegionMap = new Map<string, RegionId>();
  private readonly loadedRegions = new Set<RegionId>();

  private readonly group = new THREE.Group();
  private readonly minorFragments: MinorFragment[] = [];
  private readonly settlingItems = new Set<DestructibleItem>();
  private readonly maxMinorFragments = 64;
  private readonly chipBatch: THREE.InstancedMesh;
  private nextChip = 0;
  private readonly breakableProps = new Map<string, SharedPhysicsProp>();
  private burstQueue: {prop: SharedPhysicsProp; source: ImpactEvent['source']}[] | null = null;
  private burstCount = 0;
  private readonly recentBursts: {propId: string; radius: number; pushed: number; broken: number}[] = [];
  private readonly maxDynamicProps = 18;
  private dynamicCounter = 0;

  private readonly collision: CollisionWorld;
  private readonly vfx: VfxManager;
  private callbacks: {
    onBreak?: (item: DestructibleItem, pos: THREE.Vector3) => void;
    onExplosion?: (pos: THREE.Vector3, radius: number, attackId: string) => void;
    onBuildingCollapse?: (b: CollapsibleBuilding) => void;
    onCityStructureCollapse?: (structure: CityStructureSpec) => void;
    onPlayerCollateral?: (cityId: CityId, attackId: string, amount: number) => void;
  };

  private sharedMats: {
    trunk: THREE.MeshStandardMaterial;
    foliage: THREE.MeshStandardMaterial;
    palmLeaf: THREE.MeshStandardMaterial;
    metal: THREE.MeshStandardMaterial;
    wood: THREE.MeshStandardMaterial;
    concrete: THREE.MeshStandardMaterial;
    steel: THREE.MeshStandardMaterial;
    rubble: THREE.MeshStandardMaterial;
    masonry: THREE.MeshStandardMaterial;
    breachFace: THREE.MeshStandardMaterial;
    column: THREE.MeshStandardMaterial;
    signRed: THREE.MeshStandardMaterial;
  };

  // Scratch temporaries
  private readonly _up = new THREE.Vector3();
  private readonly _upAfter = new THREE.Vector3();
  private readonly _propDelta = new THREE.Vector3();
  private readonly _propFeet = new THREE.Vector3();
  private readonly _propIgnore = new Set<string>();
  private readonly _fallQuat = new THREE.Quaternion();
  private readonly _tan = new THREE.Vector3();
  private readonly _surfQuat = new THREE.Quaternion();

  constructor(
    scene: THREE.Scene,
    collision: CollisionWorld,
    vfx: VfxManager,
    callbacks: {
      onBreak?: (item: DestructibleItem, pos: THREE.Vector3) => void;
      onExplosion?: (pos: THREE.Vector3, radius: number, attackId: string) => void;
      onBuildingCollapse?: (b: CollapsibleBuilding) => void;
      onCityStructureCollapse?: (structure: CityStructureSpec) => void;
      onPlayerCollateral?: (cityId: CityId, attackId: string, amount: number) => void;
    } = {}
  ) {
    this.collision = collision;
    this.vfx = vfx;
    this.callbacks = callbacks;
    const tex = getProceduralTextures();

    const crushedStone=cityRubbleTexture();
    this.sharedMats = {
      trunk: new THREE.MeshStandardMaterial({ color: 0x5c4738, roughness: 0.92 }),
      foliage: new THREE.MeshStandardMaterial({ color: 0x3b6938, roughness: 0.86 }),
      palmLeaf: new THREE.MeshStandardMaterial({ color: 0x45753d, roughness: 0.82 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x363d45, roughness: 0.48, metalness: 0.68 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x8b623e, roughness: 0.85 }),
      concrete: new THREE.MeshStandardMaterial({
        map: tex.concreteWarm,
        bumpMap: tex.concreteBump,
        bumpScale: 0.18,
        color: 0xd8cfc2,
        roughness: 0.86,
      }),
      steel: new THREE.MeshStandardMaterial({
        map: tex.armorBrushed,
        color: 0x52606d,
        roughness: 0.36,
        metalness: 0.72,
      }),
      rubble: new THREE.MeshStandardMaterial({
        map: tex.concreteBump, bumpMap: tex.concreteBump, bumpScale: .032,
        color: 0xd3c8b7,
        roughness: 0.9,
      }),
      masonry: new THREE.MeshStandardMaterial({vertexColors:true,map:crushedStone,
        bumpMap:crushedStone,bumpScale:.065,roughness:.97}),
      breachFace: new THREE.MeshStandardMaterial({vertexColors:true,map:crushedStone,side:THREE.DoubleSide,
        bumpMap:crushedStone,bumpScale:.055,roughness:.98}),
      column: new THREE.MeshStandardMaterial({
        map: tex.concreteDark,
        color: 0xb85240,
        roughness: 0.78,
      }),
      signRed: new THREE.MeshStandardMaterial({ color: 0xb83834, roughness: 0.5 }),
    };

    this.chipBatch = new THREE.InstancedMesh(fractureGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: .53, metalness: .22, flatShading: true }), this.maxMinorFragments);
    this.chipBatch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.chipBatch.name = 'Esquirlas de impacto';
    this.chipBatch.frustumCulled = false;
    this.chipBatch.count = 0;
    this.chipBatch.visible = false;
    for (let i = 0; i < this.maxMinorFragments; i++) {
      this.minorFragments.push({ physicsDebt:0, transform: new THREE.Object3D(), size: new THREE.Vector3(), color: new THREE.Color(),
        vel: new THREE.Vector3(), angVel: new THREE.Vector3(), resting: false, clearance: 0, age: 0, life: 0 });
    }
    this.group.add(this.chipBatch);
    scene.add(this.group);
  }

  /** Activate or unload region colliders + meshes while preserving broken/collapsed state */
  public setRegionLoaded(regionId: RegionId, loaded: boolean): void {
    if (loaded === this.loadedRegions.has(regionId)) return;
    if (loaded) {
      this.loadedRegions.add(regionId);
      for (const it of this.items.values()) {
        if (it.regionId !== regionId) continue;
        this.facadeFittings.update(it, true, this.collision);
        if (!it.broken) {
          it.mesh.visible = true;
          this.registerItemCollider(it);
        } else {
          it.mesh.visible = it.kind === 'tree' && it.fallAngle > 0.05;
        }
      }
      for (const b of this.buildings.values()) {
        if (b.regionId !== regionId) continue;
        if (!b.collapsed) {
          b.upperMesh.visible = true;
          b.rubbleMesh.visible = false;
          this.registerBuildingUpperCollider(b);
        } else {
          b.upperMesh.visible = false;
          b.rubbleMesh.visible = true;
          this.registerBuildingRubbleCollider(b);
        }
      }
      for (const p of this.sharedProps) {
        if (p.isHeld || this.ambientPropIds.has(p.id)) continue;
        const pr = this.propRegionMap.get(p.id) ?? (p.cityId as RegionId);
        if (pr === regionId) {
          p.mesh.visible = !p.broken;
          this.updatePropCollider(p);
        }
      }
    } else {
      this.loadedRegions.delete(regionId);
      for (const it of this.items.values()) {
        if (it.regionId !== regionId) continue;
        this.facadeFittings.update(it, false, this.collision);
        it.mesh.visible = false;
        this.collision.removeBoxById(it.colliderId);
      }
      for (const b of this.buildings.values()) {
        if (b.regionId !== regionId) continue;
        b.upperMesh.visible = false;
        b.rubbleMesh.visible = false;
        this.collision.removeBoxById(b.upperColliderId);
        this.collision.removeBoxById(b.rubbleColliderId);
      }
      for (const p of this.sharedProps) {
        if (p.isHeld || this.ambientPropIds.has(p.id)) continue;
        const pr = this.propRegionMap.get(p.id) ?? (p.cityId as RegionId);
        if (pr === regionId) {
          p.mesh.visible = false;
          this.collision.removeBoxById(p.colliderId);
        }
      }
    }
    for (const structure of this.cityStructures.values()) {
      if (structure.regionId === regionId) this.syncCityStructure(structure);
    }
    for (const batch of this.shellBatches.get(regionId) ?? []) batch.visible = loaded;
    this.distantFacades.stream(regionId,loaded);
    this.facadeFittings.stream(regionId, loaded);
  }

  /** Batch the plain boxes after building-specific visual attachments have been added. */
  public batchShellPanels(): void {
    const shells = new Map<string, {
      regionId: RegionId; material: THREE.Material; panels: DestructibleItem[]; structure?: CityStructure;
    }>();
    for (const item of this.items.values()) {
      if (item.kind !== 'wall_module' || this.shellPanels.has(item.id)) continue;
      const structure = item.cityStructureId ? this.cityStructures.get(item.cityStructureId) : undefined;
      if (structure && !item.mesh.userData.curtainWall) continue;
      const shell = structure?.id ?? shellOwnerId(item.id);
      const detail = item.mesh.children[0];
      if (!shell || item.mesh.children.length !== 1 || !(detail instanceof THREE.Mesh) || !detail.visible ||
        !(detail.geometry instanceof THREE.BoxGeometry) || Array.isArray(detail.material) || detail.material.transparent) continue;
      const orientation = detail.material.userData.recessedGlazing ? (item.halfExtents.x < item.halfExtents.z ? '/x' : '/z') : '';
      const cluster = shell.startsWith('central_barrio_') ? 'central_barrio' : (shell.match(/^ensanche_([0-3])_/)?.[0] ?? shell);
      const key = `${item.regionId}/${cluster}/${detail.material.id}${orientation}`;
      let group = shells.get(key);
      if (!group) {
        group = { regionId: item.regionId, material: detail.material, panels: [], structure };
        shells.set(key, group);
      }
      group.panels.push(item);
    }

    const cube = new THREE.BoxGeometry(1, 1, 1);
    const size = new THREE.Vector3();
    const rotation = new THREE.Quaternion(), faceRotation = new THREE.Quaternion();
    const shopPanels = new Map<'x' | 'z', THREE.BufferGeometry>();
    let usedCube = false;
    for (const [key, { regionId, material, panels, structure }] of shells) {
      if (panels.length < 2) continue;
      let geometry: THREE.BufferGeometry = cube;
      if (structure) {
        geometry = this.glazingPane;
      } else if (material.userData.windowReveals) {
        geometry = makeWindowPanel(material.userData.windowRows);
      } else if (material.userData.recessedGlazing) {
        const axis = panels[0].halfExtents.x < panels[0].halfExtents.z ? 'x' : 'z';
        if (!shopPanels.has(axis)) shopPanels.set(axis, makeStorePanel(axis));
        geometry = shopPanels.get(axis)!;
      } else usedCube = true;
      const batch = new THREE.InstancedMesh(geometry, material, panels.length);
      batch.name = key;
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      batch.castShadow = true;
      batch.receiveShadow = true;
      batch.visible = this.loadedRegions.has(regionId);
      // Tower panels move with the sinking and tilting slabs during a collapse.
      const toLocal = structure ? new THREE.Matrix4().compose(
        structure.base, structure.quaternion, new THREE.Vector3(1, 1, 1)
      ).invert() : undefined;
      panels.forEach((item, slot) => {
        size.copy(item.halfExtents).multiplyScalar(2);
        rotation.copy(item.baseQuat);
        if (!structure && material.userData.windowReveals) {
          const face = item.id.split('_').at(-3);
          const yaw = face==='left' ? -Math.PI/2 : face==='right' ? Math.PI/2 : face==='front' ? Math.PI : 0;
          if (face==='left' || face==='right') size.set(size.z,size.y,size.x);
          rotation.multiply(faceRotation.setFromAxisAngle(UP_Y,yaw));
        }
        const matrix = new THREE.Matrix4().compose(item.basePos, rotation,size);
        if (toLocal) matrix.premultiply(toLocal);
        this.shellPanels.set(item.id, { batch, slot, matrix });
        batch.setMatrixAt(slot, matrix);
        item.mesh.removeFromParent();
        if (!structure) (item.mesh.children[0] as THREE.Mesh).geometry.dispose();
        item.mesh.clear();
      });
      if (panels[0].id.startsWith('ensanche_')) {
        const sector=panels[0].id.split('_')[1];
        this.distantFacades.add(regionId+'/'+sector,regionId,batch,material,panels.map(item=>({id:item.id,matrix:this.shellPanels.get(item.id)!.matrix})));
      }
      batch.computeBoundingSphere();
      for (const item of panels) if (item.broken) this.updateShellPanel(item);
      const regionBatches = this.shellBatches.get(regionId) ?? [];
      regionBatches.push(batch);
      this.shellBatches.set(regionId, regionBatches);
      (structure?.group ?? this.group).add(batch);
    }
    if (!usedCube) cube.dispose();
    this.distantFacades.finish(this.group);
    for (const item of this.items.values()) if (item.broken) this.distantFacades.setPanel(item.id,this.hiddenPanel);
    this.facadeFittings.finish(this.group, this.loadedRegions, this.collision);
  }

  private openFracture(item: DestructibleItem): void {
    // Tower glazing has its own glass edge batch in tower-local coordinates.
    if (item.mesh.userData.curtainWall || item.mesh.userData.rockColor !== undefined) return;
    this.fractureEdges.open(item, this.items);
    const opening = /^(.*_(?:front|back|left|right))_(\d+)_(\d+)$/.exec(item.id);
    if (!opening) return;
    const [, face, row, col] = opening;
    for (const [dy, dx] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const neighbor = this.items.get(`${face}_${Number(row) + dy}_${Number(col) + dx}`);
      if (neighbor && !neighbor.mesh.parent && neighbor.mesh.children.length) this.group.add(neighbor.mesh);
    }
  }

  private updateShellPanel(item: DestructibleItem): void {
    item.batchedStone?.setVisible(!item.broken);
    const cut = item.cityStructureId !== undefined && this.cutStructures.has(item.cityStructureId);
    this.facadeFittings.update(item, this.loadedRegions.has(item.regionId) && !cut, this.collision);
    const instance = this.shellPanels.get(item.id);
    if (!instance) return;
    const matrix=item.broken || cut ? this.hiddenPanel : instance.matrix;
    instance.batch.setMatrixAt(instance.slot,matrix);
    this.distantFacades.setPanel(item.id,matrix);
    instance.batch.instanceMatrix.needsUpdate = true;
    if (!item.mesh.userData.curtainWall) return;
    let edges = this.glassEdges.get(instance.batch);
    if (!edges) {
      if (!item.broken || cut) return;
      const mesh = new THREE.InstancedMesh(this.brokenGlazing, this.shardMaterial, instance.batch.count);
      mesh.name = 'Vidrio en los bordes de la brecha';
      mesh.boundingSphere = instance.batch.boundingSphere!.clone();
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      instance.batch.add(mesh);
      edges = { mesh, ids: [], slots: new Map() };
      this.glassEdges.set(instance.batch, edges);
    }
    const slot = edges.slots.get(item.id);
    if (item.broken && !cut && slot === undefined) {
      edges.mesh.setMatrixAt(edges.ids.length, instance.matrix);
      edges.slots.set(item.id, edges.ids.length);
      edges.ids.push(item.id);
    } else if ((!item.broken || cut) && slot !== undefined) {
      const lastId = edges.ids.pop()!;
      edges.slots.delete(item.id);
      if (lastId !== item.id) {
        edges.mesh.setMatrixAt(slot, this.shellPanels.get(lastId)!.matrix);
        edges.ids[slot] = lastId;
        edges.slots.set(lastId, slot);
      }
    }
    edges.mesh.count = edges.ids.length;
    edges.mesh.visible = edges.mesh.count > 0;
    edges.mesh.instanceMatrix.needsUpdate = true;
  }

  public getShellPanelForQa(id: string) {
    const panel = this.shellPanels.get(id);
    if (!panel) return null;
    const matrix = new THREE.Matrix4();
    panel.batch.getMatrixAt(panel.slot, matrix);
    const visible = panel.batch.visible && panel.batch.parent?.visible === true;
    const far=this.distantFacades.panelStatus(id);
    return { loaded:panel.batch.visible || Boolean(far?.active), rendered:(visible && matrix.determinant()>.001) || Boolean(far?.drawn), distant:Boolean(far?.active) };
  }

  private registerItemCollider(it: DestructibleItem): void {
    const up = this._up.set(0, 1, 0).applyQuaternion(it.baseQuat);
    const colCenter = it.kind === 'tree' || it.kind === 'prop'
      ? it.basePos.clone().addScaledVector(up, it.halfExtents.y)
      : it.position.clone();
    this.collision.addOBB(
      CollisionWorld.makeOrientedBox({
        id: it.colliderId,
        center: colCenter,
        quat: it.baseQuat,
        hx: it.halfExtents.x,
        hy: it.halfExtents.y,
        hz: it.halfExtents.z,
        surface:
          it.kind === 'tree' || it.materialKey === 'light_wood'
            ? 'wood'
            : it.materialKey === 'heavy_steel'
              ? 'metal'
              : 'concrete',
        isSolid: true,
        tag:
          it.kind === 'tree'
            ? 'tree'
            : it.kind === 'wall_module'
              ? 'wall'
              : it.kind === 'support_column'
                ? 'column'
                : 'prop',
        regionId: it.regionId,
      })
    );
  }

  private registerBuildingUpperCollider(b: CollapsibleBuilding): void {
    const trim = b.canopy ? 0 : 0.15;
    const center = b.center.clone().addScaledVector(b.baseUp, b.columnHeight + b.upperHeight * 0.5 + trim);
    this.collision.addOBB(
      CollisionWorld.makeOrientedBox({
        id: b.upperColliderId,
        center,
        quat: b.baseQuat,
        hx: b.width * 0.5,
        hy: b.upperHeight * 0.5 + (b.canopy ? 0 : 0.25),
        hz: b.depth * 0.5,
        surface: 'concrete',
        isSolid: true,
        isClimbableRoof: true,
        tag: 'building',
        regionId: b.regionId,
      })
    );
  }

  private registerBuildingRubbleCollider(b: CollapsibleBuilding): void {
    const halfHeight = b.canopy ? 0.38 : 1.2;
    if (!b.rubbleMesh.geometry.getAttribute('position')) {
      b.rubbleMesh.geometry.dispose();
      b.rubbleMesh.geometry = cityRubbleGeometry(b.id,b.width*.45,b.depth*.45,halfHeight*2);
    }
    const center = b.center.clone().addScaledVector(b.baseUp, halfHeight);
    this.collision.addOBB(
      CollisionWorld.makeOrientedBox({
        id: b.rubbleColliderId,
        center,
        quat: b.baseQuat,
        hx: b.width * 0.45,
        hy: halfHeight,
        hz: b.depth * 0.45,
        surface: 'concrete',
        isSolid: true,
        tag: 'debris',
        regionId: b.regionId,
      })
    );
  }

  public addTreeOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    id: string,
    cityId: CityId,
    lx: number,
    lyOffset: number,
    lz: number,
    scale = 1,
    palm = false
  ): number {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    placeOnSphere(frame, lx, lyOffset, lz, pos, quat);

    const grp = new THREE.Group();
    grp.position.copy(pos);
    grp.quaternion.copy(quat);
    const growth = treeGrowth(id);
    const model = new THREE.Group();
    model.scale.set(growth.girth, growth.height, growth.girth);
    model.rotation.y = lx * .41 + lz * .73;
    grp.add(model);

    if (palm) {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18 * scale, 0.32 * scale, 7.2 * scale, 7),
        this.sharedMats.trunk
      );
      trunk.position.y = 3.6 * scale;
      trunk.castShadow = true;
      model.add(trunk);
      if (regionId === 'costa_ambar') addCoastalFronds(model, scale, Math.round(lx + lz));
      else addPalmFronds(model, scale, lx * .48 + lz);
    } else {
      const variant = Math.abs(Math.round(lx + lz)) % 3;
      addAvenueTree(model, this.sharedMats.trunk, variant, scale);
    }

    const radius = .38 * scale * growth.girth;
    this.registerStreetModel(regionId, cityId, id, 'tree', grp,
      new THREE.Vector3(radius, (palm ? 6.8 : 4.2) * scale * growth.height / 2, radius));
    return radius;
  }

  public addStreetPropOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    id: string,
    cityId: CityId,
    variant: 'lamp' | 'sign' | 'bench' | 'fence',
    lx: number,
    lyOffset: number,
    lz: number,
    rotY = 0
  ): void {
    const basePos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    placeOnSphere(frame, lx, lyOffset, lz, basePos, quat, rotY);

    const grp = new THREE.Group();
    grp.position.copy(basePos);
    grp.quaternion.copy(quat);
    let hx = 0.35, hy = 1.6, hz = 0.35;

    if (variant === 'lamp') {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.13, 6.2, 6), this.sharedMats.metal);
      pole.position.y = 3.1;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.16), this.sharedMats.metal);
      arm.position.set(0.6, 6.1, 0);
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.14, 0.28),
        new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0x55482b })
      );
      head.position.set(1.2, 6.02, 0);
      grp.add(pole, arm, head);
      hx = 0.28; hy = 3.1; hz = 0.28;
    } else if (variant === 'sign') {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.8, 6), this.sharedMats.metal);
      post.position.y = 1.4;
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.85, 0.08), this.sharedMats.signRed);
      board.position.y = 2.65;
      grp.add(post, board);
      hx = 0.32; hy = 1.45; hz = 0.32;
    } else if (variant === 'bench') {
      const profile = new THREE.BoxGeometry(1, 1, 1);
      const slats = new THREE.InstancedMesh(profile, this.sharedMats.wood, 8);
      const frame = new THREE.InstancedMesh(profile, this.sharedMats.metal, 8);
      const part = new THREE.Object3D();
      const place = (batch: THREE.InstancedMesh, index: number, x: number, y: number, z: number,
        width: number, height: number, depth: number, pitch = 0) => {
        part.position.set(x, y, z);
        part.scale.set(width, height, depth);
        part.rotation.x = pitch;
        part.updateMatrix();
        batch.setMatrixAt(index, part.matrix);
      };
      for (let i = 0; i < 5; i++) {
        place(slats, i, 0, 0.437, -0.188 + i * 0.101, 1.8, 0.036, 0.084);
      }
      for (let i = 0; i < 3; i++) {
        place(slats, i + 5, 0, 0.58 + i * 0.119, -0.214 - i * 0.019, 1.8, 0.094, 0.033, -0.16);
      }
      for (let side = 0; side < 2; side++) {
        const x = side === 0 ? -0.69 : 0.69;
        const i = side * 4;
        place(frame, i, x, 0.197, 0.173, 0.04, 0.394, 0.045, -0.08);
        place(frame, i + 1, x, 0.197, -0.177, 0.04, 0.394, 0.045, 0.08);
        place(frame, i + 2, x, 0.398, 0, 0.05, 0.043, 0.48);
        place(frame, i + 3, x, 0.613, -0.253, 0.035, 0.479, 0.037, -0.16);
      }
      for (const batch of [slats, frame]) {
        batch.castShadow = true;
        batch.receiveShadow = true;
        grp.add(batch);
      }
      hx = 0.9; hy = 0.435; hz = 0.31;
    } else {
      const rail1 = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 0.16), this.sharedMats.metal);
      rail1.position.y = 0.95;
      const rail2 = rail1.clone();
      rail2.position.y = 0.5;
      for (const px of [-1.5, 0, 1.5]) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.15, 0.18), this.sharedMats.metal);
        p.position.set(px, 0.58, 0);
        grp.add(p);
      }
      grp.add(rail1, rail2);
      hx = 1.7; hy = 0.6; hz = 0.25;
    }

    this.registerStreetModel(regionId,cityId,id,variant,grp,new THREE.Vector3(hx,hy,hz));
  }

  public registerStreetModel(regionId:RegionId,cityId:CityId,id:string,shape:Exclude<PickupShape,'rock'>,
    mesh:THREE.Group,halfExtents:THREE.Vector3,label?:string) {
    mesh.visible=this.loadedRegions.has(regionId);
    this.group.add(mesh);
    const tree=shape==='tree', wood=tree || shape==='bench' || shape==='table';
    const position=mesh.position.clone();
    if(!tree)position.addScaledVector(new THREE.Vector3(0,1,0).applyQuaternion(mesh.quaternion),halfExtents.y);
    const item:DestructibleItem={
      id,cityId,regionId,kind:tree?'tree':'prop',pickupShape:shape,pickupLabel:label,
      materialKey:wood?'light_wood':'heavy_steel',position,basePos:mesh.position.clone(),baseQuat:mesh.quaternion.clone(),
      halfExtents,hp:tree?22:12,maxHp:tree?22:12,resistance:tree?6:4,broken:false,mesh,colliderId:'col_'+id,
      fallVel:new THREE.Vector3(),fallRotAxis:new THREE.Vector3(1,0,0),fallAngle:0,
      fallTargetAngle:Math.PI*(tree?.48:.5),settling:false,appliedAttacks:new Set(),
    };
    this.items.set(id,item);
    if(mesh.visible)this.registerItemCollider(item);
  }

  public addWallModuleOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    id: string,
    cityId: CityId,
    lx: number,
    lyOffset: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    colorHex = 0xd8cfc2,
    materialKey: WallMaterialKey = 'reinforced_concrete',
    customMaterial?: THREE.Material,
    placement?: { position: THREE.Vector3; quaternion: THREE.Quaternion; geometry?: THREE.BufferGeometry },
  ): void {
    const centerPos = placement?.position.clone() ?? new THREE.Vector3();
    const quat = placement?.quaternion.clone() ?? new THREE.Quaternion();
    if (!placement) placeOnSphere(frame, lx, lyOffset + h * 0.5, lz, centerPos, quat);
    this.makeWall({ id, cityId, regionId, center: centerPos, quaternion: quat, size: [w, h, d], materialKey, material: customMaterial,
      geometry: placement?.geometry }, colorHex);
  }

  public addCityMember(opts: CityMemberSpec): DestructibleItem {
    return this.makeWall(opts);
  }

  private makeWall(
    opts: Omit<CityMemberSpec, 'structureId' | 'role' | 'material'> & {
      structureId?: string; role?: CityMemberSpec['role']; material?: THREE.Material; geometry?: THREE.BufferGeometry;
    },
    colorHex = 0xd8cfc2
  ): DestructibleItem {
    const { id, cityId, regionId, center: centerPos, quaternion: quat, size: [w, h, d] } = opts;
    const materialKey = opts.materialKey ?? 'reinforced_concrete';
    const matCfg = GAMEPLAY_CONFIG.materials[materialKey];
    const customMaterial = opts.material;

    const grp = new THREE.Group();
    if (customMaterial?.userData.windowReveals || customMaterial?.userData.recessedGlazing) {
      grp.userData.glassCladding = true;
    }
    grp.position.copy(centerPos);
    grp.quaternion.copy(quat);

    const baseMat =
      materialKey === 'light_wood'
        ? this.sharedMats.wood
        : materialKey === 'heavy_steel'
          ? this.sharedMats.steel
          : this.sharedMats.concrete;
    const mat = customMaterial ?? baseMat.clone();
    if (!customMaterial && materialKey === 'reinforced_concrete') (mat as THREE.MeshStandardMaterial).color.setHex(colorHex);

    const mesh = new THREE.Mesh(opts.geometry ?? (opts.curtainWall ? this.glazingPane : new THREE.BoxGeometry(w, h, d)), mat);
    if (!opts.geometry && !opts.curtainWall && mesh.geometry instanceof THREE.BoxGeometry) {
      scaleCladdingUVs(mesh.geometry, mat, w, h, d);
    }
    if (opts.curtainWall) {
      mesh.scale.set(w, h, d);
      grp.userData.curtainWall = true;
      grp.userData.glassCladding = true;
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    grp.add(mesh);

    if (!customMaterial) {
    const bandColor = materialKey === 'light_wood' ? 0xd99b26 : materialKey === 'heavy_steel' ? 0x38bdf8 : 0xa44a3f;
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.06, 0.35, d + 0.06),
      new THREE.MeshStandardMaterial({ color: bandColor, roughness: 0.65 })
    );
    band.position.y = 0.25;
    grp.add(band);

    }

    grp.visible = this.loadedRegions.has(regionId);
    this.group.add(grp);
    const item: DestructibleItem = {
      id,
      cityId,
      regionId,
      kind: opts.role === 'support' ? 'support_column' : 'wall_module',
      materialKey,
      position: centerPos.clone(),
      basePos: centerPos.clone(),
      baseQuat: quat.clone(),
      halfExtents: new THREE.Vector3(w * 0.5, h * 0.5, d * 0.5),
      hp: opts.health ?? matCfg.hp,
      maxHp: opts.health ?? matCfg.hp,
      resistance: opts.resistance ?? matCfg.resistance,
      broken: false,
      mesh: grp,
      colliderId: `col_${id}`,
      cityStructureId: opts.structureId,
      fallVel: new THREE.Vector3(),
      fallRotAxis: new THREE.Vector3(1, 0, 0),
      fallAngle: 0,
      fallTargetAngle: 0,
      settling: false,
      appliedAttacks: new Set(),
    };
    this.items.set(id, item);
    if (this.loadedRegions.has(regionId)) this.registerItemCollider(item);
    return item;
  }

  public addCityStructure(opts: CityStructureSpec): void {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(opts.quaternion);
    const inverse = opts.quaternion.clone().invert();
    const pieces = opts.structuralColliders.map(box => ({
      box, localCenter: box.origin.clone().sub(opts.base).applyQuaternion(inverse),
      localOrientation: inverse.clone().multiply(box.quat),
    }));
    const rubble = new THREE.Group();
    rubble.name = `${opts.label} · restos estructurales`;
    rubble.position.copy(opts.base);
    rubble.quaternion.copy(opts.quaternion);
    const width = opts.width * 0.72;
    const depth = opts.depth * 0.72;
    const height = THREE.MathUtils.clamp(opts.width * 0.04, 0.55, 1.42);
    this.group.add(rubble);
    const rubbleCollider = CollisionWorld.makeOrientedBox({
      id: `col_${opts.id}_rubble`, center: opts.base.clone().addScaledVector(up, height / 2), quat: opts.quaternion,
      hx: width / 2, hy: height / 2, hz: depth / 2, surface: 'concrete', isSolid: true,
      isClimbableRoof: true, tag: 'building', regionId: opts.regionId,
    });
    const maxHealth = THREE.MathUtils.clamp(95 + opts.height * .9 + Math.max(opts.width, opts.depth) * 1.4, 108, 320);
    const structure: CityStructure = {
      ...opts, up, pieces, tilt: new THREE.Vector3(1, 0, 0), health: maxHealth, maxHealth, appliedAttacks: new Set(),
      rubble, rubbleCollider, collapsed: false, progress: 0,
    };
    this.cityStructures.set(opts.id, structure);
    for (const { box } of pieces) this.cityStructuresByCollider.set(box.id, structure);
    this.syncCityStructure(structure);
  }

  private furnishRubble(structure: CityStructure): void {
    const box=structure.rubbleCollider;
    const geometry=cityRubbleGeometry(structure.id,box.maxX,box.maxZ,box.maxY*2,structure.rubbleTints);
    const bed=new THREE.Mesh(geometry,this.sharedMats.masonry);
    bed.castShadow=bed.receiveShadow=true;
    structure.rubble.add(bed);
  }

  private releaseMasonry(structure:CityStructure) {
    const box=structure.rubbleCollider;
    for(let i=0;i<2;i++){
      const size:[number,number,number]=i?[1.22,.74,.97]:[2.65,1.36,1.27];
      const local=new THREE.Vector3(box.maxX*(i?.75:-.61),2*box.maxY+size[1]*.5+.18,box.maxZ*(i?-.39:.61));
      const position=local.applyQuaternion(structure.quaternion).add(structure.base);
      const outward=new THREE.Vector3(i?.8:-.65,0,i?-.6:.76).applyQuaternion(structure.quaternion);
      const mesh=new THREE.Mesh(cityRubbleGeometry(structure.id+'_'+i,size[0]/2,size[2]/2,size[1],structure.rubbleTints,true),
        this.sharedMats.masonry);
      mesh.castShadow=mesh.receiveShadow=true;
      const visual=new THREE.Group();visual.add(mesh);
      const prop=this.spawnDynamicProp({label:i?'Bloque de mampostería':'Losa fracturada',kind:'debris',
        cityId:structure.cityId,regionId:structure.regionId,pos:position,dir:outward,mass:i?.53:1.92,colorHex:0x998f82,
        fragment:{parentId:structure.id,visual,size,surface:'concrete'}});
      prop.mesh.quaternion.copy(structure.quaternion);
      prop.velocity.copy(outward).multiplyScalar(1.2).addScaledVector(structure.up,.72);
      prop.angVel.multiplyScalar(.24);
      this.updatePropCollider(prop);
    }
  }

  public canCutCityStructure(id: string): boolean {
    const structure = this.cityStructures.get(id);
    return !!structure && !structure.collapsed;
  }

  public setCityStructureCut(id: string, cut: boolean): boolean {
    const structure = this.cityStructures.get(id);
    if (!structure || (cut && structure.collapsed)) return false;
    if (this.cutStructures.has(id) === cut) return true;
    if (cut) { this.clearBreach(structure); this.cutStructures.add(id); }
    else this.cutStructures.delete(id);
    this.syncCityStructure(structure);
    if (!cut && !structure.collapsed) {
      const loaded = this.loadedRegions.has(structure.regionId);
      for (const id of structure.memberIds) {
        const item = this.items.get(id);
        if (!item) continue;
        item.mesh.visible = loaded && !item.broken;
        if (item.mesh.visible) this.registerItemCollider(item);
        this.updateShellPanel(item);
      }
    }
    return true;
  }

  private syncCityStructure(structure: CityStructure): void {
    const loaded = this.loadedRegions.has(structure.regionId);
    const cut = !structure.collapsed && this.cutStructures.has(structure.id);
    const lyingInRubble = structure.collapsed && structure.progress >= 1;
    structure.syncBatch?.(cut || lyingInRubble ? 'rubble' : structure.collapsed || structure.breach ? 'falling' : 'intact');
    if(lyingInRubble && loaded && structure.rubble.children.length===0) this.furnishRubble(structure);
    structure.group.visible = loaded && !lyingInRubble && !cut;
    structure.rubble.visible = loaded && lyingInRubble;
    if (structure.rubble.visible) this.collision.addOBB(structure.rubbleCollider);
    else this.collision.removeBoxById(structure.rubbleCollider.id);
    if (structure.breach) {
      for (const {box} of structure.pieces) this.collision.removeBoxById(box.id);
      for (const box of structure.breach.boxes.values()) {
        if (structure.group.visible) this.collision.addOBB(box);
        else this.collision.removeBoxById(box.id);
      }
    } else if (structure.group.visible) this.syncCityPieces(structure);
    else for (const { box } of structure.pieces) this.collision.removeBoxById(box.id);
    if (cut) for (const id of structure.memberIds) {
      const member = this.items.get(id);
      if (!member) continue;
      member.mesh.visible = false;
      this.collision.removeBoxById(member.colliderId);
      this.updateShellPanel(member);
    }
  }

  private syncCityPieces(structure: CityStructure): void {
    for (const { box, localCenter, localOrientation } of structure.pieces) {
      const { group } = structure;
      const center = localCenter.clone().applyQuaternion(group.quaternion).add(group.position);
      const quat = group.quaternion.clone().multiply(localOrientation);
      this.collision.updateOBB(CollisionWorld.makeOrientedBox({
        id: box.id, center, quat, hx: box.maxX, hy: box.maxY, hz: box.maxZ, surface: box.surface,
        isSolid: box.isSolid, isClimbableRoof: box.isClimbableRoof, tag: box.tag, regionId: structure.regionId,
      }));
    }
  }

  private collapseCityStructure(structure: CityStructure, hit: THREE.Vector3 | null): void {
    if (structure.collapsed || (hit && this.cutStructures.has(structure.id))) return;
    this.clearBreach(structure);
    structure.collapsed = true;
    structure.health = 0;
    structure.progress = hit ? 0 : 1;
    if(hit)this.fallingStructures.add(structure);
    if (hit) {
      structure.tilt.crossVectors(structure.up, hit);
      if (structure.tilt.lengthSq() < 0.001) structure.tilt.set(1, 0, 0).applyQuaternion(structure.quaternion);
      structure.tilt.normalize();
    }
    for (const id of structure.memberIds) {
      const item = this.items.get(id);
      if (!item) continue;
      item.broken = true;
      item.hp = 0;
      item.mesh.visible = false;
      this.collision.removeBoxById(item.colliderId);
    }
    this.syncCityStructure(structure);
    if (hit) {
      this.vfx.emitDustBurst(structure.base.clone().addScaledVector(structure.up, 2.8), 26, 0xb6ac9d);
      this.callbacks.onCityStructureCollapse?.(structure);
    }
  }

  private restoreCityStructure(structure: CityStructure): void {
    if (structure.breach) {
      this.clearBreach(structure);
      this.syncCityStructure(structure);
    }
    structure.health = structure.maxHealth;
    structure.appliedAttacks.clear();
    if (!structure.collapsed) {
      if (this.cutStructures.has(structure.id)) this.syncCityStructure(structure);
      return;
    }
    structure.collapsed = false;
    this.fallingStructures.delete(structure);
    for(const mesh of [...structure.rubble.children]){
      if(mesh instanceof THREE.Mesh)mesh.geometry.dispose();
      mesh.removeFromParent();
    }
    structure.progress = 0;
    structure.group.position.copy(structure.base);
    structure.group.quaternion.copy(structure.quaternion);
    this.syncCityStructure(structure);
  }

  public getCityDestructionSnapshot() {
    const itemState = (id: string) => {
      const item = this.items.get(id)!;
      return {
        id, position: item.position.toArray(), health: item.hp, maxHealth: item.maxHp, broken: item.broken,
        hasCollider: Boolean(this.collision.getBoxById(item.colliderId)), halfExtents: item.halfExtents.toArray(),
        front: new THREE.Vector3(0, 0, 1).applyQuaternion(item.baseQuat).toArray(),
      };
    };
    return { structures: Array.from(this.cityStructures.values(), structure => {
      const structuralColliders = structure.breach ? [...structure.breach.boxes.keys()] : structure.pieces.map(({ box }) => box.id);
      const active = structuralColliders.map(id => this.collision.getBoxById(id)).filter((box): box is OBBCollider => Boolean(box));
      return {
        id: structure.id, label: structure.label, regionId: structure.regionId, base: structure.base.toArray(),
        up: structure.up.toArray(), collapsed: structure.collapsed, factor: structure.progress,
        health: structure.health, maxHealth: structure.maxHealth, apertures: structure.breach?.holes.length ?? 0,
        structuralColliders, activeStructuralColliders: active.map(({ id }) => id),
        activeFallingColliders: structure.collapsed ? active.map(({ id, origin }) => ({ id, position: origin.toArray() })) : [],
        rubbleColliderId: structure.rubbleCollider.id, rubbleActive: Boolean(this.collision.getBoxById(structure.rubbleCollider.id)),
        supports: structure.supportIds.map(itemState), members: structure.memberIds.map(itemState),
      };
    }) };
  }

  public addCollapsibleBuildingOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    id: string,
    cityId: CityId,
    lx: number,
    lyOffset: number,
    lz: number,
    width = 14,
    depth = 12,
    upperHeight = 7.2,
    placement?: { position: THREE.Vector3; quaternion: THREE.Quaternion; columnHeight?: number; canopy?: boolean },
  ): void {
    const basePos = placement?.position.clone() ?? new THREE.Vector3();
    const baseQuat = placement?.quaternion.clone() ?? new THREE.Quaternion();
    if (!placement) placeOnSphere(frame, lx, lyOffset, lz, basePos, baseQuat);
    const baseUp = new THREE.Vector3(0, 1, 0).applyQuaternion(baseQuat).normalize();
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(baseQuat).normalize();
    const fwdVec = new THREE.Vector3(0, 0, 1).applyQuaternion(baseQuat).normalize();

    const colH = placement?.columnHeight ?? 4.2;
    const canopy = placement?.canopy ?? false;
    const columnIds: string[] = [];
    const offsets = [
      [-width * 0.42, -depth * 0.42],
      [width * 0.42, -depth * 0.42],
      [-width * 0.42, depth * 0.42],
      [width * 0.42, depth * 0.42],
    ];

    offsets.forEach(([ox, oz], idx) => {
      const colId = `${id}_col_${idx}`;
      columnIds.push(colId);
      const colCenter = basePos
        .clone()
        .addScaledVector(rightVec, ox)
        .addScaledVector(fwdVec, oz)
        .addScaledVector(baseUp, colH * 0.5);

      const columnWidth = canopy ? 0.38 : 1.3;
      const colMesh = new THREE.Mesh(new THREE.BoxGeometry(columnWidth, colH, columnWidth), this.sharedMats.column);
      colMesh.position.copy(colCenter);
      colMesh.quaternion.copy(baseQuat);
      colMesh.castShadow = true;
      colMesh.receiveShadow = true;
      colMesh.visible = this.loadedRegions.has(regionId);
      this.group.add(colMesh);

      const item: DestructibleItem = {
        id: colId,
        cityId,
        regionId,
        kind: 'support_column',
        materialKey: 'reinforced_concrete',
        position: colCenter.clone(),
        basePos: colCenter.clone(),
        baseQuat: baseQuat.clone(),
        halfExtents: new THREE.Vector3(columnWidth * 0.5 + 0.03, colH * 0.5, columnWidth * 0.5 + 0.03),
        hp: 30,
        maxHp: 30,
        resistance: 8,
        broken: false,
        mesh: colMesh,
        colliderId: `col_${colId}`,
        buildingId: id,
        fallVel: new THREE.Vector3(),
        fallRotAxis: new THREE.Vector3(1, 0, 0),
        fallAngle: 0,
        fallTargetAngle: 0,
        settling: false,
        appliedAttacks: new Set(),
      };
      this.items.set(colId, item);
      if (this.loadedRegions.has(regionId)) this.registerItemCollider(item);
    });

    const upperMesh = new THREE.Group();
    upperMesh.position.copy(basePos).addScaledVector(baseUp, colH);
    upperMesh.quaternion.copy(baseQuat);
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, upperHeight, depth), this.sharedMats.concrete);
    body.position.y = upperHeight * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(width + 0.6, 0.6, depth + 0.6), this.sharedMats.rubble);
    roofTrim.position.y = upperHeight + 0.3;
    const winBand = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.14, 1.8, depth * 0.72),
      new THREE.MeshStandardMaterial({ color: 0x354a5c, roughness: 0.25, metalness: 0.5 })
    );
    winBand.position.y = upperHeight * 0.55;
    upperMesh.add(body);
    if (!canopy) upperMesh.add(roofTrim, winBand);
    upperMesh.visible = this.loadedRegions.has(regionId);
    this.group.add(upperMesh);

    const rubbleMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.sharedMats.masonry);
    rubbleMesh.position.copy(basePos);
    rubbleMesh.quaternion.copy(baseQuat);
    rubbleMesh.visible = false;
    rubbleMesh.castShadow = true;
    rubbleMesh.receiveShadow = true;
    this.group.add(rubbleMesh);

    const building: CollapsibleBuilding = {
      id,
      cityId,
      regionId,
      center: basePos,
      baseUp,
      baseQuat,
      width,
      depth,
      upperHeight,
      upperMesh,
      rubbleMesh,
      upperColliderId: `col_${id}_upper`,
      rubbleColliderId: `col_${id}_rubble`,
      columnIds,
      columnHeight: colH,
      canopy,
      collapsed: false,
      collapseProgress: 0,
    };
    this.buildings.set(id, building);
    if (this.loadedRegions.has(regionId)) this.registerBuildingUpperCollider(building);
  }

  public addSharedPropOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    opts: {
      id: string;
      label: string;
      kind: GrabbableKind;
      cityId: CityId;
      lx: number;
      lyOffset: number;
      lz: number;
      mass: number;
      size?: [number, number, number];
      colorHex?: number;
      permanent?: boolean;
      placement?: { position: THREE.Vector3; quaternion: THREE.Quaternion };
      surface?: SurfaceType;
      collisionShape?: 'box';
      breakage?: PropBreakage;
    }
  ): SharedPhysicsProp {
    const tex = getProceduralTextures();
    const [sx, sy, sz] =
      opts.size ?? (opts.mass > 2.2 ? [2.6, 1.9, 2.6] : opts.mass < 0.8 ? [1.3, 1.1, 1.3] : [1.8, 1.5, 1.8]);
    const grp = new THREE.Group();
    const color =
      opts.colorHex ??
      (opts.kind === 'fragile_cargo' ? 0x38bdf8 : opts.mass > 2.2 ? 0x475569 : opts.mass < 0.8 ? 0xb87e2e : 0x3a6454);

    const mesh = opts.kind === 'boulder' ? handheldStone(rockForCity(opts.cityId), sx, sy, sz, color, opts.id) : new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      new THREE.MeshStandardMaterial({
        map: tex.containerCorrugated,
        color,
        roughness: 0.55,
        metalness: 0.35,
      })
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    grp.add(mesh);

    if (opts.kind === 'fragile_cargo') {
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(sx + 0.08, 0.25, sz + 0.08),
        new THREE.MeshBasicMaterial({ color: 0xfacc15 })
      );
      grp.add(band);
    }

    const halfH = sy * 0.5;
    const gripX = Math.min(0.32, sx * 0.29);
    const gripZ = -Math.min(0.12, sz * 0.24);
    const { placement } = opts;
    const worldPos = placement?.position.clone() ?? new THREE.Vector3();
    const worldQuat = placement?.quaternion.clone() ?? new THREE.Quaternion();
    if (!placement) placeOnSphere(frame, opts.lx, opts.lyOffset + halfH, opts.lz, worldPos, worldQuat);

    grp.position.copy(worldPos);
    grp.quaternion.copy(worldQuat);
    grp.visible = this.loadedRegions.has(regionId);
    this.group.add(grp);

    const prop: SharedPhysicsProp = {
      id: opts.id,
      label: opts.label,
      kind: opts.kind,
      cityId: opts.cityId,
      mesh: grp,
      position: worldPos,
      velocity: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      mass: opts.mass,
      hp: opts.breakage?.health ?? 40 * opts.mass,
      maxHp: opts.breakage?.health ?? 40 * opts.mass,
      damageState: 'intact',
      radius: Math.max(sx, sz) * 0.55,
      halfHeight: halfH,
      collisionHalfExtents: opts.collisionShape === 'box' ? new THREE.Vector3(sx, sy, sz).multiplyScalar(0.5) : undefined,
      surface: opts.surface,
      breakage: opts.breakage,
      carryContacts: [new THREE.Vector3(-gripX, -halfH, gripZ), new THREE.Vector3(gripX, -halfH, gripZ)],
      isHeld: false,
      isShielded: false,
      wasThrown: false,
      asleep: true,
      colliderId: `col_prop_${opts.id}`,
      fragileIntegrity: opts.kind === 'fragile_cargo' ? 100 : undefined,
      appliedAttacks: new Set(),
    };
    this.sharedProps.push(prop);
    this.propRegionMap.set(prop.id, regionId);
    if (prop.breakage) this.breakableProps.set(prop.id, prop);
    if (opts.permanent) {
      this.homeProps.set(opts.id, { pos: worldPos.clone(), quat: worldQuat.clone(), regionId, mass: opts.mass });
    }
    if (this.loadedRegions.has(regionId)) this.updatePropCollider(prop);
    return prop;
  }

  public detachStreetPickup(id:string, fromSave:boolean):PickupModel|null {
    const item=this.items.get(id);
    const shape=item?.pickupShape;
    if(!item || !shape || (item.broken && !fromSave)) return null;
    item.broken=true; item.settling=false;item.fallAngle=0;
    this.settlingItems.delete(item);item.mesh.visible=false;
    this.collision.removeBoxById(item.colliderId);
    const visual=new THREE.Group();
    // A bench still uses the same instanced slats and an uprooted tree keeps its canopy.
    for(const child of item.mesh.children) visual.add(child.clone(true));
    const h=item.halfExtents;
    const mass=shape==='tree'?Math.max(.23,h.x*h.x*h.y*2.9):shape==='lamp'?.16:shape==='bench'?.09:shape==='table'?.12:shape==='fence'?.075:.035;
    return {shape,label:item.pickupLabel,visual,mass,base:item.basePos,orientation:item.baseQuat,half:h.clone(),
      centerY:h.y,material:item.materialKey==='light_wood'?'wood':'metal',
      dispose:()=>visual.traverse(n=>{if(n instanceof THREE.InstancedMesh)n.dispose();})};
  }

  public restoreStreetPickup(item: DestructibleItem) { this.restoreSingleItem(item); }

  private readonly pickupRotation=new THREE.Quaternion();
  private readonly pickupEuler=new THREE.Euler();

  private readonly detachedCleanup=new Map<string,()=>void>();

  public registerWorldPickup(source:string,label:string,mesh:THREE.Group,position:THREE.Vector3,half:THREE.Vector3,
    contacts:[THREE.Vector3,THREE.Vector3],mass:number,surface:SurfaceType,kind:'tree_log'|'debris',cityId:CityId,dispose?:()=>void):SharedPhysicsProp {
    const id='lifted_'+source;
    const prop:SharedPhysicsProp={id,worldSourceId:source,label,kind,cityId,
      mesh,position:position.clone(),velocity:new THREE.Vector3(),angVel:new THREE.Vector3(),collisionHalfExtents:half,
      mass,surface,hp:80,maxHp:80,damageState:'intact',radius:Math.max(half.x,half.z),halfHeight:half.y,
      carryContacts:contacts,isHeld:false,isShielded:false,wasThrown:false,asleep:true,colliderId:'col_prop_'+id,appliedAttacks:new Set()};
    this.sharedProps.push(prop);this.group.add(mesh);
    this.propRegionMap.set(id,cityId);this.ambientPropIds.add(id);
    if(dispose)this.detachedCleanup.set(id,dispose);
    this.updatePropCollider(prop);
    return prop;
  }

  public spawnNatureFragment(cityId: CityId, pos: THREE.Vector3, dir: THREE.Vector3, tree: boolean,
    size?: [number, number, number]): SharedPhysicsProp {
    const mass = size ? size[0] * size[1] * size[2] * 1.15 : tree ? .8 : 1.2;
    const prop = this.spawnDynamicProp({label: tree ? 'Tronco desprendido' : 'Roca suelta',
      kind: tree ? 'tree_log' : 'boulder', cityId, regionId: cityId, pos, dir, mass, size,
      colorHex: tree ? 0x68513c : 0x88857a});
    this.ambientPropIds.add(prop.id);
    return prop;
  }

  public spawnRobotWeaponPart(cityId: CityId, pos: THREE.Vector3, dir: THREE.Vector3): SharedPhysicsProp {
    return this.spawnDynamicProp({
      label: 'Cañón de robot',
      kind: 'robot_part',
      cityId,
      regionId: cityId as RegionId,
      pos,
      dir,
      mass: 1.1,
      colorHex: 0xd97706,
    });
  }

  private spawnDynamicProp(opts: {
    label: string;
    kind: GrabbableKind;
    cityId: CityId;
    regionId: RegionId;
    pos: THREE.Vector3;
    dir: THREE.Vector3;
    mass: number;
    colorHex: number;
    size?: [number, number, number];
    fragment?: { parentId: string; visual: THREE.Group; size: [number, number, number]; surface?: SurfaceType };
  }): SharedPhysicsProp {
    const dynamicProps = this.sharedProps.filter((p) => !this.homeProps.has(p.id) && !p.worldSourceId && !p.isHeld);
    if (dynamicProps.length >= this.maxDynamicProps) {
      this.removePropById(dynamicProps[0].id);
    }

    const id = `dyn_${opts.kind}_${++this.dynamicCounter}`;
    const grp = new THREE.Group();
    const size = opts.fragment?.size ?? opts.size;
    if (opts.fragment) {
      grp.add(opts.fragment.visual);
    } else if (opts.kind === 'boulder') {
      const [width, height, depth] = size ?? [1.65, 1.1, 1.45];
      grp.add(handheldStone(rockAt(getUpAt(opts.pos), id), width, height, depth, opts.colorHex, id));
    } else if (opts.kind === 'tree_log') {
      const logMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 3.6, 8), this.sharedMats.trunk);
      logMesh.rotation.z = Math.PI / 2;
      logMesh.castShadow = true;
      const tuft = new THREE.Mesh(new THREE.DodecahedronGeometry(0.75, 0), this.sharedMats.foliage);
      tuft.position.x = 1.6;
      grp.add(logMesh, tuft);
    } else if (opts.kind === 'robot_part') {
      const barrel = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.48, 0.52),
        new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.4, metalness: 0.7 })
      );
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706 })
      );
      core.position.x = -0.45;
      grp.add(barrel, core);
    } else {
      const block = new THREE.Mesh(fractureGeometry(1.55, 1.1, 1.4), this.sharedMats.rubble);
      block.castShadow = true;
      grp.add(block);
    }

    const halfHeight = size ? size[1] * 0.5 : opts.kind === 'tree_log' ? 0.45 : opts.kind === 'robot_part' ? 0.35 : 0.55;
    const radius = size ? Math.hypot(size[0], size[2]) * 0.5 : opts.kind === 'tree_log' ? 1.85 : opts.kind === 'robot_part' ? 0.72 : 0.9;
    const gripY = opts.kind === 'tree_log' ? -0.32 : opts.kind === 'robot_part' ? -0.24 : -halfHeight;
    const gripHalfWidth = size ? Math.min(0.3, size[0] * 0.4) : 0.3;
    getUpAt(opts.pos, this._up);
    grp.position.copy(opts.pos);
    grp.quaternion.setFromUnitVectors(UP_Y, this._up);
    this.group.add(grp);

    const vel = opts.dir.clone().multiplyScalar(5).addScaledVector(this._up, 3.5);
    const prop: SharedPhysicsProp = {
      id,
      label: opts.label,
      kind: opts.kind,
      cityId: opts.cityId,
      mesh: grp,
      position: grp.position.clone(),
      velocity: vel,
      angVel: new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3),
      mass: opts.mass,
      hp: 45,
      maxHp: 45,
      damageState: 'intact',
      radius,
      halfHeight,
      carryContacts: [new THREE.Vector3(-gripHalfWidth, gripY, 0), new THREE.Vector3(gripHalfWidth, gripY, 0)],
      parentPropId: opts.fragment?.parentId,
      collisionHalfExtents: size ? new THREE.Vector3(...size).multiplyScalar(0.5) : undefined,
      surface: opts.fragment?.surface,
      isHeld: false,
      isShielded: false,
      wasThrown: false,
      asleep: false,
      colliderId: `col_prop_${id}`,
      appliedAttacks: new Set(),
    };
    this.sharedProps.push(prop);
    this.propRegionMap.set(prop.id, opts.regionId);
    this.updatePropCollider(prop);
    return prop;
  }

  public spawnFragment(opts: {
    parentId: string; label: string; visual: THREE.Group; position: THREE.Vector3; direction: THREE.Vector3;
    cityId: CityId; regionId: RegionId; mass: number; surface?: SurfaceType;
  }): SharedPhysicsProp {
    const bounds = new THREE.Box3().setFromObject(opts.visual, true).getSize(new THREE.Vector3());
    const size: [number, number, number] = [Math.max(0.08, bounds.x), Math.max(0.08, bounds.y), Math.max(0.08, bounds.z)];
    return this.spawnDynamicProp({
      label: opts.label, kind: 'debris', cityId: opts.cityId, regionId: opts.regionId, pos: opts.position, dir: opts.direction,
      mass: opts.mass, colorHex: 0x8e8982, fragment: { parentId: opts.parentId, visual: opts.visual, size, surface: opts.surface },
    });
  }

  public removePropById(id: string): void {
    const idx = this.sharedProps.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const [p] = this.sharedProps.splice(idx, 1);
    this.breakableProps.delete(id);
    this.collision.removeBoxById(p.colliderId);
    this.group.remove(p.mesh);
    if(p.worldSourceId) {
      this.detachedCleanup.get(id)?.();this.detachedCleanup.delete(id);
    } else disposeOwnedHierarchy(p.mesh,new Set(),new Set(Object.values(this.sharedMats)));
    this.propRegionMap.delete(id);
    this.ambientPropIds.delete(id);
  }

  public updatePropCollider(p: SharedPhysicsProp): void {
    if (p.isHeld || p.broken) {
      this.collision.removeBoxById(p.colliderId);
      return;
    }
    getUpAt(p.position, this._up);
    this._surfQuat.setFromUnitVectors(UP_Y, this._up);
    this.collision.updateOBB(
      CollisionWorld.makeOrientedBox({
        id: p.colliderId,
        center: p.position,
        quat: p.collisionHalfExtents ? p.mesh.quaternion : this._surfQuat,
        hx: p.collisionHalfExtents?.x ?? p.radius * 0.75,
        hy: p.halfHeight,
        hz: p.collisionHalfExtents?.z ?? p.radius * 0.75,
        surface: p.surface ?? (p.kind === 'tree_log' ? 'wood' : 'concrete'),
        isSolid: true,
        isClimbableRoof: p.kind === 'debris' || p.kind === 'crate',
        tag: p.kind === 'crate' || p.kind === 'fragile_cargo' ? 'crate' : 'debris',
        regionId: this.propRegionMap.get(p.id),
      })
    );
  }

  public applyPushToProp(colliderId: string, dir: THREE.Vector3, impulse: number): boolean {
    const p = this.sharedProps.find((x) => x.colliderId === colliderId);
    if (!p || p.isHeld || p.broken) return false;
    p.asleep = false;
    getUpAt(p.position, this._up);
    const accel = impulse / Math.max(0.5, p.mass);
    p.velocity.addScaledVector(dir, accel).addScaledVector(this._up, 1.5);
    return true;
  }

  public applyImpactDamage(ev: ImpactEvent, onlyColliderId?: string, newFragmentColliders?: Set<string>): number {
    const fitting = this.facadeFittings.contact(onlyColliderId, ev.pos);
    if (fitting) onlyColliderId = fitting.owner;
    if (onlyColliderId !== undefined && this.cityStructuresByCollider.has(onlyColliderId)) {
      if (ev.perforate) return this.pierceBuilding(this.cityStructuresByCollider.get(onlyColliderId)!,ev);
      return this.damageCityStructures(ev, this.collision.getBoxById(onlyColliderId) ?? null);
    }
    let brokenNow = 0;

    const nearby = onlyColliderId === undefined ? this.collision.queryNear(ev.pos.x, ev.pos.y, ev.pos.z, ev.radius) : [];
    const targetIds = onlyColliderId === undefined ? nearby.map(box => box.id) : [onlyColliderId];
    for (const colliderId of targetIds) {
      const item = this.items.get(colliderId.slice(4));
      if (!item || item.colliderId !== colliderId) continue;
      if (item.broken || !this.loadedRegions.has(item.regionId) || (item.cityStructureId && this.cutStructures.has(item.cityStructureId))) continue;
      if (!fitting && item.position.distanceToSquared(ev.pos) > (ev.radius + item.halfExtents.length()) ** 2) continue;
      if (item.appliedAttacks.has(ev.attackId)) continue;

      const local = ev.pos.clone().sub(item.position).applyQuaternion(item.baseQuat.clone().invert());
      const dist = fitting?.distance ?? Math.hypot(Math.max(0,Math.abs(local.x)-item.halfExtents.x), Math.max(0,Math.abs(local.y)-item.halfExtents.y), Math.max(0,Math.abs(local.z)-item.halfExtents.z));
      if (dist > ev.radius) continue;
      const effectiveForce = forceAtDistance(ev, dist);
      if (effectiveForce < item.resistance) continue;

      if (item.appliedAttacks.size >= 24) {
        const oldest = item.appliedAttacks.values().next().value;
        if (oldest !== undefined) item.appliedAttacks.delete(oldest);
      }
      item.appliedAttacks.add(ev.attackId);

      const dmg = (effectiveForce - item.resistance * 0.35) * 1.85;
      item.hp -= dmg;

      if (item.hp <= 0) {
        const half = item.halfExtents;
        const point = local.clamp(half.clone().negate(),half).applyQuaternion(item.baseQuat).add(item.position);
        const fragmentColliderId = this.breakItem(item, directionAt(ev,item.position), ev.source, ev.attackId, point, ev.speed);
        if (fragmentColliderId) newFragmentColliders?.add(fragmentColliderId);
        brokenNow++;
      } else if (item.kind === 'wall_module' || item.kind === 'support_column') {
        this.vfx.emitDustBurst(ev.pos, 6, 0xc9bfb2);
      }
    }

    for (const prop of this.breakableProps.values()) {
      if (onlyColliderId !== undefined && prop.colliderId !== onlyColliderId) continue;
      const box = this.collision.getBoxById(prop.colliderId);
      if (!box || prop.position.distanceToSquared(ev.pos) > (ev.radius + prop.radius + prop.halfHeight) ** 2) continue;
      const point = ev.pos.clone().sub(box.origin).applyQuaternion(box.invQuat);
      const distance = Math.hypot(
        Math.max(0, box.minX - point.x, point.x - box.maxX),
        Math.max(0, box.minY - point.y, point.y - box.maxY),
        Math.max(0, box.minZ - point.z, point.z - box.maxZ),
      );
      if (distance > ev.radius) continue;
      const force = forceAtDistance(ev, distance);
      if (this.damageProp(prop, force, ev.attackId, directionAt(ev,prop.position), ev.source)) brokenNow++;
    }

    if (onlyColliderId !== undefined) return brokenNow;
    return brokenNow + this.damageCityStructures(ev) + (this.onExternalImpact?.(ev) ?? 0);
  }

  private damageProp(prop: SharedPhysicsProp, force: number, attackId: string, direction: THREE.Vector3,
    source: ImpactEvent['source'] = 'prop'): boolean {
    const spec = prop.breakage;
    if (!spec || prop.broken || prop.isHeld || force < spec.resistance || prop.appliedAttacks.has(attackId)) return false;
    if (prop.appliedAttacks.size >= 32) {
      const oldest = prop.appliedAttacks.values().next().value;
      if (oldest !== undefined) prop.appliedAttacks.delete(oldest);
    }
    prop.appliedAttacks.add(attackId);
    prop.hp = Math.max(0, prop.hp - (force - spec.resistance * 0.4));
    if (spec.flammable && (force < 18 || (this.burstQueue?.length ?? 0) >= MAX_CHAIN)) {
      prop.hp = Math.max(1,prop.hp);
    }
    if (prop.hp > 0) {
      prop.damageState = 'damaged';
      this.vfx.emitDustBurst(prop.position, 3, spec.dustColor);
      return false;
    }

    this.hideBrokenProp(prop);
    if (spec.flammable) this.detonate(prop,source);
    this.vfx.emitDustBurst(prop.position, 8, spec.dustColor);
    const regionId = this.propRegionMap.get(prop.id)!;
    const up = getUpAt(prop.position);
    const along = direction.clone().addScaledVector(up, -direction.dot(up));
    if (along.lengthSq() < 1e-5) along.set(0, 0, 1).applyQuaternion(prop.mesh.quaternion);
    along.normalize();
    const side = new THREE.Vector3().crossVectors(up, along).normalize();
    const size = prop.collisionHalfExtents ?? new THREE.Vector3(prop.radius, prop.halfHeight, prop.radius);
    const variation = prop.id.charCodeAt(prop.id.length - 1) % 3;
    for (const sign of [-1, 1]) {
      const limit: [number, number, number] = [
        THREE.MathUtils.clamp(size.x * (sign < 0 ? 1.25 : 0.8), 0.12, 0.9),
        THREE.MathUtils.clamp(size.y * 0.75, 0.08, 0.36),
        THREE.MathUtils.clamp(size.z, 0.1, 0.55),
      ];
      const visual = spec.makeFragment((variation + (sign < 0 ? 0 : 1)) % 3, limit);
      const pos = prop.position.clone().addScaledVector(side, sign * (prop.radius * 0.38 + 0.13)).addScaledVector(up, 0.12);
      const dir = along.clone().multiplyScalar(0.72).addScaledVector(side, sign * 0.65).normalize();
      this.spawnFragment({
        parentId: prop.id, label: spec.fragmentLabel, cityId: prop.cityId, regionId, position: pos, direction: dir,
        mass: Math.max(0.001, prop.mass * (sign < 0 ? 0.35 : 0.2)),
        visual, surface: prop.surface,
      });
    }
    return true;
  }

  public getExplosionState() {
    return { total:this.burstCount, maxChain:MAX_CHAIN, recent:this.recentBursts.map(b=>({...b})) };
  }

  private detonate(prop: SharedPhysicsProp, source: ImpactEvent['source']): void {
    if (this.burstQueue) {
      this.burstQueue.push({prop,source});
      return;
    }
    // Resolve a bounded wave in the same simulation step. Saves see the final broken set.
    const queue = [{prop,source}];
    this.burstQueue = queue;
    try {
      for (const burst of queue) {
        const center = burst.prop.position, up = getUpAt(center);
        const attackId = 'drum_burst_' + (++this.burstCount);
        this.vfx.emitExplosion(center);
        const broken = this.applyImpactDamage({source:burst.source, pos:center, dir:up,
          radius:BURST_RADIUS, force:96, speed:45, attackId, radial:true});
        let pushed = 0;
        const delta = new THREE.Vector3(), spin = new THREE.Vector3();
        for (const body of this.sharedProps) {
          if (body.broken || body.isHeld) continue;
          const distance = body.position.distanceTo(center);
          if (distance >= BURST_RADIUS || !this.collision.getBoxById(body.colliderId)) continue;
          const strength = 1 - THREE.MathUtils.smoothstep(distance,0,BURST_RADIUS);
          const speed = THREE.MathUtils.clamp(8 / Math.sqrt(Math.max(.005,body.mass)/.04),2,15);
          delta.subVectors(body.position,center).normalize().addScaledVector(up,.32).normalize();
          body.velocity.addScaledVector(delta,strength*speed).clampLength(0,36);
          body.angVel.addScaledVector(spin.crossVectors(up,delta),strength*4);
          body.asleep=false;
          pushed++;
        }
        if (this.recentBursts.length >= 8) this.recentBursts.shift();
        this.recentBursts.push({propId:burst.prop.id,radius:BURST_RADIUS,pushed,broken});
        this.callbacks.onExplosion?.(center,BURST_RADIUS,attackId);
      }
    } finally { this.burstQueue = null; }
  }

  private hideBrokenProp(prop: SharedPhysicsProp): void {
    prop.broken = true;
    prop.hp = 0;
    prop.damageState = 'disabled';
    prop.asleep = true;
    prop.wasThrown = false;
    prop.throwAttackId = undefined;
    prop.velocity.set(0, 0, 0);
    prop.angVel.set(0, 0, 0);
    prop.mesh.visible = false;
    this.collision.removeBoxById(prop.colliderId);
  }

  private damageCityStructures(ev: ImpactEvent, target?: OBBCollider | null): number {
    const resistance = 18;
    if (ev.force < resistance || target === null) return 0;
    const { x, y, z } = ev.pos;
    const boxes = target ? [target] : this.collision.queryNear(x, y, z, ev.radius);
    const nearest = new Map<CityStructure, number>();
    const local = new THREE.Vector3();
    for (const box of boxes) {
      const structure = this.cityStructuresByCollider.get(box.id);
      if (!structure || structure.collapsed || structure.appliedAttacks.has(ev.attackId)) continue;
      local.copy(ev.pos).sub(box.origin).applyQuaternion(box.invQuat);
      const distance = Math.hypot(
        Math.max(0, box.minX - local.x, local.x - box.maxX),
        Math.max(0, box.minY - local.y, local.y - box.maxY),
        Math.max(0, box.minZ - local.z, local.z - box.maxZ),
      );
      // Adjacent tiers and overlapping collider strips belong to a single structure.
      if (distance <= ev.radius && distance < (nearest.get(structure) ?? Infinity)) nearest.set(structure, distance);
    }

    let collapsed = 0;
    for (const [structure, distance] of nearest) {
      const force = forceAtDistance(ev,distance);
      if (force < resistance) continue;
      if (structure.appliedAttacks.size >= 24) {
        const oldest = structure.appliedAttacks.values().next().value;
        if (oldest !== undefined) structure.appliedAttacks.delete(oldest);
      }
      structure.appliedAttacks.add(ev.attackId);
      structure.health = Math.max(0, structure.health - (force - resistance * .35) * 1.65);
      if (structure.health > 0) {
        this.vfx.emitDustBurst(ev.pos, 6, 0xc9bfb2);
      } else {
        this.collapseCityStructure(structure, directionAt(ev,structure.base));
        if (ev.source === 'player') this.callbacks.onPlayerCollateral?.(structure.cityId, ev.attackId, 3);
        collapsed++;
      }
    }
    return collapsed;
  }

  private clearBreach(structure: CityStructure) {
    const breach = structure.breach;
    if (!breach) return;
    for (const id of breach.boxes.keys()) {
      this.collision.removeBoxById(id);
      if (id.includes('~')) this.cityStructuresByCollider.delete(id);
    }
    breach.dispose();
    structure.breach = undefined;
  }

  private addBreach(structure: CityStructure, hole: THREE.Box3) {
    if (!structure.breach) {
      structure.syncBatch?.('falling');
      structure.breach = new BuildingBreach(structure.group,structure.structuralColliders,this.sharedMats.breachFace);
    }
    const breach = structure.breach;
    for (const id of breach.boxes.keys()) {
      this.collision.removeBoxById(id);
      if (id.includes('~')) this.cityStructuresByCollider.delete(id);
    }
    breach.add(hole);
    for (const id of breach.boxes.keys()) this.cityStructuresByCollider.set(id,structure);
    this.syncCityStructure(structure);
  }

  private pierceBuilding(structure: CityStructure, ev: ImpactEvent) {
    if (structure.collapsed || this.cutStructures.has(structure.id) || ev.speed <= 42) return 0;
    if ((structure.breach?.holes.length ?? 0) >= 24) return 0;
    const inverse = structure.quaternion.clone().invert();
    const start = ev.pos.clone().sub(structure.base).applyQuaternion(inverse);
    const direction = ev.dir.clone().applyQuaternion(inverse).normalize();
    const axes = (['x','y','z'] as const).slice().sort((a,b) => Math.abs(direction[b])-Math.abs(direction[a]));
    const axis = axes[0];
    const size = {x:structure.width,y:structure.height,z:structure.depth};
    const far = axis === 'y' ? (direction.y > 0 ? structure.height + 2 : -2) : Math.sign(direction[axis]) * (size[axis]/2 + 2);
    // A straight pass clears both facades. Oblique trajectories carve short connected sections.
    const length = Math.min(Math.max(2,(far-start[axis])/direction[axis]), 2.4 / Math.max(.012,Math.abs(direction[axes[1]])));
    const end = start.clone().addScaledVector(direction,length);
    start.addScaledVector(direction,-1.3);
    const radius = THREE.MathUtils.clamp(1.3 + ev.speed*.004,1.5,2.25);
    const hole = new THREE.Box3().setFromPoints([start,end]).expandByVector(new THREE.Vector3(radius,radius+.55,radius));
    this.addBreach(structure,hole);
    this.spawnMinorChips(structure.cityId,ev.pos,ev.dir,22,false,ev.speed);
    this.vfx.emitDustBurst(ev.pos,22,0xb6a792);
    this.callbacks.onPlayerCollateral?.(structure.cityId,ev.attackId,1);
    return 1;
  }

  public captureBreaches(): BreachRecord[] {
    const records: BreachRecord[] = [];
    for (const structure of this.cityStructures.values()) for (const hole of structure.breach?.holes ?? []) {
      records.push({id:structure.id,min:hole.min.toArray(),max:hole.max.toArray()});
    }
    return records;
  }

  public getBreachShape(id:string) {
    const breach = this.cityStructures.get(id)?.breach;
    return breach?.holes.map(b => ({min:b.min.toArray(),max:b.max.toArray()}));
  }

  public get breachMaterial() { return this.sharedMats.breachFace; }

  public restoreBreaches(records?: BreachRecord[]) {
    if (!Array.isArray(records)) return;
    for (const record of records) {
      const structure = this.cityStructures.get(record?.id);
      if (!structure || structure.collapsed || this.cutStructures.has(structure.id) || (structure.breach?.holes.length ?? 0) >= 24) continue;
      const hole = readBreachBounds(record);
      if (hole) this.addBreach(structure,hole);
    }
  }

  public breakItem(
    item: DestructibleItem,
    hitDir: THREE.Vector3,
    source: 'player' | 'enemy' | 'prop' = 'player',
    attackId = 'manual',
    point = item.position,
    speed = 32
  ): string | null {
    if (item.broken) return null;
    item.broken = true;
    this.collision.removeBoxById(item.colliderId);
    let fragmentColliderId: string | null = null;

    getUpAt(item.position, this._up);
    const dir = hitDir.lengthSq() > 0.01 ? hitDir.clone().normalize() : new THREE.Vector3(0, 0, -1).applyQuaternion(item.baseQuat);

    if (item.kind === 'tree') {
      item.fallRotAxis.crossVectors(this._up, dir);
      if (item.fallRotAxis.lengthSq() < 0.01) item.fallRotAxis.set(1, 0, 0).applyQuaternion(item.baseQuat);
      item.fallRotAxis.normalize();
      item.settling = true;
      this.settlingItems.add(item);
      item.fallTargetAngle = Math.PI * 0.47;
      this.vfx.emitDustBurst(item.position.clone().addScaledVector(this._up, 3.2), 14, 0x5c7c48);
    } else if (item.kind === 'prop') {
      item.settling = true;
      this.settlingItems.add(item);
      item.fallVel.copy(dir).multiplyScalar(10).addScaledVector(this._up, 5.5);
      item.fallRotAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      item.fallTargetAngle = Math.PI * 1.2;
      this.vfx.emitDustBurst(item.position, 8, 0xb8b2a8);
    } else if (item.kind === 'wall_module') {
      item.mesh.visible = false;
      this.updateShellPanel(item);
      this.openFracture(item);
      const glass = item.mesh.userData.glassCladding === true;
      const wood = item.materialKey === 'light_wood';
      this.vfx.emitDustBurst(point, glass ? 6 : 14, glass ? 0xc3d7da : 0xb9af9b);
      this.spawnMinorChips(item.cityId, point, dir, glass ? GLASS_FRAGMENTS_PER_BREACH : 15, glass, speed, item.materialKey);
      if (!glass) {
        const rockColor: number | undefined = item.mesh.userData.rockColor;
        const size: [number,number,number] = wood ? [1.20,.16,.42] : [1.28,.74,1.05];
        const piece = wood || rockColor !== undefined ? new THREE.Group() : undefined;
        if (piece) {
          const material = wood ? this.sharedMats.wood : new THREE.MeshStandardMaterial({ color:rockColor, roughness:.95 });
          piece.add(new THREE.Mesh(fractureGeometry(...size),material));
        }
        const fragment = this.spawnDynamicProp({
          label: wood ? 'Tablón astillado' : rockColor !== undefined ? 'Fragmento de roca' : 'Bloque de escombro',
          kind: 'debris',
          cityId: item.cityId,
          regionId: item.regionId,
          pos: point.clone().addScaledVector(dir, 1.2).addScaledVector(this._up, 0.5),
          dir,
          mass: wood ? .28 : 1.2,
          colorHex: rockColor ?? 0x8e8982,
          fragment: piece ? { parentId:item.id, visual:piece, size, surface:wood?'wood':'concrete' } : undefined,
        });
        fragmentColliderId = fragment.colliderId;
      }
      const carriedPieces: string[] | undefined = item.mesh.userData.carriedPieces;
      if (carriedPieces) {
        const down = getUpAt(item.position).negate();
        for (const id of carriedPieces) {
          const supported = this.items.get(id);
          if (supported && !supported.broken) this.breakItem(supported,down,source,attackId);
        }
      }
    } else if (item.kind === 'support_column') {
      item.mesh.visible = false;
      this.vfx.emitDustBurst(item.position, 16, 0xb8aea1);
      this.spawnMinorChips(item.cityId, point, dir, 5, false, speed, item.materialKey);
      if (item.buildingId) {
        const b = this.buildings.get(item.buildingId);
        if (b && !b.collapsed) {
          const brokenCols = b.columnIds.filter((cid) => this.items.get(cid)?.broken).length;
          if (brokenCols >= 2) {
            this.collapseBuilding(b);
          }
        }
      }
      const structure = item.cityStructureId ? this.cityStructures.get(item.cityStructureId) : undefined;
      if (structure && structure.supportIds.filter(id => this.items.get(id)?.broken).length >= (structure.failedSupports ?? 2)) {
        this.collapseCityStructure(structure, dir);
      }
    }

    if (source === 'player' && item.mesh.userData.rockColor === undefined) {
      this.callbacks.onPlayerCollateral?.(item.cityId, attackId, item.kind === 'wall_module' ? 3 : 1);
    }
    this.callbacks.onBreak?.(item, point);
    return fragmentColliderId;
  }

  public collapseBuilding(b: CollapsibleBuilding): void {
    if (b.collapsed) return;
    b.collapsed = true;
    b.collapseProgress = 0.01;
    this.collision.removeBoxById(b.upperColliderId);

    for (const cid of b.columnIds) {
      const col = this.items.get(cid);
      if (col && !col.broken) {
        col.broken = true;
        col.mesh.visible = false;
        this.collision.removeBoxById(col.colliderId);
      }
    }

    if (this.loadedRegions.has(b.regionId)) {
      b.rubbleMesh.visible = true;
      this.registerBuildingRubbleCollider(b);
    }

    this.vfx.emitDustBurst(b.center.clone().addScaledVector(b.baseUp, 3.5), 30, 0xc5bbb0);
    this.spawnDynamicProp({
      label: 'Bloque de escombro',
      kind: 'debris',
      cityId: b.cityId,
      regionId: b.regionId,
      pos: b.center.clone().addScaledVector(b.baseUp, 2.5),
      dir: new THREE.Vector3(1, 0, 1).applyQuaternion(b.baseQuat),
      mass: 1.4,
      colorHex: 0x8e8982,
    });
    this.callbacks.onBuildingCollapse?.(b);
  }

  private spawnMinorChips(cityId: CityId, pos: THREE.Vector3, dir: THREE.Vector3, count: number, glass = false, speed = 32,
    material: WallMaterialKey = 'reinforced_concrete'): void {
    getUpAt(pos, this._up);
    const wood = material === 'light_wood';
    const metal = material === 'heavy_steel';
    this.chipBatch.visible = true;
    for (let i = 0; i < count; i++) {
      const chip = this.minorFragments[this.nextChip];
      chip.cityId = cityId;
      this.nextChip = (this.nextChip + 1) % this.maxMinorFragments;
      this._tan.set(Math.random() - .5, Math.random() - .5, Math.random() - .5);
      chip.transform.position.copy(pos).addScaledVector(this._tan, 1.5);
      chip.transform.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      const length = .18 + Math.random() * .54;
      chip.size.set(length, length * (glass ? .07 : metal ? .16 : wood ? .24 : .63), length * (wood ? .23 : .76));
      chip.clearance = chip.size.y * .5;
      chip.color.setHex(glass ? (i % 3 ? 0x7da9b6 : 0xd6eef2) : wood ? 0x997445 :
        metal ? 0x747e86 : (i % 3 ? 0x8b8278 : 0xbeb5a8));
      chip.vel.copy(dir).multiplyScalar(THREE.MathUtils.clamp(speed * .19, 5, 22) * (.7 + Math.random() * .5))
        .addScaledVector(this._tan, 11).addScaledVector(this._up, 2 + Math.random() * 5);
      chip.angVel.set(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4);
      chip.age = 0;
      chip.physicsDebt = (i%2)/60;
      chip.life = glass ? 5 + Math.random() * 3 : 14 + Math.random() * 8;
      chip.resting = false;
      chip.supportId = undefined;
    }
  }

  public getBrokenIds(): string[] {
    const out: string[] = [];
    for (const it of this.items.values()) {
      if (it.broken) out.push(it.id);
    }
    for (const prop of this.breakableProps.values()) {
      if (prop.broken) out.push(prop.id);
    }
    return out;
  }

  public getCollapsedBuildingIds(): string[] {
    const out: string[] = [];
    for (const b of this.buildings.values()) {
      if (b.collapsed) out.push(b.id);
    }
    for (const structure of this.cityStructures.values()) {
      if (structure.collapsed) out.push(structure.id);
    }
    return out;
  }

  public getPropCount(): number {
    return this.sharedProps.length;
  }

  public restoreHomeProp(p: SharedPhysicsProp): boolean {
    const home = this.homeProps.get(p.id);
    if (!home || p.isHeld) return false;
    p.position.copy(home.pos);
    p.velocity.set(0, 0, 0);
    p.angVel.set(0, 0, 0);
    p.asleep = true;
    p.wasThrown = false;
    p.throwAttackId = undefined;
    p.hp = p.maxHp;
    p.damageState = 'intact';
    p.broken = false;
    p.appliedAttacks.clear();
    p.mesh.visible = this.loadedRegions.has(home.regionId);
    if (p.fragileIntegrity !== undefined) p.fragileIntegrity = 100;
    p.mesh.position.copy(home.pos);
    p.mesh.quaternion.copy(home.quat);
    if (this.loadedRegions.has(home.regionId)) this.updatePropCollider(p);
    return true;
  }

  public restoreZone(cityId: CityId): void {
    this.clearMinorChips(cityId);
    for (const it of this.items.values()) {
      if (it.cityId === cityId && (it.broken || it.hp < it.maxHp)) {
        this.restoreSingleItem(it);
      }
    }
    for (const b of this.buildings.values()) {
      if (b.cityId === cityId && b.collapsed) {
        this.restoreBuilding(b);
      }
    }
    for (const structure of this.cityStructures.values()) {
      if (structure.cityId === cityId) this.restoreCityStructure(structure);
    }
    for (let i = this.sharedProps.length - 1; i >= 0; i--) {
      const p = this.sharedProps[i];
      if (p.cityId !== cityId || p.isHeld || p.worldSourceId) continue;
      if (!this.restoreHomeProp(p)) this.removePropById(p.id);
    }
  }

  public restoreAll(): void {
    this.clearMinorChips();
    for (const it of this.items.values()) {
      if (it.broken || it.hp < it.maxHp) this.restoreSingleItem(it);
    }
    for (const b of this.buildings.values()) {
      if (b.collapsed) this.restoreBuilding(b);
    }
    for (const structure of this.cityStructures.values()) {
      this.restoreCityStructure(structure);
    }
    for (let i = this.sharedProps.length - 1; i >= 0; i--) {
      const p = this.sharedProps[i];
      if (p.isHeld) continue;
      if (!this.restoreHomeProp(p)) this.removePropById(p.id);
    }
  }

  public applySavedState(brokenIds: string[], collapsedIds: string[]): void {
    this.restoreAll();
    const brokenSet = new Set(brokenIds);
    for (const id of brokenSet) {
      const prop = this.breakableProps.get(id);
      if (prop) this.hideBrokenProp(prop);
      const it = this.items.get(id);
      if (it && !it.broken) {
        it.broken = true;
        if (it.cityStructureId) it.hp = 0;
        this.collision.removeBoxById(it.colliderId);
        if (it.kind === 'tree') {
          it.fallAngle = it.fallTargetAngle;
          this._fallQuat.setFromAxisAngle(it.fallRotAxis, it.fallAngle);
          it.mesh.quaternion.copy(this._fallQuat).multiply(it.baseQuat);
        } else {
          it.mesh.visible = false;
          this.updateShellPanel(it);
          this.openFracture(it);
        }
      }
    }
    for (const bid of collapsedIds) {
      const structure = this.cityStructures.get(bid);
      if (structure) this.collapseCityStructure(structure, null);
      const b = this.buildings.get(bid);
      if (b && !b.collapsed) {
        this.collapseBuilding(b);
        b.collapseProgress = 1;
        b.upperMesh.visible = false;
      }
    }
  }

  private restoreSingleItem(it: DestructibleItem): void {
    this.fractureEdges.close(it.id);
    it.broken = false;
    it.hp = it.maxHp;
    it.appliedAttacks.clear();
    it.settling = false;
    this.settlingItems.delete(it);
    it.fallAngle = 0;
    it.mesh.position.copy(it.basePos);
    it.mesh.quaternion.copy(it.baseQuat);
    const loaded = this.loadedRegions.has(it.regionId);
    it.mesh.visible = loaded;
    this.updateShellPanel(it);
    if (loaded) this.registerItemCollider(it);
  }

  private restoreBuilding(b: CollapsibleBuilding): void {
    b.collapsed = false;
    b.collapseProgress = 0;
    const loaded = this.loadedRegions.has(b.regionId);
    b.upperMesh.visible = loaded;
    b.upperMesh.position.copy(b.center).addScaledVector(b.baseUp, b.columnHeight);
    b.upperMesh.quaternion.copy(b.baseQuat);
    b.rubbleMesh.visible = false;
    this.collision.removeBoxById(b.rubbleColliderId);
    if (loaded) this.registerBuildingUpperCollider(b);
  }

  public update(
    dt: number,
    onPropImpact?: (pos: THREE.Vector3, dir: THREE.Vector3, speed: number, p: SharedPhysicsProp) => void
  ): void {
    for (const it of this.settlingItems) {
      if (it.kind === 'tree') {
        it.fallAngle = Math.min(it.fallTargetAngle, it.fallAngle + dt * 2.4);
        this._fallQuat.setFromAxisAngle(it.fallRotAxis, it.fallAngle);
        it.mesh.quaternion.copy(this._fallQuat).multiply(it.baseQuat);
        if (it.fallAngle >= it.fallTargetAngle) it.settling = false;
      } else if (it.kind === 'prop') {
        getUpAt(it.mesh.position, this._up);
        it.fallVel.addScaledVector(this._up, -24 * dt);
        it.mesh.position.addScaledVector(it.fallVel, dt);
        it.mesh.rotateOnAxis(it.fallRotAxis, dt * 6);
        const floorR = PLANET_RADIUS + Math.max(SEA_LEVEL, getPlanetElevation(this._up)) + 0.2;
        if (it.mesh.position.length() <= floorR) {
          it.mesh.position.copy(this._up).multiplyScalar(floorR);
          it.settling = false;
        }
      }
      if (!it.settling) this.settlingItems.delete(it);
    }

    for (const b of this.buildings.values()) {
      if (b.collapsed && b.collapseProgress < 1) {
        b.collapseProgress = Math.min(1, b.collapseProgress + dt * 1.8);
        const p = b.collapseProgress;
        const dropH = THREE.MathUtils.lerp(b.columnHeight, b.canopy ? 0.05 : -3.5, p * p);
        b.upperMesh.position.copy(b.center).addScaledVector(b.baseUp, dropH);
        this._fallQuat.setFromAxisAngle(b.baseUp, p * 0.14);
        b.upperMesh.quaternion.copy(this._fallQuat).multiply(b.baseQuat);
        if (p >= 1) b.upperMesh.visible = false;
      }
    }

    for (const structure of this.fallingStructures) {
      const duration = Math.min(2.1, 1.08 + structure.height * 0.008);
      const previous = structure.progress;
      structure.progress = Math.min(1, structure.progress + dt / duration);
      const fall = structure.progress ** 2;
      structure.group.position.copy(structure.base).addScaledVector(structure.up, -(structure.height + 4) * fall);
      this._fallQuat.setFromAxisAngle(structure.tilt, 0.12 * fall);
      structure.group.quaternion.copy(this._fallQuat).multiply(structure.quaternion);
      if (structure.progress === 1) {
        this.fallingStructures.delete(structure);
        this.syncCityStructure(structure);
        if (structure.rubble.visible) {
          this.releaseMasonry(structure);
          this.vfx.emitDustBurst(structure.base.clone().addScaledVector(structure.up, 1.4), 22, 0xbab0a1);
        }
      } else if (this.loadedRegions.has(structure.regionId)) {
        this.syncCityPieces(structure);
        const stage = Math.floor(structure.progress * 3);
        if (stage > Math.floor(previous * 3)) {
          const outward = new THREE.Vector3(stage === 1 ? 1 : -1, 0, stage === 1 ? -.55 : .75)
            .applyQuaternion(structure.quaternion).normalize();
          const edge = structure.base.clone().addScaledVector(outward, Math.min(structure.width, structure.depth) * .48)
            .addScaledVector(structure.up, 1.8);
          this.vfx.emitDustBurst(edge, 14, 0xb8b1a7);
          this.spawnMinorChips(structure.cityId, edge, outward, 7);
        }
      }
    }

    const maxSpd = GAMEPLAY_CONFIG.physics.maxPropSpeed;
    for (const p of [...this.sharedProps]) {
      if (p.isHeld || p.asleep || p.broken) continue;
      const pr = this.propRegionMap.get(p.id) ?? (p.cityId as RegionId);
      if (!this.loadedRegions.has(pr) && !this.ambientPropIds.has(p.id)) continue;

      getUpAt(p.position, this._up);
      p.velocity.addScaledVector(this._up, -GAMEPLAY_CONFIG.physics.gravity * dt);
      if (p.velocity.lengthSq() > maxSpd * maxSpd) p.velocity.setLength(maxSpd);

      const projectileFrom = p.position.clone(), incomingVelocity = p.velocity.clone();
      this._propDelta.copy(p.velocity).multiplyScalar(dt);
      this._propFeet.copy(p.position).addScaledVector(this._up, -p.halfHeight);
      this._propIgnore.clear();
      this._propIgnore.add(p.colliderId);
      const worldBody=p.worldSourceId && p.collisionHalfExtents;
      let hit;
      if(worldBody) {
        const turn=this.pickupRotation.setFromEuler(this.pickupEuler.set(p.angVel.x*dt,p.angVel.y*dt,p.angVel.z*dt))
          .premultiply(p.mesh.quaternion);
        const bodyHit=this.collision.sweepOrientedBody(p.position,this._propDelta,worldBody,
          p.mesh.quaternion,turn,this._propIgnore);
        if(bodyHit.rotated)p.mesh.quaternion.copy(turn);
        p.position.copy(bodyHit.position);
        hit=bodyHit;
      } else {
        hit=this.collision.sweepMove(this._propFeet,this._propDelta,p.radius*.65,p.halfHeight*2,this._propIgnore);
        p.position.copy(hit.position).addScaledVector(getUpAt(hit.position,this._upAfter),p.halfHeight);
      }
      getUpAt(p.position,this._upAfter);

      if (p.wasThrown && p.throwAttackId) this.onProjectileSweep?.(projectileFrom, p.position, incomingVelocity, p.radius * 0.65, p.throwAttackId, p.mass, p.colliderId);
      if (hit.hitGround || hit.hitSolid) {
        const spd = incomingVelocity.length();
        if (hit.hitSolid && p.wasThrown && p.throwAttackId && spd > 9.5) {
          const dir = incomingVelocity.clone().normalize();
          this.applyImpactDamage({source:'player', pos:p.position.clone().addScaledVector(dir,p.radius*0.7), dir,
            radius:p.radius+1.2, force:spd*(0.85+p.mass*0.45), speed:spd, attackId:p.throwAttackId});
        }
        if (p.breakage && !p.broken) {
          const normalSpeed = Math.abs(incomingVelocity.dot(hit.normal));
          if (normalSpeed > 8 && this.damageProp(p, normalSpeed * 1.3, p.throwAttackId ?? `impact_${++this.dynamicCounter}`,
            incomingVelocity.clone().normalize())) continue;
        }
        if (p.broken) continue;
        if (spd > 8) {
          if (p.fragileIntegrity !== undefined && spd > 12) {
            p.fragileIntegrity = Math.max(0, p.fragileIntegrity - Math.round((spd - 10) * 1.6));
          }
          onPropImpact?.(p.position, p.velocity, spd, p);
        }
        if (hit.hitGround) {
          const vRad = p.velocity.dot(this._upAfter);
          this._tan.copy(p.velocity).addScaledVector(this._upAfter, -vRad);
          this._tan.multiplyScalar(Math.exp(-5.8 * dt));
          const bounceRad = Math.abs(vRad) > 3 ? -vRad * 0.22 : 0;
          p.velocity.copy(this._tan).addScaledVector(this._upAfter, bounceRad);
          p.angVel.multiplyScalar(Math.exp(-6.8 * dt));
          if(worldBody) {
            const bodyUp=this._up.set(0,1,0).applyQuaternion(p.mesh.quaternion);
            this._surfQuat.setFromUnitVectors(bodyUp,this._upAfter).multiply(p.mesh.quaternion);
          } else this._surfQuat.setFromUnitVectors(UP_Y,this._upAfter);
          p.mesh.quaternion.slerp(this._surfQuat, 1 - Math.exp(-6 * dt));
        }
        if (hit.hitSolid) {
          if (hit.hitTag === 'npc' && hit.hitColliderId) this.onNpcHit?.(hit.hitColliderId,p.velocity);
          if(worldBody){
            // Slide down walls under gravity and let angular motion decay with contact.
            const inward=p.velocity.dot(hit.normal);
            if(inward<0)p.velocity.addScaledVector(hit.normal,-1.22*inward);
            p.angVel.multiplyScalar(Math.exp(-4*dt));
            const remaining=this._propDelta.copy(p.velocity).multiplyScalar(dt);
            if(remaining.lengthSq()>1e-7 && projectileFrom.distanceToSquared(p.position)<.003**2){
              const slide=this.collision.sweepOrientedBody(p.position,remaining,worldBody,p.mesh.quaternion,p.mesh.quaternion,this._propIgnore);
              p.position.copy(slide.position);
              if(slide.hitGround){
                const down=p.velocity.dot(this._upAfter);
                if(down<0)p.velocity.addScaledVector(this._upAfter,-down);
                hit.hitGround=true;
              }
            }
          } else p.velocity.reflect(hit.normal).multiplyScalar(0.32);
        }
      }

      if (!this.propRegionMap.has(p.id)) continue;
      p.mesh.position.copy(p.position);
      if(!worldBody) {
        p.mesh.rotateX(p.angVel.x * dt);
        p.mesh.rotateY(p.angVel.y * dt);
        p.mesh.rotateZ(p.angVel.z * dt);
      }
      this.updatePropCollider(p);

      if (hit.hitGround && p.velocity.lengthSq() < 0.08 && p.angVel.lengthSq() < 0.05) {
        p.velocity.set(0, 0, 0);
        p.angVel.set(0, 0, 0);
        p.wasThrown = false;
        p.throwAttackId = undefined;
        p.asleep = true;
      }
    }

    this.updateMinorChips(dt);
  }

  private clearMinorChips(cityId?: CityId): void {
    if (!this.chipBatch.visible) return;
    for (const chip of this.minorFragments) {
      if (!cityId || chip.cityId === cityId) chip.life = 0;
    }
    this.updateMinorChips(0);
  }

  private updateMinorChips(dt: number): void {
    if (!this.chipBatch.visible) return;
    let visibleChips = 0;
    for (const mf of this.minorFragments) {
      if (mf.age >= mf.life) continue;
      mf.age += dt;
      if (mf.age >= mf.life) continue;
      const transform = mf.transform;
      if (mf.resting && mf.supportId && !this.collision.getBoxById(mf.supportId)) mf.resting = false;
      mf.physicsDebt += dt;
      if (mf.physicsDebt >= 1/30 && !mf.resting) {
        const step = Math.min(mf.physicsDebt, .065);
        mf.physicsDebt = 0;
        getUpAt(transform.position, this._up);
        mf.vel.addScaledVector(this._up, -GAMEPLAY_CONFIG.physics.gravity * step);
        this._propFeet.copy(transform.position).addScaledVector(this._up,-mf.clearance);
        this._propDelta.copy(mf.vel).multiplyScalar(step);
        const hit = this.collision.sweepMove(this._propFeet,this._propDelta,Math.max(.035,mf.clearance),mf.clearance*2,undefined,false);
        getUpAt(hit.position,this._up);
        transform.position.copy(hit.position).addScaledVector(this._up,mf.clearance);
        const incoming = mf.vel.dot(hit.normal);
        if (hit.hit && incoming < 0) {
          this._tan.copy(mf.vel).addScaledVector(hit.normal,-incoming).multiplyScalar(.58);
          mf.vel.copy(this._tan).addScaledVector(hit.normal,-incoming*.23);
          mf.angVel.multiplyScalar(.48);
          mf.resting = hit.normal.dot(this._up) > .7 && mf.vel.lengthSq() < .35;
          if (mf.resting) {
            mf.supportId = hit.hitColliderId;
            transform.quaternion.setFromUnitVectors(UP_Y,hit.normal);
          }
        }
        transform.rotation.x += mf.angVel.x * step;
        transform.rotation.z += mf.angVel.z * step;
      }
      transform.scale.copy(mf.size).multiplyScalar(Math.min(1, (mf.life - mf.age) * 2));
      transform.updateMatrix();
      this.chipBatch.setMatrixAt(visibleChips, transform.matrix);
      this.chipBatch.setColorAt(visibleChips++, mf.color);
    }
    this.chipBatch.count = visibleChips;
    this.chipBatch.visible = visibleChips > 0;
    this.chipBatch.instanceMatrix.needsUpdate = true;
    if (this.chipBatch.instanceColor) this.chipBatch.instanceColor.needsUpdate = true;
  }

  public fractureState(id: string) {
    const panel = this.items.get(id);
    if (!panel) return null;
    return { broken: panel.broken, position: panel.position.toArray(), solid: Boolean(this.collision.getBoxById(panel.colliderId)),
      visibleInRockBatch:panel.batchedStone?.isVisible(),
      borders: this.fractureEdges.visibleBorders(id), fragments: this.minorFragments.filter(chip => chip.age < chip.life).length };
  }
}
