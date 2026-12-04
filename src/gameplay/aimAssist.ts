import * as THREE from 'three';
import type { CollisionWorld } from '../world/collision';
import { enemyAimPoint, type EnemySystem, type EnemyUnit } from './enemies';
import type { CameraRig } from './cameraRig';

const radians = THREE.MathUtils.degToRad;
const meleeReach = 5.2, meleeCone = Math.cos(radians(34));
const punchableObjects = new Set(['prop','vehicle','tree','column','crate','debris']);
export const LASER_ASSIST_REACH = 85;
const acquireCone = Math.cos(radians(3.8)), keepCone = Math.cos(radians(7));

/** Assistance chooses a direction. The ordinary weapon trace still decides what is hit. */
export class AimAssist {
  laserTarget: EnemyUnit | null = null;
  meleeTarget: EnemyUnit | null = null;
  meleeObject: string | null = null;
  laserCorrection = 0;
  meleeCorrection = 0;
  private readonly previousSpot = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private readonly candidate = new THREE.Vector3();
  private readonly closest = new THREE.Vector3();
  private readonly rayEnd = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();

  constructor(private readonly enemies: EnemySystem, private readonly world: CollisionWorld) {}

  releaseLaser() {
    this.laserTarget = null;
    this.laserCorrection = 0;
  }

  private clearLine(from: THREE.Vector3, point: THREE.Vector3): boolean {
    return this.world.raycastSolid(from,point).distance >= from.distanceTo(point) - .025;
  }

  private bend(from: THREE.Vector3, toward: THREE.Vector3, strength: number, limit: number): number {
    const turn = Math.min(from.angleTo(toward)*strength,radians(limit));
    if (turn > 1e-7) from.applyAxisAngle(this.axis.crossVectors(from,toward).normalize(),turn);
    return THREE.MathUtils.radToDeg(turn);
  }

  melee(origin: THREE.Vector3, forward: THREE.Vector3, preferred: EnemyUnit | null) {
    let bestScore = -Infinity;
    this.meleeCorrection = 0;
    this.meleeTarget = null;
    this.meleeObject = null;
    const giantHit = this.enemies.raycastColossus(origin,forward,meleeReach);
    for (const enemy of this.enemies.enemies) {
      if (!enemy.alive || enemy.isHeld || enemy.position.distanceToSquared(origin) > (meleeReach + enemy.height + enemy.radius) ** 2) continue;
      if (enemy.colossus && giantHit?.enemy === enemy) {
        this.candidate.copy(giantHit.point);
      } else if (enemy.colossus) {
        // At street level the chest is several storeys overhead. A foot is a valid physical target.
        const height = this.direction.subVectors(origin,enemy.position).dot(enemy.up);
        if (height < enemy.height*.42) {
          let bestDistance = Infinity;
          for (const leg of enemy.colossus.legs) {
            leg.getWorldPosition(this.closest);
            this.closest.addScaledVector(enemy.up,this.direction.subVectors(origin,this.closest).dot(enemy.up));
            const d = origin.distanceToSquared(this.closest);
            if (d < bestDistance) { bestDistance=d;this.candidate.copy(this.closest); }
          }
        } else this.candidate.copy(enemyAimPoint(enemy));
      } else this.candidate.copy(enemyAimPoint(enemy));
      const distance = this.direction.subVectors(this.candidate,origin).length();
      if (distance < .04 || distance > meleeReach) continue;
      const alignment = this.direction.multiplyScalar(1/distance).dot(forward);
      if (alignment < meleeCone) continue;
      const score = alignment - .014*distance + (enemy === preferred ? .35 : 0);
      if (score <= bestScore || !this.clearLine(origin,this.candidate)) continue;
      bestScore=score;
      this.meleeTarget=enemy;
      this.desired.copy(this.direction);
    }
    const manualHit=this.world.raycastSolid(origin,this.rayEnd.copy(origin).addScaledVector(forward,meleeReach));
    // Honour a deliberate strike on nearby scenery, even when a robot is just beside it.
    if (manualHit.colliderId && (!this.meleeTarget || (this.desired.dot(forward)<Math.cos(radians(8))
        && manualHit.distance<origin.distanceTo(this.meleeTarget.position)))) {
      this.meleeTarget=null;
      if(manualHit.tag && punchableObjects.has(manualHit.tag)) this.meleeObject=manualHit.colliderId;
      return;
    }
    if (this.meleeTarget) {
      this.meleeCorrection = this.bend(forward,this.desired,.85,16);
    } else {
      this.assistSmallObject(origin,forward);
    }
  }

  private assistSmallObject(origin: THREE.Vector3, forward: THREE.Vector3) {
    let bestScore = -Infinity;
    for (const box of this.world.queryNear(origin.x,origin.y,origin.z,4.7)) {
      if (!box.isSolid || !box.tag || !punchableObjects.has(box.tag)) continue;
      // Aim just inside the nearest outline so a light correction can catch a crate or a trunk at its edge.
      const along=this.direction.subVectors(box.origin,origin).dot(forward);
      if (along<=0) continue;
      this.candidate.copy(origin).addScaledVector(forward,Math.min(along,4.7)).sub(box.origin).applyQuaternion(box.invQuat);
      const clamp = THREE.MathUtils.clamp;
      const padX=Math.min(.13,(box.maxX-box.minX)*.18), padY=Math.min(.13,(box.maxY-box.minY)*.18);
      const padZ=Math.min(.13,(box.maxZ-box.minZ)*.18);
      this.candidate.set(clamp(this.candidate.x,box.minX+padX,box.maxX-padX),
        clamp(this.candidate.y,box.minY+padY,box.maxY-padY),clamp(this.candidate.z,box.minZ+padZ,box.maxZ-padZ));
      this.candidate.applyQuaternion(box.quat).add(box.origin);
      const distance=this.direction.subVectors(this.candidate,origin).length();
      if(distance<.05 || distance>4.7) continue;
      this.direction.multiplyScalar(1/distance);
      const alignment=this.direction.dot(forward), score=alignment-.008*distance;
      if(alignment<Math.cos(radians(21)) || score<=bestScore) continue;
      if(this.world.raycastSolid(origin,this.candidate).colliderId!==box.id) continue;
      bestScore=score;
      this.desired.copy(this.direction);
      this.meleeObject=box.id;
    }
    if(this.meleeObject) this.meleeCorrection=this.bend(forward,this.desired,.85,12);
  }

  laser(rig: CameraRig, eye: THREE.Vector3, view: THREE.Vector3, manualPoint: THREE.Vector3, dt: number) {
    const camera = rig.camera.position, clearRange = camera.distanceTo(manualPoint);
    let winner: EnemyUnit | null = null, bestScore = -Infinity, firstDirect = Infinity;
    for (const enemy of this.enemies.enemies) {
      // Colossi use the actual picked limb. Redirecting to the chest would steal a manual arm shot.
      if (!enemy.alive || enemy.isHeld || enemy.colossus || enemy.position.distanceToSquared(eye) > LASER_ASSIST_REACH**2) continue;
      this.candidate.copy(enemyAimPoint(enemy));
      const length = this.direction.subVectors(this.candidate,camera).length();
      if (length < .1) continue;
      const along = this.direction.dot(view);
      const alignment = along / length;
      if (alignment < (enemy === this.laserTarget ? keepCone : acquireCone)) continue;
      const missSq = Math.max(0,length*length-along*along);
      const radius = enemy.radius+.20;
      const direct = missSq <= radius*radius;
      const entry = direct ? along-Math.sqrt(radius*radius-missSq) : along;
      if (entry > clearRange+.02) continue;
      // A target under the raw reticle wins over a prior assisted target. For overlapping
      // silhouettes keep the front surface, just as the muzzle ray does.
      const score = alignment + (enemy===this.laserTarget ? .006 : 0);
      if (direct ? entry >= firstDirect : firstDirect < Infinity || score <= bestScore) continue;
      if (!this.clearLine(camera,this.candidate) || !this.clearLine(eye,this.candidate)) continue;
      winner=enemy;this.spot.copy(this.candidate);bestScore=score;
      if (direct) firstDirect=entry;
    }
    this.laserCorrection = 0;
    if (!winner) { this.releaseLaser();return; }
    if (winner===this.laserTarget) rig.followTargetMotion(this.previousSpot,this.spot,dt);
    this.laserTarget = winner;
    this.previousSpot.copy(this.spot);
    this.desired.subVectors(this.spot,camera);
    const range=this.desired.length();
    this.desired.multiplyScalar(1/range);
    // Converge from the eyes onto the crosshair plane, even at short over-shoulder ranges.
    this.rayEnd.copy(view);
    this.laserCorrection = this.bend(this.rayEnd,this.desired,.91,3.4);
    manualPoint.copy(camera).addScaledVector(this.rayEnd,range);
  }
}
