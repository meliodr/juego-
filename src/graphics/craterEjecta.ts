import * as T from 'three';
import type { Crater } from '../world/terrainDamage';
import { getPlanetElevation, PLANET_RADIUS } from '../world/planet';

interface Fragment {
  position: T.Vector3;
  velocity: T.Vector3;
  scale: T.Vector3;
  rotation: T.Euler;
  spin: number;
  life: number;
  floor: number;
  nextProbe: number;
  settled: boolean;
}

export class CraterEjecta {
  private readonly mesh = new T.InstancedMesh(new T.DodecahedronGeometry(1),
    new T.MeshStandardMaterial({ color: 0x83786a, roughness: .91, flatShading: true }), 96);
  private readonly shards: Fragment[] = [];
  private readonly obj = new T.Object3D();
  private readonly up = new T.Vector3();
  private bounces = 0;

  constructor(scene: T.Scene) {
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(this.mesh);
  }

  burst(c: Crater, speed: number): void {
    const power = T.MathUtils.clamp((speed - 21) / 95, 0, 1);
    const count = 14 + Math.round(power * 30);
    this.shards.splice(0, Math.max(0, this.shards.length + count - this.mesh.instanceMatrix.count));
    for (let i = 0; i < count; i++) {
      const a = (i + Math.random()) * Math.PI * 2 / count;
      const out = c.east.clone().multiplyScalar(Math.cos(a)).addScaledVector(c.north, Math.sin(a));
      const dir = c.center.clone().addScaledVector(out, c.radius * (.24 + .58*Math.random())).normalize();
      const size = .08 + (.22 + .32 * power)*Math.random() ** 1.6;
      const floor = PLANET_RADIUS + getPlanetElevation(dir);
      const v = out.multiplyScalar(1.2 + (2.8 + power*6) * Math.random());
      v.addScaledVector(dir, 3 + 5 * power + Math.random() * 6);
      this.shards.push({ position: dir.multiplyScalar(floor + size), velocity: v, floor, nextProbe: 0,
        scale: new T.Vector3(size*1.3, size*.76, size), rotation: new T.Euler(a, a*2, a*.8),
        spin: 1.6 + 5*Math.random(), life: 8 + 5*Math.random(), settled: false });
    }
  }

  update(dt: number): void {
    if (!this.shards.length) { this.mesh.count = 0; return; }
    let count = 0;
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const f = this.shards[i];
      f.life -= dt;
      if (f.life <= 0) { this.shards.splice(i, 1); continue; }
      if (!f.settled) {
        const up = this.up.copy(f.position).normalize();
        f.velocity.addScaledVector(up, -18 * dt);
        f.position.addScaledVector(f.velocity, dt);
        f.rotation.x += f.spin * dt; f.rotation.z += .6 * f.spin * dt;
        f.nextProbe -= dt;
        if (f.nextProbe <= 0) {
          up.copy(f.position).normalize();
          f.floor = PLANET_RADIUS + getPlanetElevation(up) + f.scale.y;
          f.nextProbe = .085;
        }
        const radial = f.velocity.dot(up);
        if (radial < 0 && f.position.lengthSq() < f.floor*f.floor) {
          f.position.copy(up).multiplyScalar(f.floor);
          f.velocity.addScaledVector(up, -radial).multiplyScalar(.53).addScaledVector(up, -radial*.31);
          f.spin *= .46;
          f.settled = f.velocity.lengthSq() < 1;
          this.bounces++;
        }
      }
      this.obj.position.copy(f.position);
      this.obj.rotation.copy(f.rotation);
      this.obj.scale.copy(f.scale).multiplyScalar(Math.min(1, f.life * 3.5));
      this.obj.updateMatrix();
      this.mesh.setMatrixAt(count++, this.obj.matrix);
    }
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear(): void { this.shards.length = this.mesh.count = this.bounces = 0; }
  stats() { return { airborneAndSettled: this.shards.length, bounces: this.bounces }; }
}
