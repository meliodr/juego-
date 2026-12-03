import * as THREE from 'three';
import { getProceduralTextures } from '../graphics/textures';
import { GameSettings, HeroId, SurfaceType } from '../types';

interface Particle {
  mesh: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  startOpacity: number;
  gravity: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  maxScale: number;
  startOpacity: number;
}

export class VfxManager {
  private readonly group = new THREE.Group();
  private particles: Particle[] = [];
  private rings: ShockRing[] = [];
  private maxParticles = 140;
  private texSoft: THREE.Texture;

  constructor(scene: THREE.Scene) {
    this.texSoft = getProceduralTextures().softParticle;
    scene.add(this.group);
  }

  public applySettings(settings: GameSettings): void {
    this.maxParticles = settings.particles === 'alta' ? 210 : settings.particles === 'media' ? 140 : 70;
  }

  private spawnParticle(opts: {
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    color: number;
    life: number;
    startScale: number;
    endScale: number;
    opacity: number;
    gravity?: number;
    additive?: boolean;
  }): void {
    if (this.particles.length >= this.maxParticles) {
      const oldest = this.particles.shift();
      if (oldest) {
        this.group.remove(oldest.mesh);
        oldest.mesh.material.dispose();
      }
    }
    const mat = new THREE.SpriteMaterial({
      map: this.texSoft,
      color: opts.color,
      transparent: true,
      opacity: opts.opacity,
      depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(opts.pos);
    sp.scale.setScalar(opts.startScale);
    this.group.add(sp);
    this.particles.push({
      mesh: sp,
      vel: opts.vel.clone(),
      age: 0,
      life: opts.life,
      startScale: opts.startScale,
      endScale: opts.endScale,
      startOpacity: opts.opacity,
      gravity: opts.gravity ?? 0,
    });
  }

  public spawnShockwave(pos: THREE.Vector3, maxRadius: number, color: number, flat = true, life = 0.55): void {
    const geo = new THREE.RingGeometry(0.68, 1.0, 36);
    if (flat) geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    if (flat) mesh.position.y += 0.12;
    this.group.add(mesh);
    this.rings.push({
      mesh,
      age: 0,
      life,
      maxScale: maxRadius,
      startOpacity: 0.72,
    });
  }

  /** Expressive physical air-ring / emerald burst on takeoff */
  public emitTakeoff(pos: THREE.Vector3, heroId: HeroId): void {
    const ringCol = heroId === 'H02' ? 0x20e39b : 0xe4edf5;
    this.spawnShockwave(pos, 4.2, ringCol, true, 0.45);
    const count = 14;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const spd = 4 + Math.random() * 5;
      this.spawnParticle({
        pos: new THREE.Vector3(pos.x + Math.cos(a) * 0.7, pos.y + 0.3, pos.z + Math.sin(a) * 0.7),
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.2 + Math.random() * 2.2, Math.sin(a) * spd),
        color: heroId === 'H02' ? 0x2be6a2 : 0xd4cdc2,
        life: 0.55 + Math.random() * 0.25,
        startScale: 0.9,
        endScale: 3.1,
        opacity: heroId === 'H02' ? 0.55 : 0.42,
        additive: heroId === 'H02',
      });
    }
  }

  /** Subtle high-speed condensation vapor (H01) or delicate emerald energy filaments (H02) */
  public emitFlightTrail(pos: THREE.Vector3, vel: THREE.Vector3, heroId: HeroId, speedNorm: number): void {
    if (heroId === 'H01') {
      // Only subtle physical air condensation at higher speeds (NO fire/engines!)
      if (speedNorm < 0.38) return;
      const jitter = new THREE.Vector3(
        (Math.random() - 0.5) * 0.9,
        (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * 0.9
      );
      this.spawnParticle({
        pos: pos.clone().add(jitter),
        vel: vel.clone().multiplyScalar(-0.04),
        color: 0xeef5fc,
        life: 0.34,
        startScale: 0.45 + speedNorm * 0.55,
        endScale: 2.2 + speedNorm * 1.4,
        opacity: 0.14 + speedNorm * 0.16,
      });
    } else {
      // H02 elegant thin emerald filaments in flight maneuvers
      if (speedNorm < 0.12 && Math.random() > 0.35) return;
      const jitter = new THREE.Vector3(
        (Math.random() - 0.5) * 0.75,
        (Math.random() - 0.5) * 0.75,
        (Math.random() - 0.5) * 0.75
      );
      this.spawnParticle({
        pos: pos.clone().add(jitter),
        vel: vel.clone().multiplyScalar(-0.06),
        color: 0x1ee398,
        life: 0.36,
        startScale: 0.35,
        endScale: 1.15,
        opacity: 0.38,
        additive: true,
      });
    }
  }

  /** Cloud wisps rushing past when flying through a cloud layer */
  public emitCloudWisp(cameraPos: THREE.Vector3, forward: THREE.Vector3, density: number): void {
    if (density < 0.15 || Math.random() > density * 0.55) return;
    const right = new THREE.Vector3(-forward.z, 0, forward.x).normalize();
    const spawn = cameraPos
      .clone()
      .addScaledVector(forward, 9 + Math.random() * 14)
      .addScaledVector(right, (Math.random() - 0.5) * 14);
    spawn.y += (Math.random() - 0.5) * 8;
    this.spawnParticle({
      pos: spawn,
      vel: forward.clone().multiplyScalar(-5),
      color: 0xf4f8fc,
      life: 0.7,
      startScale: 4.5,
      endScale: 9.5,
      opacity: 0.24 * density,
    });
  }

  /** 7-meter Impact Landing shockwave adapted to dry ground vs water surface */
  public emitImpactLanding(pos: THREE.Vector3, surface: SurfaceType, heroId: HeroId): void {
    const isWater = surface === 'water';
    const ringCol = isWater ? 0xb5eef5 : heroId === 'H02' ? 0x20e39b : 0xdfd8cc;
    this.spawnShockwave(pos, 7.5, ringCol, true, 0.62);
    this.spawnShockwave(pos, 4.4, 0xffffff, true, 0.38);

    const count = 28;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.2;
      const spd = 6 + Math.random() * 12;
      this.spawnParticle({
        pos: new THREE.Vector3(pos.x + Math.cos(a) * 0.8, pos.y + 0.35, pos.z + Math.sin(a) * 0.8),
        vel: new THREE.Vector3(
          Math.cos(a) * spd,
          isWater ? 5 + Math.random() * 9 : 2.5 + Math.random() * 6.5,
          Math.sin(a) * spd
        ),
        color: isWater ? 0xdcf7fc : surface === 'sand' ? 0xdacba8 : 0xb5aba0,
        life: 0.75 + Math.random() * 0.55,
        startScale: 1.1 + Math.random() * 0.7,
        endScale: 4.4 + Math.random() * 2.2,
        opacity: isWater ? 0.62 : 0.52,
        gravity: isWater ? -15 : -5.5,
      });
    }
  }

  /** Dust burst when breakable wall shatters or heavy prop impacts */
  public emitDustBurst(pos: THREE.Vector3, count = 18, color = 0xc2b8ab): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 8;
      this.spawnParticle({
        pos: pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 2, (Math.random() - 0.5) * 2)),
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.5 + Math.random() * 5, Math.sin(a) * spd),
        color,
        life: 0.7 + Math.random() * 0.5,
        startScale: 1.0,
        endScale: 4.2,
        opacity: 0.55,
        gravity: -4,
      });
    }
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.group.remove(p.mesh);
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      const t = p.age / p.life;
      p.vel.y += p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 1.4));
      const s = THREE.MathUtils.lerp(p.startScale, p.endScale, t);
      p.mesh.scale.setScalar(s);
      p.mesh.material.opacity = p.startOpacity * (1 - t);
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      if (r.age >= r.life) {
        this.group.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const t = r.age / r.life;
      const ease = 1 - Math.pow(1 - t, 3);
      r.mesh.scale.setScalar(0.5 + ease * r.maxScale);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = r.startOpacity * (1 - t);
    }
  }
}
