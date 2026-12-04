import * as THREE from 'three';
import type { SurfaceType } from '../types';
import { getProceduralTextures } from '../graphics/textures';

/** Bounded, reusable ruby pressure beam. Presentation never decides damage. */
export class OpticBlastEffect {
  private readonly group = new THREE.Group();
  private readonly layers: THREE.Mesh[] = [];
  private readonly muzzle: THREE.Sprite;
  private readonly impact: THREE.Sprite;
  private readonly impactRing: THREE.Mesh;
  private readonly pressureRings: THREE.Mesh[] = [];
  private readonly light = new THREE.PointLight(0xff263a, 0, 6, 2);
  private readonly axis = new THREE.Vector3(0, 1, 0);
  private readonly normal = new THREE.Vector3(0, 0, 1);
  private readonly direction = new THREE.Vector3();
  public readonly muzzlePosition = new THREE.Vector3();
  public readonly endPosition = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    // A narrow throat keeps the emission attached to the eyes, even at full power.
    const profile = [[0.26, -0.5], [0.72, -0.45], [0.94, -0.34], [1, 0.3], [0.84, 0.5]];
    const beamShape = new THREE.LatheGeometry(profile.map(([radius, y]) => new THREE.Vector2(radius, y)), 12);
    for (const [color, opacity] of [[0xff1532, 0.05], [0xc70a20, 0.94], [0xff8079, 0.82]] as const) {
      const beam = new THREE.Mesh(beamShape, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, blending: this.layers.length === 1 ? THREE.NormalBlending : THREE.AdditiveBlending,
        depthWrite: false, toneMapped: false,
      }));
      beam.frustumCulled = false;
      beam.renderOrder = 3 + this.layers.length;
      this.layers.push(beam);
      this.group.add(beam);
    }
    const soft = getProceduralTextures().softParticle;
    this.muzzle = new THREE.Sprite(new THREE.SpriteMaterial({
      map: soft, color: 0xff2440, blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, toneMapped: false,
    }));
    this.impact = new THREE.Sprite(new THREE.SpriteMaterial({
      map: soft, color: 0xff6b6b, blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, toneMapped: false,
    }));
    const ringGeo = new THREE.RingGeometry(0.94, 1, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff6b76, transparent: true,
      opacity: 0.16, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false });
    this.impactRing = new THREE.Mesh(ringGeo, ringMat.clone());
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(ringGeo, ringMat.clone());
      this.pressureRings.push(ring);
      this.group.add(ring);
    }
    this.group.add(this.muzzle, this.impact, this.impactRing, this.light);
    this.group.visible = false;
    scene.add(this.group);
  }

  public hide(): void { this.group.visible = false; this.light.intensity = 0; }

  public update(start: THREE.Vector3, end: THREE.Vector3, contact: boolean, power: number, elapsed: number, surface: SurfaceType | null): void {
    this.group.visible = true;
    this.muzzlePosition.copy(start);
    this.endPosition.copy(end);
    this.direction.subVectors(end, start);
    const length = this.direction.length();
    if (length < 0.02) { this.hide(); return; }
    this.direction.multiplyScalar(1 / length);
    const pulse = 1 + Math.sin(elapsed * 32) * 0.035;
    const width = (0.055 + 0.105 * power) * pulse;
    for (let i = 0; i < this.layers.length; i++) {
      const beam = this.layers[i];
      const radius = width * [2.25, 1, 0.32][i];
      beam.position.lerpVectors(start, end, 0.5);
      beam.quaternion.setFromUnitVectors(this.axis, this.direction);
      beam.scale.set(radius, length, radius * 0.58);
    }
    this.muzzle.position.copy(start);
    this.muzzle.scale.set(0.23 + power * 0.2, 0.12 + power * 0.1, 1);
    const impactColor=surface==='water'?0xc6e7ff:surface==='metal'?0xffc85e:surface==='wood'||surface==='grass'?0xff6e31:0xff7a6c;
    this.impact.material.color.setHex(impactColor);
    (this.impactRing.material as THREE.MeshBasicMaterial).color.setHex(impactColor);
    this.light.color.setHex(impactColor);
    this.impact.visible = contact;
    this.impactRing.visible = contact;
    this.impact.position.copy(end).addScaledVector(this.direction, -0.06);
    this.impact.scale.setScalar(0.48 + power * 0.8);
    this.impactRing.position.copy(end).addScaledVector(this.direction, -0.09);
    this.impactRing.quaternion.setFromUnitVectors(this.normal, this.direction);
    this.impactRing.scale.setScalar(0.18 + power * 0.27 + ((elapsed * 3) % 1) * 0.24);
    for (let i = 0; i < this.pressureRings.length; i++) {
      const ring = this.pressureRings[i];
      const t = (elapsed * 2.6 + i / 3) % 1;
      ring.position.copy(start).addScaledVector(this.direction, length * t);
      ring.quaternion.setFromUnitVectors(this.normal, this.direction);
      ring.scale.setScalar(width * (1.3 + t * 1.7));
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.12 * (1 - t);
    }
    this.light.position.copy(end).addScaledVector(this.direction, -0.35);
    this.light.intensity = contact ? 1.8 + power * 1.4 : 0;
  }
}
