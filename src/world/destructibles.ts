import * as THREE from 'three';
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

export interface ImpactEvent {
  source: 'player' | 'enemy' | 'prop';
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  radius: number;
  force: number;
  speed: number;
  attackId: string;
}

export interface DestructibleItem {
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
}

interface CityStructure extends CityStructureSpec {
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
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  life: number;
}

export class DestructibleSystem {
  private readonly shellBatches = new Map<RegionId, THREE.InstancedMesh[]>();
  private readonly shellPanels = new Map<string, { batch: THREE.InstancedMesh; slot: number; matrix: THREE.Matrix4 }>();
  private readonly hiddenPanel = new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6);
  public onProjectileSweep?: (from: THREE.Vector3, to: THREE.Vector3, velocity: THREE.Vector3, radius: number, attackId: string, mass: number, colliderId: string) => boolean;
  public onExternalImpact?: (event:ImpactEvent)=>number;
  public onNpcHit?: (id:string,velocity:THREE.Vector3)=>void;
  public readonly items = new Map<string, DestructibleItem>();
  public readonly buildings = new Map<string, CollapsibleBuilding>();
  private readonly cityStructures = new Map<string, CityStructure>();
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
  private readonly maxMinorFragments = 24;
  private readonly breakableProps = new Map<string, SharedPhysicsProp>();
  private readonly maxDynamicProps = 18;
  private dynamicCounter = 0;

  private readonly collision: CollisionWorld;
  private readonly vfx: VfxManager;
  private callbacks: {
    onBreak?: (item: DestructibleItem, pos: THREE.Vector3) => void;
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
      onBuildingCollapse?: (b: CollapsibleBuilding) => void;
      onCityStructureCollapse?: (structure: CityStructureSpec) => void;
      onPlayerCollateral?: (cityId: CityId, attackId: string, amount: number) => void;
    } = {}
  ) {
    this.collision = collision;
    this.vfx = vfx;
    this.callbacks = callbacks;
    const tex = getProceduralTextures();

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
        map: tex.concreteDark,
        color: 0x8e8982,
        roughness: 0.9,
      }),
      column: new THREE.MeshStandardMaterial({
        map: tex.concreteDark,
        color: 0xb85240,
        roughness: 0.78,
      }),
      signRed: new THREE.MeshStandardMaterial({ color: 0xb83834, roughness: 0.5 }),
    };

    scene.add(this.group);
  }

  /** Activate or unload region colliders + meshes while preserving broken/collapsed state */
  public setRegionLoaded(regionId: RegionId, loaded: boolean): void {
    if (loaded === this.loadedRegions.has(regionId)) return;
    if (loaded) {
      this.loadedRegions.add(regionId);
      for (const it of this.items.values()) {
        if (it.regionId !== regionId) continue;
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
  }

  /** Batch the plain boxes after building-specific visual attachments have been added. */
  public batchShellPanels(): void {
    const shells = new Map<string, {
      regionId: RegionId; material: THREE.Material; panels: DestructibleItem[];
    }>();
    for (const item of this.items.values()) {
      if (item.kind !== 'wall_module' || item.cityStructureId || this.shellPanels.has(item.id)) continue;
      const shell = item.id.match(/^(.+)_(?:front|back|left|right|roof)_\d+_\d+$/)?.[1];
      const detail = item.mesh.children[0];
      if (!shell || item.mesh.children.length !== 1 || !(detail instanceof THREE.Mesh) || !detail.visible ||
        !(detail.geometry instanceof THREE.BoxGeometry) || Array.isArray(detail.material) || detail.material.transparent) continue;
      const key = `${item.regionId}/${shell}/${detail.material.id}`;
      let group = shells.get(key);
      if (!group) {
        group = { regionId: item.regionId, material: detail.material, panels: [] };
        shells.set(key, group);
      }
      group.panels.push(item);
    }

    const cube = new THREE.BoxGeometry(1, 1, 1);
    const size = new THREE.Vector3();
    let usedCube = false;
    for (const [key, { regionId, material, panels }] of shells) {
      if (panels.length < 2) continue;
      const batch = new THREE.InstancedMesh(cube, material, panels.length);
      usedCube = true;
      batch.name = key;
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      batch.castShadow = true;
      batch.receiveShadow = true;
      batch.visible = this.loadedRegions.has(regionId);
      panels.forEach((item, slot) => {
        const matrix = new THREE.Matrix4().compose(item.basePos, item.baseQuat,
          size.copy(item.halfExtents).multiplyScalar(2));
        this.shellPanels.set(item.id, { batch, slot, matrix });
        batch.setMatrixAt(slot, matrix);
        item.mesh.removeFromParent();
        (item.mesh.children[0] as THREE.Mesh).geometry.dispose();
      });
      batch.computeBoundingSphere();
      for (const item of panels) if (item.broken) this.updateShellPanel(item);
      const regionBatches = this.shellBatches.get(regionId) ?? [];
      regionBatches.push(batch);
      this.shellBatches.set(regionId, regionBatches);
      this.group.add(batch);
    }
    if (!usedCube) cube.dispose();
  }

  private updateShellPanel(item: DestructibleItem): void {
    const instance = this.shellPanels.get(item.id);
    if (!instance) return;
    instance.batch.setMatrixAt(instance.slot, item.broken ? this.hiddenPanel : instance.matrix);
    instance.batch.instanceMatrix.needsUpdate = true;
  }

  public getShellPanelForQa(id: string) {
    const panel = this.shellPanels.get(id);
    if (!panel) return null;
    const matrix = new THREE.Matrix4();
    panel.batch.getMatrixAt(panel.slot, matrix);
    return { loaded: panel.batch.visible, rendered: panel.batch.visible && matrix.determinant() > .001 };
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
  ): void {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    placeOnSphere(frame, lx, lyOffset, lz, pos, quat);

    const grp = new THREE.Group();
    grp.position.copy(pos);
    grp.quaternion.copy(quat);

    if (palm) {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18 * scale, 0.32 * scale, 7.2 * scale, 7),
        this.sharedMats.trunk
      );
      trunk.position.y = 3.6 * scale;
      trunk.castShadow = true;
      const crown = new THREE.Mesh(new THREE.ConeGeometry(3.0 * scale, 1.8 * scale, 7), this.sharedMats.palmLeaf);
      crown.position.y = 7.2 * scale;
      grp.add(trunk, crown);
    } else {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24 * scale, 0.36 * scale, 4.0 * scale, 7),
        this.sharedMats.trunk
      );
      trunk.position.y = 2.0 * scale;
      trunk.castShadow = true;
      const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(2.45 * scale, 1), this.sharedMats.foliage);
      crown.position.y = 4.7 * scale;
      crown.scale.set(1.1, 0.92, 1.1);
      crown.castShadow = true;
      grp.add(trunk, crown);
    }

    grp.visible = this.loadedRegions.has(regionId);
    this.group.add(grp);
    const trunkR = 0.38 * scale;
    const trunkH = (palm ? 6.8 : 4.2) * scale;
    const item: DestructibleItem = {
      id,
      cityId,
      regionId,
      kind: 'tree',
      materialKey: 'light_wood',
      position: pos.clone(),
      basePos: pos.clone(),
      baseQuat: quat,
      halfExtents: new THREE.Vector3(trunkR, trunkH * 0.5, trunkR),
      hp: 22,
      maxHp: 22,
      resistance: 6,
      broken: false,
      mesh: grp,
      colliderId: `col_${id}`,
      fallVel: new THREE.Vector3(),
      fallRotAxis: new THREE.Vector3(1, 0, 0),
      fallAngle: 0,
      fallTargetAngle: Math.PI * 0.48,
      settling: false,
      appliedAttacks: new Set(),
    };
    this.items.set(id, item);
    if (this.loadedRegions.has(regionId)) this.registerItemCollider(item);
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
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 0.65), this.sharedMats.wood);
      seat.position.y = 0.48;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.5, 0.1), this.sharedMats.wood);
      back.position.set(0, 0.82, -0.28);
      const legs = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.45, 0.55), this.sharedMats.metal);
      legs.position.y = 0.23;
      grp.add(seat, back, legs);
      hx = 1.05; hy = 0.55; hz = 0.35;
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

    grp.visible = this.loadedRegions.has(regionId);
    this.group.add(grp);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const item: DestructibleItem = {
      id,
      cityId,
      regionId,
      kind: 'prop',
      materialKey: 'light_wood',
      position: basePos.clone().addScaledVector(up, hy),
      basePos: basePos.clone(),
      baseQuat: quat,
      halfExtents: new THREE.Vector3(hx, hy, hz),
      hp: 12,
      maxHp: 12,
      resistance: 4,
      broken: false,
      mesh: grp,
      colliderId: `col_${id}`,
      fallVel: new THREE.Vector3(),
      fallRotAxis: new THREE.Vector3(1, 0, 0),
      fallAngle: 0,
      fallTargetAngle: Math.PI * 0.5,
      settling: false,
      appliedAttacks: new Set(),
    };
    this.items.set(id, item);
    if (this.loadedRegions.has(regionId)) this.registerItemCollider(item);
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
    placement?: { position: THREE.Vector3; quaternion: THREE.Quaternion },
  ): void {
    const centerPos = placement?.position.clone() ?? new THREE.Vector3();
    const quat = placement?.quaternion.clone() ?? new THREE.Quaternion();
    if (!placement) placeOnSphere(frame, lx, lyOffset + h * 0.5, lz, centerPos, quat);
    this.makeWall({ id, cityId, regionId, center: centerPos, quaternion: quat, size: [w, h, d], materialKey, material: customMaterial }, colorHex);
  }

  public addCityMember(opts: CityMemberSpec): DestructibleItem {
    return this.makeWall(opts);
  }

  private makeWall(
    opts: Omit<CityMemberSpec, 'structureId' | 'role' | 'material'> & {
      structureId?: string; role?: CityMemberSpec['role']; material?: THREE.Material;
    },
    colorHex = 0xd8cfc2
  ): DestructibleItem {
    const { id, cityId, regionId, center: centerPos, quaternion: quat, size: [w, h, d] } = opts;
    const materialKey = opts.materialKey ?? 'reinforced_concrete';
    const matCfg = GAMEPLAY_CONFIG.materials[materialKey];
    const customMaterial = opts.material;

    const grp = new THREE.Group();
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

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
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
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), this.sharedMats.rubble);
    slab.position.y = height * 0.5;
    slab.castShadow = true;
    slab.receiveShadow = true;
    rubble.add(slab);
    for (const side of [-1, 1]) {
      const fragment = new THREE.Mesh(new THREE.BoxGeometry(width * 0.31, 0.32, depth * 0.36), this.sharedMats.concrete);
      fragment.position.set(side * width * 0.19, height + 0.12, side * depth * 0.12);
      fragment.rotation.set(side * 0.12, side * 0.45, 0.1);
      fragment.castShadow = true;
      rubble.add(fragment);
    }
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

  private syncCityStructure(structure: CityStructure): void {
    const loaded = this.loadedRegions.has(structure.regionId);
    const lyingInRubble = structure.collapsed && structure.progress >= 1;
    structure.group.visible = loaded && !lyingInRubble;
    structure.rubble.visible = loaded && lyingInRubble;
    if (structure.rubble.visible) this.collision.addOBB(structure.rubbleCollider);
    else this.collision.removeBoxById(structure.rubbleCollider.id);
    if (structure.group.visible) this.syncCityPieces(structure);
    else for (const { box } of structure.pieces) this.collision.removeBoxById(box.id);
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
    if (structure.collapsed) return;
    structure.collapsed = true;
    structure.health = 0;
    structure.progress = hit ? 0 : 1;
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
    structure.health = structure.maxHealth;
    structure.appliedAttacks.clear();
    if (!structure.collapsed) return;
    structure.collapsed = false;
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
      const structuralColliders = structure.pieces.map(({ box }) => box.id);
      const active = structuralColliders.map(id => this.collision.getBoxById(id)).filter((box): box is OBBCollider => Boolean(box));
      return {
        id: structure.id, label: structure.label, regionId: structure.regionId, base: structure.base.toArray(),
        up: structure.up.toArray(), collapsed: structure.collapsed, factor: structure.progress,
        health: structure.health, maxHealth: structure.maxHealth,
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

    const rubbleMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(width * 0.44, 1), this.sharedMats.rubble);
    rubbleMesh.scale.set(1.15, canopy ? 0.15 : 0.36, (depth / width) * 1.15);
    rubbleMesh.position.copy(basePos).addScaledVector(baseUp, canopy ? 0.38 : 1.1);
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

    const mesh = new THREE.Mesh(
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

  public uprootTree(item: DestructibleItem, pullDir: THREE.Vector3): SharedPhysicsProp | null {
    if (item.broken || item.kind !== 'tree') return null;
    item.broken = true;
    item.settling = false;
    item.mesh.visible = false;
    this.collision.removeBoxById(item.colliderId);
    getUpAt(item.position, this._up);
    this.vfx.emitDustBurst(item.position.clone().addScaledVector(this._up, 1.5), 14, 0x5c7c48);

    const log = this.spawnDynamicProp({
      label: 'Tronco arrancado',
      kind: 'tree_log',
      cityId: item.cityId,
      regionId: item.regionId,
      pos: item.position.clone().addScaledVector(this._up, 1.8),
      dir: pullDir,
      mass: 1.5,
      colorHex: 0x5c4738,
    });
    return log;
  }

  public spawnNatureFragment(cityId:CityId,pos:THREE.Vector3,dir:THREE.Vector3,tree:boolean):SharedPhysicsProp {
    const p=this.spawnDynamicProp({label:tree?'Tronco desprendido':'Fragmento de roca',kind:tree?'tree_log':'debris',cityId,regionId:cityId as RegionId,pos,dir,mass:tree?.8:1.2,colorHex:tree?0x68513c:0x88857a});
    this.ambientPropIds.add(p.id);return p;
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
    fragment?: { parentId: string; visual: THREE.Group; size: [number, number, number]; surface?: SurfaceType };
  }): SharedPhysicsProp {
    const dynamicProps = this.sharedProps.filter((p) => !this.homeProps.has(p.id) && !p.isHeld);
    if (dynamicProps.length >= this.maxDynamicProps) {
      this.removePropById(dynamicProps[0].id);
    }

    const id = `dyn_${opts.kind}_${++this.dynamicCounter}`;
    const grp = new THREE.Group();
    if (opts.fragment) {
      grp.add(opts.fragment.visual);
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
      const block = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.1, 1.4), this.sharedMats.rubble);
      block.castShadow = true;
      grp.add(block);
    }

    const size = opts.fragment?.size;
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
    disposeOwnedHierarchy(p.mesh,new Set(),new Set(Object.values(this.sharedMats)));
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
    if (onlyColliderId !== undefined && this.cityStructuresByCollider.has(onlyColliderId)) {
      return this.damageCityStructures(ev, this.collision.getBoxById(onlyColliderId) ?? null);
    }
    let brokenNow = 0;

    for (const item of this.items.values()) {
      if (onlyColliderId !== undefined && item.colliderId !== onlyColliderId) continue;
      if (item.broken || !this.loadedRegions.has(item.regionId)) continue;
      if (item.position.distanceToSquared(ev.pos) > (ev.radius + item.halfExtents.length()) ** 2) continue;
      if (item.appliedAttacks.has(ev.attackId)) continue;

      const local = ev.pos.clone().sub(item.position).applyQuaternion(item.baseQuat.clone().invert());
      const dist = Math.hypot(Math.max(0,Math.abs(local.x)-item.halfExtents.x), Math.max(0,Math.abs(local.y)-item.halfExtents.y), Math.max(0,Math.abs(local.z)-item.halfExtents.z));
      if (dist > ev.radius) continue;
      const effectiveForce = ev.force * Math.max(0.35, 1 - dist / (ev.radius + 0.5));
      if (effectiveForce < item.resistance) continue;

      item.appliedAttacks.add(ev.attackId);
      if (item.appliedAttacks.size > 24) item.appliedAttacks.clear();

      const dmg = (effectiveForce - item.resistance * 0.35) * 1.85;
      item.hp -= dmg;

      if (item.hp <= 0) {
        const fragmentColliderId = this.breakItem(item, ev.dir, ev.source, ev.attackId);
        if (fragmentColliderId) newFragmentColliders?.add(fragmentColliderId);
        brokenNow++;
      } else if (item.kind === 'wall_module' || item.kind === 'support_column') {
        this.vfx.emitDustBurst(item.position, 6, 0xc9bfb2);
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
      const force = ev.force * Math.max(0.35, 1 - distance / (ev.radius + 0.5));
      if (this.damageProp(prop, force, ev.attackId, ev.dir)) brokenNow++;
    }

    if (onlyColliderId !== undefined) return brokenNow;
    return brokenNow + this.damageCityStructures(ev) + (this.onExternalImpact?.(ev) ?? 0);
  }

  private damageProp(prop: SharedPhysicsProp, force: number, attackId: string, direction: THREE.Vector3): boolean {
    const spec = prop.breakage;
    if (!spec || prop.broken || prop.isHeld || force < spec.resistance || prop.appliedAttacks.has(attackId)) return false;
    if (prop.appliedAttacks.size >= 32) {
      const oldest = prop.appliedAttacks.values().next().value;
      if (oldest !== undefined) prop.appliedAttacks.delete(oldest);
    }
    prop.appliedAttacks.add(attackId);
    prop.hp = Math.max(0, prop.hp - (force - spec.resistance * 0.4));
    if (prop.hp > 0) {
      prop.damageState = 'damaged';
      this.vfx.emitDustBurst(prop.position, 3, spec.dustColor);
      return false;
    }

    this.hideBrokenProp(prop);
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
      const force = ev.force * Math.max(.35, 1 - distance / (ev.radius + .5));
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
        this.collapseCityStructure(structure, ev.dir);
        if (ev.source === 'player') this.callbacks.onPlayerCollateral?.(structure.cityId, ev.attackId, 3);
        collapsed++;
      }
    }
    return collapsed;
  }

  public breakItem(
    item: DestructibleItem,
    hitDir: THREE.Vector3,
    source: 'player' | 'enemy' | 'prop' = 'player',
    attackId = 'manual'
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
      item.fallTargetAngle = Math.PI * 0.47;
      this.vfx.emitDustBurst(item.position.clone().addScaledVector(this._up, 3.2), 14, 0x5c7c48);
    } else if (item.kind === 'prop') {
      item.settling = true;
      item.fallVel.copy(dir).multiplyScalar(10).addScaledVector(this._up, 5.5);
      item.fallRotAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      item.fallTargetAngle = Math.PI * 1.2;
      this.vfx.emitDustBurst(item.position, 8, 0xb8b2a8);
    } else if (item.kind === 'wall_module') {
      item.mesh.visible = false;
      this.updateShellPanel(item);
      this.vfx.emitDustBurst(item.position, 22, 0xcac0b3);
      this.spawnMinorChips(item.position, dir, 8);
      const fragment = this.spawnDynamicProp({
        label: 'Bloque de escombro',
        kind: 'debris',
        cityId: item.cityId,
        regionId: item.regionId,
        pos: item.position.clone().addScaledVector(dir, 1.2).addScaledVector(this._up, 0.5),
        dir,
        mass: 1.2,
        colorHex: 0x8e8982,
      });
      fragmentColliderId = fragment.colliderId;
    } else if (item.kind === 'support_column') {
      item.mesh.visible = false;
      this.vfx.emitDustBurst(item.position, 16, 0xb8aea1);
      this.spawnMinorChips(item.position, dir, 5);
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

    if (source === 'player') {
      this.callbacks.onPlayerCollateral?.(item.cityId, attackId, item.kind === 'wall_module' ? 3 : 1);
    }
    this.callbacks.onBreak?.(item, item.position);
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

  private spawnMinorChips(pos: THREE.Vector3, dir: THREE.Vector3, count: number): void {
    getUpAt(pos, this._up);
    for (let i = 0; i < count; i++) {
      if (this.minorFragments.length >= this.maxMinorFragments) {
        const old = this.minorFragments.shift();
        if (old) {
          this.group.remove(old.mesh);
          old.mesh.geometry.dispose();
        }
      }
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.35 + Math.random() * 0.35, 0.3 + Math.random() * 0.35, 0.35 + Math.random() * 0.4),
        this.sharedMats.rubble
      );
      m.position
        .copy(pos)
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * 1.6,
            (Math.random() - 0.5) * 1.6,
            (Math.random() - 0.5) * 1.6
          )
        );
      this.group.add(m);
      this.minorFragments.push({
        mesh: m,
        vel: dir
          .clone()
          .multiplyScalar(6 + Math.random() * 9)
          .addScaledVector(this._up, 3 + Math.random() * 6),
        angVel: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9),
        age: 0,
        life: 4.0,
      });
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

  public restoreZone(cityId: CityId): void {
    for (const it of this.items.values()) {
      if (it.cityId === cityId && (it.broken || (it.cityStructureId && it.hp < it.maxHp))) {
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
      if (p.cityId !== cityId || p.isHeld) continue;
      const home = this.homeProps.get(p.id);
      if (home) {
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
      } else {
        this.removePropById(p.id);
      }
    }
  }

  public restoreAll(): void {
    for (const it of this.items.values()) {
      if (it.broken || (it.cityStructureId && it.hp < it.maxHp)) this.restoreSingleItem(it);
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
      const home = this.homeProps.get(p.id);
      if (home) {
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
      } else {
        this.removePropById(p.id);
      }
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
    it.broken = false;
    it.hp = it.maxHp;
    it.appliedAttacks.clear();
    it.settling = false;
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
    for (const it of this.items.values()) {
      if (!it.settling) continue;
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

    for (const structure of this.cityStructures.values()) {
      if (!structure.collapsed || structure.progress >= 1) continue;
      const duration = Math.min(2.1, 1.08 + structure.height * 0.008);
      structure.progress = Math.min(1, structure.progress + dt / duration);
      const fall = structure.progress ** 2;
      structure.group.position.copy(structure.base).addScaledVector(structure.up, -(structure.height + 4) * fall);
      this._fallQuat.setFromAxisAngle(structure.tilt, 0.12 * fall);
      structure.group.quaternion.copy(this._fallQuat).multiply(structure.quaternion);
      if (structure.progress === 1) {
        this.syncCityStructure(structure);
        if (structure.rubble.visible) this.vfx.emitDustBurst(structure.base.clone().addScaledVector(structure.up, 1.4), 22, 0xbab0a1);
      } else if (this.loadedRegions.has(structure.regionId)) {
        this.syncCityPieces(structure);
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
      const hit = this.collision.sweepMove(
        this._propFeet,
        this._propDelta,
        p.radius * 0.65,
        p.halfHeight * 2,
        this._propIgnore
      );
      getUpAt(hit.position, this._upAfter);
      p.position.copy(hit.position).addScaledVector(this._upAfter, p.halfHeight);

      if (p.wasThrown && p.throwAttackId) this.onProjectileSweep?.(projectileFrom, p.position, incomingVelocity, p.radius * 0.65, p.throwAttackId, p.mass, p.colliderId);
      if (hit.hit) {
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
          this._surfQuat.setFromUnitVectors(UP_Y, this._upAfter);
          p.mesh.quaternion.slerp(this._surfQuat, 1 - Math.exp(-6 * dt));
        }
        if (hit.hitSolid) {
          if (hit.hitTag === 'npc' && hit.hitColliderId) this.onNpcHit?.(hit.hitColliderId,p.velocity);
          p.velocity.reflect(hit.normal).multiplyScalar(0.32);
        }
      }

      if (!this.propRegionMap.has(p.id)) continue;
      p.mesh.position.copy(p.position);
      p.mesh.rotateX(p.angVel.x * dt);
      p.mesh.rotateY(p.angVel.y * dt);
      p.mesh.rotateZ(p.angVel.z * dt);
      this.updatePropCollider(p);

      if (hit.hitGround && p.velocity.lengthSq() < 0.08 && p.angVel.lengthSq() < 0.05) {
        p.velocity.set(0, 0, 0);
        p.angVel.set(0, 0, 0);
        p.wasThrown = false;
        p.throwAttackId = undefined;
        p.asleep = true;
      }
    }

    for (let i = this.minorFragments.length - 1; i >= 0; i--) {
      const mf = this.minorFragments[i];
      mf.age += dt;
      if (mf.age >= mf.life) {
        this.group.remove(mf.mesh);
        mf.mesh.geometry.dispose();
        this.minorFragments.splice(i, 1);
        continue;
      }
      getUpAt(mf.mesh.position, this._up);
      mf.vel.addScaledVector(this._up, -26 * dt);
      mf.mesh.position.addScaledVector(mf.vel, dt);
      const flR = PLANET_RADIUS + Math.max(SEA_LEVEL, getPlanetElevation(this._up)) + 0.18;
      if (mf.mesh.position.length() < flR) {
        mf.mesh.position.copy(this._up).multiplyScalar(flR);
        const vr = mf.vel.dot(this._up);
        this._tan.copy(mf.vel).addScaledVector(this._up, -vr).multiplyScalar(0.72);
        mf.vel.copy(this._tan).addScaledVector(this._up, Math.max(0, -vr * 0.25));
      }
      mf.mesh.rotation.x += mf.angVel.x * dt;
      mf.mesh.rotation.y += mf.angVel.y * dt;
      if (mf.age > mf.life - 1.0) {
        mf.mesh.scale.setScalar(Math.max(0.01, mf.life - mf.age));
      }
    }
  }
}
