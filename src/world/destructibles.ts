import * as THREE from 'three';
import { disposeOwnedHierarchy } from '../graphics/dispose';
import {
  CityId,
  DestructibleKind,
  GrabbableKind,
  RegionId,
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
  collapsed: boolean;
  collapseProgress: number;
}

interface MinorFragment {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  life: number;
}

export class DestructibleSystem {
  public onProjectileSweep?: (from: THREE.Vector3, to: THREE.Vector3, velocity: THREE.Vector3, radius: number, attackId: string, mass: number, colliderId: string) => boolean;
  public onExternalImpact?: (event:ImpactEvent)=>number;
  public onNpcHit?: (id:string,velocity:THREE.Vector3)=>void;
  public readonly items = new Map<string, DestructibleItem>();
  public readonly buildings = new Map<string, CollapsibleBuilding>();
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
  private readonly maxDynamicProps = 18;
  private dynamicCounter = 0;

  private readonly collision: CollisionWorld;
  private readonly vfx: VfxManager;
  private callbacks: {
    onBreak?: (item: DestructibleItem, pos: THREE.Vector3) => void;
    onBuildingCollapse?: (b: CollapsibleBuilding) => void;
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
          p.mesh.visible = true;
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
    const colH = 4.2;
    const center = b.center.clone().addScaledVector(b.baseUp, colH + b.upperHeight * 0.5 + 0.15);
    this.collision.addOBB(
      CollisionWorld.makeOrientedBox({
        id: b.upperColliderId,
        center,
        quat: b.baseQuat,
        hx: b.width * 0.5,
        hy: b.upperHeight * 0.5 + 0.25,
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
    const center = b.center.clone().addScaledVector(b.baseUp, 1.2);
    this.collision.addOBB(
      CollisionWorld.makeOrientedBox({
        id: b.rubbleColliderId,
        center,
        quat: b.baseQuat,
        hx: b.width * 0.45,
        hy: 1.2,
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
    customMaterial?: THREE.Material
  ): void {
    const matCfg = GAMEPLAY_CONFIG.materials[materialKey];
    const centerPos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    placeOnSphere(frame, lx, lyOffset + h * 0.5, lz, centerPos, quat);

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
      kind: 'wall_module',
      materialKey,
      position: centerPos.clone(),
      basePos: centerPos.clone(),
      baseQuat: quat,
      halfExtents: new THREE.Vector3(w * 0.5, h * 0.5, d * 0.5),
      hp: matCfg.hp,
      maxHp: matCfg.hp,
      resistance: matCfg.resistance,
      broken: false,
      mesh: grp,
      colliderId: `col_${id}`,
      fallVel: new THREE.Vector3(),
      fallRotAxis: new THREE.Vector3(1, 0, 0),
      fallAngle: 0,
      fallTargetAngle: 0,
      settling: false,
      appliedAttacks: new Set(),
    };
    this.items.set(id, item);
    if (this.loadedRegions.has(regionId)) this.registerItemCollider(item);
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
    upperHeight = 7.2
  ): void {
    const basePos = new THREE.Vector3();
    const baseQuat = new THREE.Quaternion();
    placeOnSphere(frame, lx, lyOffset, lz, basePos, baseQuat);
    const baseUp = new THREE.Vector3(0, 1, 0).applyQuaternion(baseQuat).normalize();
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(baseQuat).normalize();
    const fwdVec = new THREE.Vector3(0, 0, 1).applyQuaternion(baseQuat).normalize();

    const colH = 4.2;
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

      const colMesh = new THREE.Mesh(new THREE.BoxGeometry(1.3, colH, 1.3), this.sharedMats.column);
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
        halfExtents: new THREE.Vector3(0.68, colH * 0.5, 0.68),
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
    upperMesh.add(body, roofTrim, winBand);
    upperMesh.visible = this.loadedRegions.has(regionId);
    this.group.add(upperMesh);

    const rubbleMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(width * 0.44, 1), this.sharedMats.rubble);
    rubbleMesh.scale.set(1.15, 0.36, (depth / width) * 1.15);
    rubbleMesh.position.copy(basePos).addScaledVector(baseUp, 1.1);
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
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    placeOnSphere(frame, opts.lx, opts.lyOffset + halfH, opts.lz, worldPos, worldQuat);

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
      hp: 40 * opts.mass,
      maxHp: 40 * opts.mass,
      damageState: 'intact',
      radius: Math.max(sx, sz) * 0.55,
      halfHeight: halfH,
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
  }): SharedPhysicsProp {
    const dynamicProps = this.sharedProps.filter((p) => !this.homeProps.has(p.id) && !p.isHeld);
    if (dynamicProps.length >= this.maxDynamicProps) {
      this.removePropById(dynamicProps[0].id);
    }

    const id = `dyn_${opts.kind}_${++this.dynamicCounter}`;
    const grp = new THREE.Group();
    if (opts.kind === 'tree_log') {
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

    const halfHeight = opts.kind === 'tree_log' ? 0.45 : opts.kind === 'robot_part' ? 0.35 : 0.55;
    const radius = opts.kind === 'tree_log' ? 1.85 : opts.kind === 'robot_part' ? 0.72 : 0.9;
    const gripY = opts.kind === 'tree_log' ? -0.32 : opts.kind === 'robot_part' ? -0.24 : -halfHeight;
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
      carryContacts: [new THREE.Vector3(-0.3, gripY, 0), new THREE.Vector3(0.3, gripY, 0)],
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

  public removePropById(id: string): void {
    const idx = this.sharedProps.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const [p] = this.sharedProps.splice(idx, 1);
    this.collision.removeBoxById(p.colliderId);
    this.group.remove(p.mesh);
    disposeOwnedHierarchy(p.mesh,new Set(),new Set(Object.values(this.sharedMats)));
    this.propRegionMap.delete(id);
    this.ambientPropIds.delete(id);
  }

  public updatePropCollider(p: SharedPhysicsProp): void {
    if (p.isHeld) {
      this.collision.removeBoxById(p.colliderId);
      return;
    }
    getUpAt(p.position, this._up);
    this._surfQuat.setFromUnitVectors(UP_Y, this._up);
    this.collision.updateOBB(
      CollisionWorld.makeOrientedBox({
        id: p.colliderId,
        center: p.position,
        quat: this._surfQuat,
        hx: p.radius * 0.75,
        hy: p.halfHeight,
        hz: p.radius * 0.75,
        surface: p.kind === 'tree_log' ? 'wood' : 'concrete',
        isSolid: true,
        isClimbableRoof: p.kind === 'debris' || p.kind === 'crate',
        tag: p.kind === 'crate' || p.kind === 'fragile_cargo' ? 'crate' : 'debris',
        regionId: this.propRegionMap.get(p.id),
      })
    );
  }

  public applyPushToProp(colliderId: string, dir: THREE.Vector3, impulse: number): boolean {
    const p = this.sharedProps.find((x) => x.colliderId === colliderId);
    if (!p || p.isHeld) return false;
    p.asleep = false;
    getUpAt(p.position, this._up);
    const accel = impulse / Math.max(0.5, p.mass);
    p.velocity.addScaledVector(dir, accel).addScaledVector(this._up, 1.5);
    return true;
  }

  public applyImpactDamage(ev: ImpactEvent, onlyColliderId?: string, newFragmentColliders?: Set<string>): number {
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

    return onlyColliderId === undefined ? brokenNow + (this.onExternalImpact?.(ev) ?? 0) : brokenNow;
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
    return out;
  }

  public getCollapsedBuildingIds(): string[] {
    const out: string[] = [];
    for (const b of this.buildings.values()) {
      if (b.collapsed) out.push(b.id);
    }
    return out;
  }

  public getPropCount(): number {
    return this.sharedProps.length;
  }

  public restoreZone(cityId: CityId): void {
    for (const it of this.items.values()) {
      if (it.cityId === cityId && it.broken) {
        this.restoreSingleItem(it);
      }
    }
    for (const b of this.buildings.values()) {
      if (b.cityId === cityId && b.collapsed) {
        this.restoreBuilding(b);
      }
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
      if (it.broken) this.restoreSingleItem(it);
    }
    for (const b of this.buildings.values()) {
      if (b.collapsed) this.restoreBuilding(b);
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
      const it = this.items.get(id);
      if (it && !it.broken) {
        it.broken = true;
        this.collision.removeBoxById(it.colliderId);
        if (it.kind === 'tree') {
          it.fallAngle = it.fallTargetAngle;
          this._fallQuat.setFromAxisAngle(it.fallRotAxis, it.fallAngle);
          it.mesh.quaternion.copy(this._fallQuat).multiply(it.baseQuat);
        } else {
          it.mesh.visible = false;
        }
      }
    }
    for (const bid of collapsedIds) {
      const b = this.buildings.get(bid);
      if (b && !b.collapsed) {
        this.collapseBuilding(b);
        b.collapseProgress = 1;
        b.upperMesh.visible = false;
      }
    }
  }

  private restoreSingleItem(it: DestructibleItem): void {
    const matCfg = GAMEPLAY_CONFIG.materials[it.materialKey];
    it.broken = false;
    it.hp = it.kind === 'wall_module' ? matCfg.hp : it.maxHp;
    it.settling = false;
    it.fallAngle = 0;
    it.mesh.position.copy(it.basePos);
    it.mesh.quaternion.copy(it.baseQuat);
    const loaded = this.loadedRegions.has(it.regionId);
    it.mesh.visible = loaded;
    if (loaded) this.registerItemCollider(it);
  }

  private restoreBuilding(b: CollapsibleBuilding): void {
    b.collapsed = false;
    b.collapseProgress = 0;
    const loaded = this.loadedRegions.has(b.regionId);
    b.upperMesh.visible = loaded;
    b.upperMesh.position.copy(b.center).addScaledVector(b.baseUp, 4.2);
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
        const dropH = THREE.MathUtils.lerp(4.2, -3.5, p * p);
        b.upperMesh.position.copy(b.center).addScaledVector(b.baseUp, dropH);
        this._fallQuat.setFromAxisAngle(b.baseUp, p * 0.14);
        b.upperMesh.quaternion.copy(this._fallQuat).multiply(b.baseQuat);
        if (p >= 1) b.upperMesh.visible = false;
      }
    }

    const maxSpd = GAMEPLAY_CONFIG.physics.maxPropSpeed;
    for (const p of [...this.sharedProps]) {
      if (p.isHeld || p.asleep) continue;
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
