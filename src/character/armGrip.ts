import * as THREE from 'three';

/** Two links, ending at the palm marker rather than at the wrist. */
export class ArmGrip {
  private readonly shoulder = new THREE.Vector3();
  private readonly elbow = new THREE.Vector3();
  private readonly hand = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly pole = new THREE.Vector3();
  private readonly bend = new THREE.Vector3();
  private readonly current = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly inverseParent = new THREE.Quaternion();

  solve(upper: THREE.Object3D, lower: THREE.Object3D, palm: THREE.Object3D,
    target: THREE.Vector3, body: THREE.Quaternion, side: number): void {
    upper.getWorldPosition(this.shoulder);
    lower.getWorldPosition(this.elbow);
    palm.getWorldPosition(this.hand);
    const upperLength = this.shoulder.distanceTo(this.elbow);
    const lowerLength = this.elbow.distanceTo(this.hand);
    this.direction.subVectors(target, this.shoulder);
    const distance = this.direction.length();
    if (distance < 0.001 || upperLength < 0.001 || lowerLength < 0.001) return;
    this.direction.divideScalar(distance);
    const reach = THREE.MathUtils.clamp(distance, Math.abs(upperLength - lowerLength) + 0.001,
      upperLength + lowerLength - 0.001);
    const along = (reach * reach + upperLength * upperLength - lowerLength * lowerLength) / (2 * reach);
    const outward = Math.sqrt(Math.max(0, upperLength * upperLength - along * along));
    this.pole.set(side, -0.35, 0.12).applyQuaternion(body);
    this.pole.addScaledVector(this.direction, -this.pole.dot(this.direction)).normalize();
    this.bend.copy(this.shoulder).addScaledVector(this.direction, along).addScaledVector(this.pole, outward);
    this.align(upper, this.current.subVectors(this.elbow, this.shoulder), this.desired.subVectors(this.bend, this.shoulder));

    lower.getWorldPosition(this.elbow);
    palm.getWorldPosition(this.hand);
    this.current.subVectors(this.hand, this.elbow);
    this.desired.copy(this.shoulder).addScaledVector(this.direction, reach).sub(this.elbow);
    this.align(lower, this.current, this.desired);
  }

  private align(joint: THREE.Object3D, current: THREE.Vector3, desired: THREE.Vector3): void {
    joint.parent!.getWorldQuaternion(this.inverseParent).invert();
    this.rotation.setFromUnitVectors(current.applyQuaternion(this.inverseParent).normalize(),
      desired.applyQuaternion(this.inverseParent).normalize());
    joint.quaternion.premultiply(this.rotation).normalize();
  }
}
