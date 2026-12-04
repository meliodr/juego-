import * as THREE from 'three';
import type { OBBCollider, SurfaceType } from '../types';
import type { CollisionWorld } from './collision';
import { getPlanetElevation, getPlanetSurface, getTerrainOuterRadius, PLANET_RADIUS, SEA_LEVEL } from './planet';
import { terrainDamage } from './terrainDamage';

export const OPTIC_RANGE_M = 600;

export interface OpticContact {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  id: string | null;
  surface: SurfaceType | null;
  tag?: OBBCollider['tag'];
}

/** Trace narrow sections of the spatial grid. A long shot never queries the bounding sphere of the entire segment. */
export class OpticTrace {
  private readonly cells: OBBCollider[] = [];
  private readonly tested = new Set<OBBCollider>();
  private readonly center = new THREE.Vector3();
  private readonly localHit = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly bounds = new THREE.Box3();
  private readonly hit: OpticContact = { distance: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(), id: null, surface: null };

  constructor(private readonly world: CollisionWorld) {}

  private insideGround(origin:THREE.Vector3,direction:THREE.Vector3,distance:number) {
    this.center.copy(origin).addScaledVector(direction,distance);
    this.up.copy(this.center).normalize();
    return this.center.length() < PLANET_RADIUS + getPlanetElevation(this.up) &&
      !terrainDamage.tunnelSection(this.center,this.up,0);
  }

  cast(origin: THREE.Vector3, direction: THREE.Vector3, ignorePeople = false, range = OPTIC_RANGE_M): OpticContact {
    const hit = this.hit;
    hit.distance = range;
    hit.id = null;
    hit.tag = undefined;
    hit.surface = null;
    hit.normal.copy(direction).negate();
    // Use the first wet ocean boundary in either direction, including shots from beneath the waves.
    const sea = PLANET_RADIUS + SEA_LEVEL;
    const dot = origin.dot(direction);
    const discriminant = dot * dot + sea * sea - origin.lengthSq();
    if (discriminant >= 0) {
      const near = -dot - Math.sqrt(discriminant);
      const distance = near >= .002 ? near : -dot + Math.sqrt(discriminant);
      if (distance >= .002 && distance < hit.distance) {
        this.up.copy(origin).addScaledVector(direction,distance).normalize();
        if (getPlanetElevation(this.up) < SEA_LEVEL - .02) {
          hit.distance = distance; hit.id = 'ocean'; hit.surface = 'water'; hit.normal.copy(this.up);
        }
      }
    }
    this.tested.clear();
    for (let start = 0; start < hit.distance; start += 48) {
      const span = Math.min(48, hit.distance - start);
      this.center.copy(origin).addScaledVector(direction,start + span / 2);
      this.world.queryNearInto3D(this.center.x,this.center.y,this.center.z,span / 2 + .05,this.cells);
      for (const box of this.cells) {
        if (!box.isSolid || this.tested.has(box) || (ignorePeople && box.tag === 'npc')) continue;
        this.tested.add(box);
        this.ray.origin.subVectors(origin, box.origin).applyQuaternion(box.invQuat);
        this.ray.direction.copy(direction).applyQuaternion(box.invQuat);
        this.bounds.min.set(box.minX,box.minY,box.minZ);
        this.bounds.max.set(box.maxX,box.maxY,box.maxZ);
        if (!this.ray.intersectBox(this.bounds, this.localHit)) continue;
        const distance = this.localHit.distanceTo(this.ray.origin);
        if (distance >= hit.distance) continue;
        hit.distance = distance; hit.id = box.id; hit.surface = box.surface; hit.tag = box.tag;
        const x = Math.min(Math.abs(this.localHit.x-box.minX),Math.abs(this.localHit.x-box.maxX));
        const y = Math.min(Math.abs(this.localHit.y-box.minY),Math.abs(this.localHit.y-box.maxY));
        const z = Math.min(Math.abs(this.localHit.z-box.minZ),Math.abs(this.localHit.z-box.maxZ));
        hit.normal.set(0,0,0);
        if (x<=y && x<=z) hit.normal.x = this.localHit.x < (box.minX+box.maxX)/2 ? -1 : 1;
        else if (y<=z) hit.normal.y = this.localHit.y < (box.minY+box.maxY)/2 ? -1 : 1;
        else hit.normal.z = this.localHit.z < (box.minZ+box.maxZ)/2 ? -1 : 1;
        hit.normal.applyQuaternion(box.quat);
      }
    }
    // A skyward ray often misses the whole planet. Only march inside its terrain hull.
    const hull = getTerrainOuterRadius();
    const closest = dot*dot + hull*hull - origin.lengthSq();
    const radiusAlongRay = closest >= 0 ? Math.sqrt(closest) : 0;
    const start = Math.max(0,-dot-radiusAlongRay);
    const limit = Math.min(hit.distance,-dot+radiusAlongRay);
    // Test the end of the interval too, so a wall just behind a ridge cannot win the hit.
    for (let lo=start; lo<limit; lo+=4) {
      let hi = Math.min(lo + 4,limit);
      if (!this.insideGround(origin,direction,hi)) continue;
      let low=lo;
      for (let i=0; i<8; i++) {
        const mid=(low+hi)*.5;
        if (this.insideGround(origin,direction,mid)) hi=mid; else low=mid;
      }
      hit.distance=hi; hit.id='terrain'; hit.tag=undefined;
      hit.normal.copy(origin).addScaledVector(direction,hi).normalize();
      hit.surface=getPlanetSurface(hit.normal);
      if (hit.surface==='water') hit.surface='sand'; // Submerged seabed.
      break;
    }
    hit.point.copy(origin).addScaledVector(direction,hit.distance);
    return hit;
  }
}
