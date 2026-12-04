import * as THREE from 'three';
import type { VfxManager } from '../character/vfx';
import type { ColliderTag, SurfaceType } from '../types';
import type { CollisionWorld } from '../world/collision';
import { getWaterSurfaceRadius } from '../world/hydrology';
import { getUpAt } from '../world/planet';

const groundTags = new Set<ColliderTag>(['road','building','ship']);

export class FlightWake {
  private untilSample = 0;
  private untilReaction = 0;
  private untilImpact = 0;
  private readonly lastImpact = new THREE.Vector3(Infinity,0,0);
  private readonly up = new THREE.Vector3();
  private readonly heading = new THREE.Vector3();
  public pulses = 0;
  public impacts = 0;
  public lastSurface: SurfaceType | null = null;

  update(dt: number, position: THREE.Vector3, velocity: THREE.Vector3, flying: boolean, world: CollisionWorld,
    vfx: VfxManager, react: (point: THREE.Vector3, radius: number) => void,
    strike: (point: THREE.Vector3, speed: number, surface: SurfaceType, height: number) => void,
    onWater?: (point:THREE.Vector3,heading:THREE.Vector3,strength:number,speed:number)=>void): void {
    this.untilSample -= dt;
    this.untilReaction = Math.max(0,this.untilReaction-dt);
    this.untilImpact = Math.max(0,this.untilImpact-dt);
    if (!flying || this.untilSample > 0 || velocity.lengthSq() < 26*26) return;
    this.untilSample = .085;
    getUpAt(position,this.up);
    this.heading.copy(velocity).addScaledVector(this.up,-velocity.dot(this.up));
    const speed = this.heading.length();
    if (speed < 26) return;
    const ground = world.getSupportBelow(position,this.up,.1,.12,undefined,groundTags);
    const water=ground.surface==='water';
    const supportRadius=water ? getWaterSurfaceRadius(ground.point) : ground.radius;
    const height=position.length()-supportRadius;
    const strength = THREE.MathUtils.smoothstep(speed,24,65) * (1-THREE.MathUtils.smoothstep(height,.8,water?12:8));
    if (height < 0 || strength < .07) return;
    this.heading.divideScalar(speed);
    if(water){ground.point.setLength(supportRadius);onWater?.(ground.point,this.heading,strength,speed);}
    vfx.emitSurfaceWake(ground.point,this.heading,ground.surface,strength);
    this.lastSurface = ground.surface;
    this.pulses++;
    if (ground.surface !== 'water' && speed >= 74 && height < 3.5 && this.untilImpact === 0 &&
        ground.point.distanceToSquared(this.lastImpact) > 12 * 12) {
      strike(ground.point, speed, ground.surface, height);
      this.impacts++;
      this.lastImpact.copy(ground.point);
      this.untilImpact = .32;
    }
    if (strength > .54 && this.untilReaction === 0) {
      react(ground.point,5 + 6*strength);
      this.untilReaction = .28;
    }
  }
}
