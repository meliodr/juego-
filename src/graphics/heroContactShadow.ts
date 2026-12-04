import * as THREE from 'three';
import type { CollisionWorld } from '../world/collision';

/** Short-range ambient occlusion around the feet, including streets shaded by towers. */
export class HeroContactShadow {
  private readonly shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly normal = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();

  constructor(scene: THREE.Scene) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const falloff = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
    falloff.addColorStop(0, 'rgba(15,20,28,.61)');
    falloff.addColorStop(.37, 'rgba(15,20,28,.36)');
    falloff.addColorStop(.73, 'rgba(15,20,28,.10)');
    falloff.addColorStop(1, 'rgba(15,20,28,0)');
    ctx.fillStyle = falloff;
    ctx.fillRect(0, 0, 64, 64);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({
      map: texture, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 1.22), material);
    this.shadow.visible = false;
    scene.add(this.shadow);
  }

  update(hero: THREE.Object3D, collision: CollisionWorld, grounded: boolean): void {
    this.shadow.visible = false;
    if (!grounded) return;
    const up = this.normal.copy(hero.position).normalize();
    const support = collision.getSupportBelow(hero.position, up, 0, .14);
    const gap = hero.position.length() - support.radius;
    if (gap > .30 || gap < -.14 || support.surface === 'water') return;
    const surface = support.colliderId && collision.getBoxById(support.colliderId);
    if (surface) this.normal.set(0, 1, 0).applyQuaternion(surface.quat);
    this.forward.set(0, 0, 1).applyQuaternion(hero.quaternion);
    this.side.crossVectors(this.forward, this.normal).normalize();
    this.forward.crossVectors(this.normal, this.side);
    this.shadow.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.side, this.forward, this.normal));
    this.shadow.position.copy(support.point).addScaledVector(this.normal, .014);
    this.shadow.material.opacity = 1 - THREE.MathUtils.smoothstep(gap, .06, .30);
    this.shadow.visible = true;
  }
}
