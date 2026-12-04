import * as THREE from 'three';
import { OBBCollider, RegionId } from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { CollisionWorld } from './collision';
import { DestructibleSystem } from './destructibles';
import { PLANET_RADIUS, PLANET_REGIONS, RegionDef, clamp, getUpAt } from './planet';

export interface RegionRuntime {
  def: RegionDef;
  group: THREE.Group;
  skyline: THREE.Group;
  staticColliders: OBBCollider[];
  loaded: boolean;
}

export class RegionManager {
  public readonly regions = new Map<RegionId, RegionRuntime>();
  public readonly root = new THREE.Group();
  public readonly highwayGroup = new THREE.Group();
  public readonly loadedRegionIds = new Set<RegionId>();
  public readonly predictedRegionIds = new Set<RegionId>();

  private readonly collision: CollisionWorld;
  private readonly destructibles: DestructibleSystem;
  private readonly _curDir = new THREE.Vector3();
  private readonly _vTan = new THREE.Vector3();
  private readonly _predDir = new THREE.Vector3();

  constructor(scene: THREE.Scene, collision: CollisionWorld, destructibles: DestructibleSystem) {
    this.collision = collision;
    this.destructibles = destructibles;
    this.root.name = 'PlanetaryRegionsRoot';
    this.highwayGroup.name = 'PlanetaryHighwaysGroup';
    this.root.add(this.highwayGroup);

    for (const def of PLANET_REGIONS) {
      const grp = new THREE.Group();
      grp.name = `Region_${def.id}`;
      grp.visible = false;
      this.root.add(grp);
      const skyline = new THREE.Group();
      skyline.name = `Edificios de ${def.name}`;
      skyline.visible = false;
      this.root.add(skyline);
      this.regions.set(def.id, {
        def,
        group: grp,
        skyline,
        staticColliders: [],
        loaded: false,
      });
    }

    scene.add(this.root);
  }

  public getRegion(id: RegionId): RegionRuntime {
    return this.regions.get(id)!;
  }

  public addStaticCollider(regionId: RegionId, box: OBBCollider): void {
    const reg = this.regions.get(regionId)!;
    box.regionId = regionId;
    reg.staticColliders.push(box);
    if (reg.loaded) {
      this.collision.addOBB(box);
    }
  }

  public removeStaticCollider(regionId: RegionId, box: OBBCollider): void {
    const reg = this.getRegion(regionId);
    const index = reg.staticColliders.indexOf(box);
    if (index >= 0) reg.staticColliders.splice(index, 1);
    if (reg.loaded) this.collision.removeBoxById(box.id);
  }

  public syncStaticCollider(regionId: RegionId, box: OBBCollider): void {
    if (this.isRegionLoaded(regionId)) this.collision.updateOBB(box);
  }

  public isRegionLoaded(id: RegionId): boolean {
    return this.loadedRegionIds.has(id);
  }

  /**
   * Predictive streaming around the sphere: preloads regions ahead of flight trajectory
   * before arrival and cleanly unloads far regions while preserving damage state.
   */
  public updateStreaming(playerPos: THREE.Vector3, playerVel: THREE.Vector3): void {
    getUpAt(playerPos, this._curDir);

    const vRad = playerVel.dot(this._curDir);
    this._vTan.copy(playerVel).addScaledVector(this._curDir, -vRad);
    const tanSpd = this._vTan.length();
    const lookDist = tanSpd > 8 ? clamp(tanSpd * GAMEPLAY_CONFIG.planet.streamLookAheadSec, 140, 650) : 0;

    if (lookDist > 1) {
      this._predDir
        .copy(this._curDir)
        .multiplyScalar(PLANET_RADIUS)
        .addScaledVector(this._vTan, lookDist / tanSpd)
        .normalize();
    } else {
      this._predDir.copy(this._curDir);
    }

    const loadMargin = GAMEPLAY_CONFIG.planet.streamLoadMarginRad;
    const unloadMargin = GAMEPLAY_CONFIG.planet.streamUnloadMarginRad;
    const horizon = Math.acos(PLANET_RADIUS / Math.max(PLANET_RADIUS, playerPos.length()));
    const skylineReach = horizon + Math.acos(PLANET_RADIUS / (PLANET_RADIUS + 230));
    this.predictedRegionIds.clear();

    for (const reg of this.regions.values()) {
      const angCur = Math.acos(clamp(this._curDir.dot(reg.def.centerDir), -1, 1));
      const angPred = Math.acos(clamp(this._predDir.dot(reg.def.centerDir), -1, 1));
      const minAng = Math.min(angCur, angPred);

      const loadThresh = reg.def.angularRadius + loadMargin;
      const unloadThresh = reg.def.angularRadius + unloadMargin;
      if (reg.skyline.children.length) {
        reg.skyline.visible = angCur < reg.def.angularRadius + Math.max(unloadMargin, skylineReach);
      }

      if (angPred <= loadThresh) {
        this.predictedRegionIds.add(reg.def.id);
      }

      if (!reg.loaded && minAng <= loadThresh) {
        reg.loaded = true;
        reg.group.visible = true;
        this.loadedRegionIds.add(reg.def.id);
        for (let i = 0; i < reg.staticColliders.length; i++) {
          this.collision.addOBB(reg.staticColliders[i]);
        }
        this.destructibles.setRegionLoaded(reg.def.id, true);
      } else if (reg.loaded && minAng > unloadThresh) {
        reg.loaded = false;
        reg.group.visible = false;
        this.loadedRegionIds.delete(reg.def.id);
        for (let i = 0; i < reg.staticColliders.length; i++) {
          this.collision.removeBoxById(reg.staticColliders[i].id);
        }
        this.destructibles.setRegionLoaded(reg.def.id, false);
      }
    }
  }
}
