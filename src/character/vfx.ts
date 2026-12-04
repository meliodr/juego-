import * as THREE from 'three';
import { getProceduralTextures } from '../graphics/textures';
import { ImpactParticleBatch, dustSprite } from '../graphics/impactParticles';
import { SonicCone } from '../graphics/sonicCone';
import { FrictionSheath } from '../graphics/frictionSheath';
import { ExplosionFlashes } from '../graphics/explosionFlash';
import { GameSettings, HeroId, SurfaceType } from '../types';
import { getUpAt } from '../world/planet';

interface Particle {
  position: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  streak: THREE.Vector3;
  additive: boolean;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  startOpacity: number;
  fadeIn: number;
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
  private readonly freeParticles: Particle[] = [];
  private rings: ShockRing[] = [];
  private maxParticles = 140;
  private readonly normalBatch: ImpactParticleBatch;
  private readonly additiveBatch: ImpactParticleBatch;
  private readonly sheath = new FrictionSheath();
  private readonly sonic = new SonicCone();
  private readonly flatRingGeometry = new THREE.RingGeometry(.96, 1, 48);
  private readonly airRingGeometry = new THREE.RingGeometry(.86, 1, 48);
  private readonly flashes = new ExplosionFlashes(this.group);
  private readonly coneAxis = new THREE.Vector3(0, 0, 1);
  private readonly yAxis = new THREE.Vector3(0, 1, 0);
  private readonly xAxis = new THREE.Vector3(1, 0, 0);
  private readonly up = new THREE.Vector3();
  private readonly east = new THREE.Vector3();
  private readonly north = new THREE.Vector3();
  private readonly radial = new THREE.Vector3();
  private readonly spawn = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private emberCount = 0;

  constructor(scene: THREE.Scene) {
    const softMap = getProceduralTextures().softParticle;
    this.normalBatch = new ImpactParticleBatch(210, false, dustSprite());
    this.additiveBatch = new ImpactParticleBatch(210, true, softMap);
    this.group.add(this.normalBatch.mesh, this.additiveBatch.mesh, this.sheath.mesh, this.sonic.mesh);
    scene.add(this.group);
  }

  public applySettings(settings: GameSettings): void {
    this.maxParticles = settings.particles === 'alta' ? 210 : settings.particles === 'media' ? 140 : 70;
    while (this.particles.length > this.maxParticles) this.freeParticles.push(this.particles.shift()!);
  }

  private orientToSurface(pos: THREE.Vector3): void {
    getUpAt(pos, this.up);
    this.east.crossVectors(Math.abs(this.up.y) > .96 ? this.xAxis : this.yAxis, this.up).normalize();
    this.north.crossVectors(this.up, this.east);
  }

  private tangent(angle: number): THREE.Vector3 {
    return this.radial.copy(this.east).multiplyScalar(Math.cos(angle)).addScaledVector(this.north, Math.sin(angle));
  }

  public emitSurfaceWake(point: THREE.Vector3, heading: THREE.Vector3, surface: SurfaceType, strength: number): void {
    getUpAt(point, this.up);
    const across = this.east.crossVectors(heading, this.up).normalize();
    const water = surface === 'water';
    const color = water ? 0xc5e5ec : surface === 'sand' ? 0xd2b891 : surface === 'grass' ? 0x999974 : 0xb4aba0;
    for (const sign of [-1, 1]) {
      const spread = (.5 + Math.random() * .9) * sign;
      this.spawnParticle({
        pos: this.spawn.copy(point).addScaledVector(across, spread).addScaledVector(this.up, water ? .09 : .18),
        vel: this.velocity.copy(across).multiplyScalar(spread * (2 + 3 * strength))
          .addScaledVector(heading, -1.4).addScaledVector(this.up, (water ? 3.7 : 1.3) * strength),
        life: water ? .52 : .78, startScale: water ? .24 : .50, endScale: water ? 1.5 : 2.8,
        opacity: (.13 + .25 * strength) * (surface === 'asphalt' || surface === 'concrete' ? .55 : 1),
        gravity: water ? -9 : -.8, color,
      });
    }
  }

  private spawnParticle(opts: {
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    color: number;
    life: number;
    startScale: number;
    endScale: number;
    opacity: number;
    fadeIn?: number;
    gravity?: number;
    additive?: boolean;
    streak?: THREE.Vector3;
  }): void {
    const reused = this.particles.length >= this.maxParticles ? this.particles.shift() : this.freeParticles.pop();
    const p = reused ?? {
      position: new THREE.Vector3(), vel: new THREE.Vector3(),
      color: new THREE.Color(), streak: new THREE.Vector3(), additive: false, age: 0, life: 0, startScale: 0,
      endScale: 0, startOpacity: 0, fadeIn: 0, gravity: 0,
    };
    p.position.copy(opts.pos);
    p.vel.copy(opts.vel);
    p.color.setHex(opts.color);
    if (opts.streak) p.streak.copy(opts.streak).multiplyScalar(.04).clampLength(0, 1.65);
    else p.streak.set(0,0,0);
    p.additive = opts.additive ?? false;
    p.age = 0;
    p.life = opts.life;
    p.startScale = opts.startScale;
    p.endScale = opts.endScale;
    p.startOpacity = opts.opacity;
    p.fadeIn = opts.fadeIn ?? 0;
    p.gravity = opts.gravity ?? 0;
    this.particles.push(p);
  }

  public recordFrictionContact(speed: number): void { this.sheath.touch(speed); }

  public emitExplosion(point: THREE.Vector3): void {
    this.flashes.emit(point);
    this.orientToSurface(point);
    this.spawnShockwave(point, 5.9, 0xffbc65, true, .26, .27);
    this.spawnParticle({pos:point,vel:this.velocity.copy(this.up).multiplyScalar(2),
      life:.19,startScale:1.35,endScale:5.4,color:0xffd677,opacity:.96,additive:true});
    const count = this.maxParticles <= 70 ? 7 : this.maxParticles <= 140 ? 16 : 22;
    for (let i=0;i<count;i++) {
      const radial=this.tangent((i+Math.random()*.45)*Math.PI*2/count);
      this.spawn.copy(point).addScaledVector(radial,.2+Math.random()*.45);
      this.velocity.copy(radial).multiplyScalar(3+Math.random()*5).addScaledVector(this.up,2+Math.random()*5);
      this.spawnParticle({pos:this.spawn,vel:this.velocity,color:i%3===0?0xffcb58:0xf66b23,
        life:.24+Math.random()*.16,startScale:.65,endScale:2.5,opacity:.92,additive:true});
      this.velocity.multiplyScalar(1.8);
      this.spawnParticle({pos:this.spawn,vel:this.velocity,streak:this.velocity,color:0xffc987,
        life:.35+Math.random()*.24,startScale:.09,endScale:.025,opacity:1,gravity:-8,additive:true});
      this.velocity.copy(radial).multiplyScalar(1.2+Math.random()*2).addScaledVector(this.up,3+Math.random()*2.8);
      this.spawnParticle({pos:this.spawn,vel:this.velocity,color:i%2===0?0x494341:0x69605c,
        life:1.5+Math.random()*1.1,startScale:.38,endScale:3.8+Math.random()*2,opacity:.58,fadeIn:.21,gravity:1.3});
      if (i % 2 === 0) {
        this.spawn.copy(point).addScaledVector(radial,.8).addScaledVector(this.up,-.28);
        this.velocity.copy(radial).multiplyScalar(8+Math.random()*4).addScaledVector(this.up,.9);
        this.spawnParticle({pos:this.spawn,vel:this.velocity,color:0xb8a893,life:1.1+Math.random()*.65,
          startScale:.6,endScale:3.6,opacity:.42,fadeIn:.07,gravity:.35});
      }
    }
  }

  public updateSonic(dt:number,pos:THREE.Vector3,vel:THREE.Vector3,air:boolean,visible:boolean):boolean {
    return this.sonic.update(dt,pos,vel,air,visible);
  }

  public updateFriction(dt: number, pos: THREE.Vector3, vel: THREE.Vector3, airborne: boolean): void {
    this.sheath.update(dt, pos, vel, airborne);
    const heat = this.sheath.intensity;
    if (heat < .12) {
      this.emberCount = 0;
      return;
    }
    const rate = 7 * THREE.MathUtils.smoothstep(heat, .47, .95) + this.sheath.contactStrength * 55;
    this.emberCount += rate * dt * Math.min(1, this.maxParticles / 140);
    if (this.emberCount < 1) return;
    this.orientToSurface(pos);
    while (this.emberCount >= 1) {
      this.emberCount--;
      const radial = this.tangent(Math.random() * Math.PI * 2);
      this.spawn.copy(pos).addScaledVector(this.up, .65 + Math.random() * .7).addScaledVector(radial, .38);
      this.velocity.copy(vel).multiplyScalar(.21).addScaledVector(radial, 2.5 + Math.random() * 5.5);
      this.spawnParticle({ pos: this.spawn, vel: this.velocity, color: Math.random() < .28 ? 0xffefbb : 0xff8734,
        life: .13 + Math.random() * .15, startScale: .082, endScale: .028, opacity: .98,
        gravity: -6, additive: true, streak: this.velocity });
    }
  }

  public placeFriction(position: THREE.Vector3): void { this.sheath.place(position); }

  public frictionSnapshot() {
    return { sonicCrossings:this.sonic.crossings, cone:this.sonic.mesh.visible, heat: this.sheath.intensity, contact: this.sheath.contactStrength, visible: this.sheath.mesh.visible,
      particles: this.particles.length, limit: this.maxParticles, activeExplosions: this.flashes.active,
      particleDraws: Number(this.normalBatch.mesh.visible) + Number(this.additiveBatch.mesh.visible) };
  }

  public spawnShockwave(pos: THREE.Vector3, maxRadius: number, color: number, flat = true, life = 0.55, opacity = .72): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(flat ? this.flatRingGeometry : this.airRingGeometry, mat);
    mesh.position.copy(pos);
    if (flat) {
      getUpAt(pos, this.up);
      mesh.quaternion.setFromUnitVectors(this.coneAxis, this.up);
      mesh.position.addScaledVector(this.up, .055);
    }
    this.group.add(mesh);
    this.rings.push({
      mesh,
      age: 0,
      life,
      maxScale: maxRadius,
      startOpacity: opacity,
    });
  }

  /** Expressive physical air-ring / emerald burst on takeoff */
  public emitTakeoff(pos: THREE.Vector3, heroId: HeroId): void {
    const ringCol = heroId === 'H02' ? 0x20e39b : 0xe4edf5;
    if (heroId === 'H02') this.spawnShockwave(pos, 4.2, ringCol, true, 0.45);
    this.orientToSurface(pos);
    const count = 14;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const spd = 4 + Math.random() * 5;
      const radial = this.tangent(a);
      this.spawnParticle({
        pos: this.spawn.copy(pos).addScaledVector(radial, .7).addScaledVector(this.up, .15),
        vel: this.velocity.copy(radial).multiplyScalar(spd).addScaledVector(this.up, .6 + Math.random() * 1.3),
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
      // Condensation remains pale behind the warm leading surface.
      if (speedNorm < 0.38) return;
      this.orientToSurface(pos);
      this.radial.copy(vel).normalize();
      this.east.crossVectors(this.radial,this.up);
      if(this.east.lengthSq()<.01) this.east.crossVectors(this.radial,Math.abs(this.radial.y)<.9?this.yAxis:this.xAxis);
      this.east.normalize();
      for (const side of [-1,1]) {
        const spread=side*(.33+speedNorm*.16);
        this.spawn.copy(pos).addScaledVector(this.east,spread).addScaledVector(this.radial,-.8);
        this.velocity.copy(vel).multiplyScalar(.075).addScaledVector(this.east,side*.9);
        this.spawnParticle({pos:this.spawn,vel:this.velocity,streak:this.velocity,color:0xdce8ec,
          life:.28+speedNorm*.21,startScale:.22,endScale:1.25+speedNorm*.65,opacity:.12+speedNorm*.11});
      }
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
    const up = getUpAt(cameraPos, this.up);
    const right = this.east.crossVectors(forward, up).normalize();
    const spawn = this.spawn.copy(cameraPos)
      .addScaledVector(forward, 9 + Math.random() * 14)
      .addScaledVector(right, (Math.random() - 0.5) * 14);
    spawn.addScaledVector(up, (Math.random() - .5) * 8);
    this.spawnParticle({
      pos: spawn,
      vel: this.velocity.copy(forward).multiplyScalar(-5),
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
    if (isWater || heroId === 'H02') this.spawnShockwave(pos, 7.5, ringCol, true, 0.62);
    this.orientToSurface(pos);

    const count = 28;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.2;
      const spd = 6 + Math.random() * 12;
      const radial = this.tangent(a);
      this.spawnParticle({
        pos: this.spawn.copy(pos).addScaledVector(radial, .8).addScaledVector(this.up, .2),
        vel: this.velocity.copy(radial).multiplyScalar(spd)
          .addScaledVector(this.up, isWater ? 5 + Math.random() * 9 : 1.8 + Math.random() * 4),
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
    this.orientToSurface(pos);
    const budget = Math.ceil(count * (this.maxParticles <= 70 ? .65 : this.maxParticles > 140 ? 1.32 : 1));
    for (let i = 0; i < budget; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 8;
      const radial = this.tangent(a);
      const billow = i % 3 === 0;
      this.spawnParticle({
        pos: this.spawn.copy(pos).addScaledVector(radial, Math.random() * .8).addScaledVector(this.up, Math.random() * .7),
        vel: this.velocity.copy(radial).multiplyScalar(spd * (billow ? .38 : 1)).addScaledVector(this.up, billow ? 2.4+Math.random()*2 : .7+Math.random()*2.2),
        color,
        life: (billow ? 1.55 : .72) + Math.random() * .75,
        startScale: billow ? .7 : .42,
        endScale: billow ? 4.6+Math.random()*2 : 2.4+Math.random()*1.3,
        opacity: billow ? .51 : .62,
        fadeIn: billow ? .14 : .045,
        gravity: billow ? .2 : -.8,
      });
    }
  }

  public update(dt: number): void {
    this.flashes.update(dt);
    this.normalBatch.begin();
    this.additiveBatch.begin();
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        this.freeParticles.push(p);
        continue;
      }
      const t = p.age / p.life;
      if (p.gravity) p.vel.addScaledVector(getUpAt(p.position, this.up), p.gravity * dt);
      p.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 1.4));
      const s = THREE.MathUtils.lerp(p.startScale, p.endScale, t);
      const batch = p.additive ? this.additiveBatch : this.normalBatch;
      const fade = p.fadeIn > 0 ? Math.min(1,p.age/p.fadeIn) : 1;
      batch.push(p.position, s, p.color, p.startOpacity * (1 - t) * fade, p.streak);
    }
    this.normalBatch.finish();
    this.additiveBatch.finish();

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      if (r.age >= r.life) {
        this.group.remove(r.mesh);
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
