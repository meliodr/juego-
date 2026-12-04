import * as THREE from 'three';
import type { OBBCollider, SharedPhysicsProp } from '../types';
import type { CollisionWorld, SweepContact } from '../world/collision';
import type { DestructibleSystem } from '../world/destructibles';
import { getUpAt } from '../world/planet';
import type { WorldLife } from '../world/worldLife';

const CONTACT_MIN_SPEED = 28;
const LANDING_MIN_SPEED = 13.5;
const MAX_LANDING_TARGETS = 8;
const MAX_LANDING_NATURE = 4;
const MAX_TRAVERSABLE_PROP_MASS = 1.8;

type LandingTarget = { box: OBBCollider; distance: number; direction: THREE.Vector3 };

export class KineticImpact {
  private sequence = 0;
  private readonly nearby: OBBCollider[] = [];
  public onFlightPropHit?: (position: THREE.Vector3) => void;

  constructor(
    private readonly collision: CollisionWorld,
    private readonly destructibles: DestructibleSystem,
    private readonly worldLife: WorldLife,
  ) {}

  public hitFlightContact(contact: SweepContact, velocity: THREE.Vector3): boolean {
    const id = contact.colliderId;
    if (!id) return false;
    const nature = id.startsWith('nature_');
    if (!nature && contact.tag !== 'crate' && contact.tag !== 'tree' && contact.tag !== 'prop') return false;
    const speed = -velocity.dot(contact.normal);
    if (speed < CONTACT_MIN_SPEED) return false;

    const direction = velocity.clone().normalize();
    if (nature) return this.worldLife.breakOnContact(id, speed * 0.9, direction);
    if (contact.tag !== 'crate') {
      return this.hitScenery(id, Math.min(86, speed * 1.25), speed, direction, this.nextAttackId());
    }

    const prop = this.findMovableProp(id);
    if (!prop || prop.mass > MAX_TRAVERSABLE_PROP_MASS) return false;
    this.pushProp(prop, direction, Math.min(36, speed * 0.65));
    this.onFlightPropHit?.(contact.point);
    return true;
  }

  public land(position: THREE.Vector3, descentSpeed: number, affectScenery = true): number {
    if (descentSpeed < LANDING_MIN_SPEED) return 0;

    const radius = THREE.MathUtils.clamp(3 + descentSpeed * 0.14, 5.5, 11);
    const strength = Math.min(58, descentSpeed * 1.1);
    const up = getUpAt(position);
    this.collision.queryNearInto3D(position.x, position.y, position.z, radius, this.nearby);
    const candidates: LandingTarget[] = [];
    const closest = new THREE.Vector3();
    for (const box of this.nearby) {
      if (box.tag !== 'crate' && (!affectScenery ||
        (box.tag !== 'prop' && box.tag !== 'tree' && !box.id.startsWith('nature_')))) continue;

      // Limit the wave to nearby surfaces around the landing elevation.
      closest.copy(position).sub(box.origin).applyQuaternion(box.invQuat);
      closest.set(
        THREE.MathUtils.clamp(closest.x, box.minX, box.maxX),
        THREE.MathUtils.clamp(closest.y, box.minY, box.maxY),
        THREE.MathUtils.clamp(closest.z, box.minZ, box.maxZ),
      ).applyQuaternion(box.quat).add(box.origin).sub(position);
      if (Math.abs(closest.dot(up)) > 2.2) continue;
      const distance = closest.length();
      if (distance > radius) continue;

      const direction = box.worldCenter.clone().sub(position);
      direction.addScaledVector(up, -direction.dot(up));
      if (direction.lengthSq() < 0.01) continue;
      candidates.push({ box, distance, direction: direction.normalize() });
    }
    candidates.sort((a, b) => a.distance - b.distance);

    const attackId = this.nextAttackId();
    let reactions = 0;
    let nature = 0;
    let attempts = 0;
    for (const { box, distance, direction } of candidates) {
      if (attempts >= MAX_LANDING_TARGETS) break;
      const force = strength * (1 - 0.8 * distance / radius);
      if (box.tag === 'crate') {
        const prop = this.findMovableProp(box.id);
        if (!prop) continue;
        attempts++;
        this.pushProp(prop, direction, Math.min(27, force * 0.7));
        reactions++;
      } else if (box.id.startsWith('nature_')) {
        if (nature >= MAX_LANDING_NATURE) continue;
        attempts++;
        if (!this.worldLife.breakOnContact(box.id, force, direction)) continue;
        nature++;
        reactions++;
      } else {
        attempts++;
        if (this.hitScenery(box.id, force, descentSpeed, direction, attackId)) reactions++;
      }
    }
    return reactions;
  }

  private findMovableProp(id: string): SharedPhysicsProp | undefined {
    return this.destructibles.sharedProps.find(prop => prop.colliderId === id && !prop.isHeld &&
      (prop.kind === 'crate' || prop.kind === 'fragile_cargo'));
  }

  private pushProp(prop: SharedPhysicsProp, direction: THREE.Vector3, impulse: number): void {
    this.destructibles.applyPushToProp(prop.colliderId, direction, impulse);
    const up = getUpAt(prop.position);
    const tumble = up.cross(direction).multiplyScalar(Math.min(4, impulse * 0.24 / prop.mass));
    prop.angVel.add(tumble).clampLength(0, 8);
    if (prop.fragileIntegrity !== undefined) {
      prop.fragileIntegrity = Math.max(0, prop.fragileIntegrity - Math.round(impulse * 1.4));
    }
  }

  private hitScenery(id: string, force: number, speed: number, direction: THREE.Vector3, attackId: string): boolean {
    const item = this.destructibles.items.get(id.slice(4));
    if (!item || item.colliderId !== id || (item.kind !== 'tree' && item.kind !== 'prop')) return false;
    return this.destructibles.applyImpactDamage({
      source: 'player',
      pos: item.position,
      dir: direction,
      radius: 0.3,
      force,
      speed,
      attackId,
    }, id) > 0;
  }

  private nextAttackId(): string {
    return `kinetic_${++this.sequence}`;
  }
}
