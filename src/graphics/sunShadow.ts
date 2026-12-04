import * as THREE from 'three';

/** One directional map with a tighter, texel-aligned view close to the ground. */
export class SunShadow {
  private readonly right = new THREE.Vector3();
  private readonly vertical = new THREE.Vector3();
  private readonly anchor = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly side = new THREE.Vector3(1, 0, 0);
  private halfWidth = 0;

  constructor(private readonly light: THREE.DirectionalLight) {
    const shadow = this.light.shadow;
    shadow.camera.near = 16;
    shadow.camera.far = 790;
    shadow.bias = -0.00010;
    shadow.normalBias = 0.055;
  }

  update(focus: THREE.Vector3, direction: THREE.Vector3, clearance: number, solarElevation: number): void {
    const { shadow } = this.light;
    const camera = shadow.camera;
    const requested = 70 + Math.max(0, Math.min(clearance, 380)) * 0.50;
    // A small dead band keeps hovering at a boundary from flipping resolution each frame.
    if (!this.halfWidth || Math.abs(requested - this.halfWidth) > 10) {
      this.halfWidth = Math.max(70, Math.round(requested / 12) * 12);
      camera.left = camera.bottom = -this.halfWidth;
      camera.right = camera.top = this.halfWidth;
      camera.updateProjectionMatrix();
    }

    const referenceUp = Math.abs(direction.y) < 0.97 ? this.up : this.side;
    camera.up.copy(referenceUp);
    this.right.crossVectors(referenceUp, direction).normalize();
    this.vertical.crossVectors(direction, this.right);
    const texel = this.halfWidth * 2 / shadow.mapSize.x;
    const x = focus.dot(this.right), y = focus.dot(this.vertical);
    this.anchor.copy(focus).addScaledVector(this.right, Math.round(x / texel) * texel - x)
      .addScaledVector(this.vertical, Math.round(y / texel) * texel - y);
    this.light.target.position.copy(this.anchor);
    this.light.position.copy(this.anchor).addScaledVector(direction, 370);

    shadow.intensity = THREE.MathUtils.lerp(0.34, 0.97, THREE.MathUtils.smoothstep(solarElevation, -0.035, 0.28));
    shadow.normalBias = Math.max(0.036, texel * 0.44);
  }

  snapshot() {
    return {
      halfWidth: this.halfWidth,
      texelM: this.halfWidth * 2 / this.light.shadow.mapSize.x,
      strength: this.light.shadow.intensity,
      light: this.light.position.toArray(),
      target: this.light.target.position.toArray(),
      casts: this.light.castShadow,
    };
  }
}
