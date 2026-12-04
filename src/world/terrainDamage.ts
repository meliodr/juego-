import { MathUtils, Vector3 } from 'three';
import { PLANET_RADIUS, canExcavateTerrain, getPlanetElevation, getUndamagedElevation } from './planet';

export const MAX_CRATERS = 16;
export const MAX_TUNNELS = 5;
export interface Crater {
  up: Vector3;
  east: Vector3;
  north: Vector3;
  center: Vector3;
  radius: number;
  depth: number;
  phase?: number;
}
export interface Tunnel {
  up: Vector3;
  forward: Vector3;
  normal: Vector3;
  baseRadius: number;
  slope: number;
  start: number;
  end: number;
  radius: number;
  midpoint: Vector3;
  reach: number;
}
export interface TerrainDamageSave {
  craters: { up: number[]; radius: number; depth: number; phase?: number }[];
  tunnels: { up: number[]; forward: number[]; baseRadius: number; slope: number; start: number; end: number; radius: number }[];
}

function makeCrater(up: Vector3, center: Vector3, radius: number, depth: number, phase?: number): Crater {
  const east = new Vector3(0, 1, 0);
  if (Math.abs(up.y) > 0.9) east.set(1, 0, 0);
  east.cross(up).normalize();
  return { up, center, radius, depth, phase, east, north: new Vector3().crossVectors(up, east) };
}

export function craterEdge(angle: number): number {
  return 1 + 0.068 * Math.sin(3 * angle + 0.84) + 0.051 * Math.sin(5 * angle - 0.8) + 0.024 * Math.cos(9 * angle + 0.23);
}

// Width and height follow the actual fracture along the bore. Physics, mesh and the surface cut share this profile.
export function boreWidth(along: number): number { return 1 + 0.11 * Math.sin(along * 0.29 + 0.7) + 0.045 * Math.cos(along * 0.84); }
export function boreOffset(along: number): number { return 0.09 * Math.sin(along * 0.32) + 0.045 * Math.sin(along * 0.84); }
export function boreHeight(along: number, side: number): number {
  return 1 + 0.10 * Math.sin(along * 0.38 - 0.9) + 0.09 * Math.sin(5.4 * side + along * 0.39);
}
export function boreLift(along: number, side: number): number {
  return 0.07 * Math.cos(along * 0.32 + 1.8) + 0.13 * side * Math.sin(along * 0.28 + 1);
}

export function tunnelAxis(t: Tunnel, along: number, out: Vector3): Vector3 {
  const angle = along / t.baseRadius;
  return out.copy(t.up).multiplyScalar(Math.cos(angle)).addScaledVector(t.forward, Math.sin(angle));
}

function makeTunnel(up: Vector3, forward: Vector3, baseRadius: number, slope: number, start: number, end: number, radius: number): Tunnel {
  const tunnel = { up, forward, normal: new Vector3().crossVectors(up, forward).normalize(), baseRadius,
    slope, start, end, radius, midpoint: new Vector3(), reach: (end - start) * Math.hypot(1, slope) / 2 + radius + 5 };
  const mid = (start + end) / 2;
  tunnelAxis(tunnel, mid, tunnel.midpoint).multiplyScalar(baseRadius + slope * mid);
  return tunnel;
}

const numberIn = (value: unknown, lo: number, hi: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi;
function readUnit(value: unknown): Vector3 | null {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(n => numberIn(n, -1.001, 1.001))) return null;
  const v = new Vector3().fromArray(value);
  return Math.abs(v.lengthSq() - 1) < 0.002 ? v.normalize() : null;
}
function addBounded<T>(list: T[], item: T, limit: number, distance: (old: T) => number): void {
  if (list.length >= limit) {
    let farthest = 0;
    for (let i = 1; i < list.length; i++) if (distance(list[i]) > distance(list[farthest])) farthest = i;
    list.splice(farthest, 1);
  }
  list.push(item);
}

class TerrainDamage {
  onExcavation?: (crater: Crater, speed: number) => void;
  private craters: Crater[] = [];
  private tunnels: Tunnel[] = [];
  private onChange?: (craters: Crater[], tunnels: Tunnel[]) => void;
  private readonly probe = new Vector3();
  private readonly radial = new Vector3();
  // Reused by physics, callers consume it before making another query.
  private readonly section = { floor: 0, ceiling: 0 };

  bindRenderer(onChange: (craters: Crater[], tunnels: Tunnel[]) => void): void { this.onChange = onChange; this.sync(); }
  getStats() { return { craters: this.craters.length, tunnels: this.tunnels.length }; }

  displacement(up: Vector3): number {
    let bowl = 0, rim = 0;
    for (const c of this.craters) {
      const raw = up.distanceToSquared(c.up) * c.center.lengthSq() / (c.radius * c.radius);
      if (raw > 1.32) continue;
      const angle = Math.atan2(up.dot(c.north), up.dot(c.east)) + (c.phase ?? 0);
      const d2 = raw / craterEdge(angle) ** 2;
      if (d2 >= 1) continue;
      const d = Math.sqrt(d2);
      if (c.phase === undefined) {
        // Preserve the floor of excavations in existing saves.
        if (d < .82) bowl = Math.min(bowl, -c.depth * (1 - d2 / (.82 * .82)) ** 2);
        if (d > .64) rim = Math.max(rim, c.depth * (.17 + .05 * Math.sin(angle * 5 + 1)) * Math.sin(Math.PI * (d - .64) / .36) ** 2);
      } else {
        // A compacted floor, a slumped wall and a bank of displaced earth.
        const shelf = .47 + .065 * Math.sin(angle * 3 + c.phase);
        const floor = 1 - .72 * MathUtils.smoothstep(d, .10, shelf) - .28 * MathUtils.smoothstep(d, shelf + .01, .82);
        bowl = Math.min(bowl, -c.depth * Math.max(0, floor));
        if (d > .62) rim = Math.max(rim, c.depth * (.19 + .065 * Math.sin(angle * 5 + 1))
          * Math.sin(Math.PI * (d - .62) / .38) ** 2);
      }
    }
    return bowl + rim;
  }

  /** Natural radial ground contact only. Landing on roofs, roads and the ocean leaves their support intact. */
  openCrater(position: Vector3, descentSpeed: number): boolean {
    if (descentSpeed < 21) return false;
    const up = this.radial.copy(position).normalize();
    const height = getPlanetElevation(up);
    if (height < 4 || Math.abs(position.length() - PLANET_RADIUS - height) > 0.48 || !canExcavateTerrain(up)) return false;
    const power = MathUtils.clamp((descentSpeed - 21) / 95, 0, 1);
    const radius = 4 + 12.5 * Math.sqrt(power), depth = Math.min(height - .8, .95 + 6.15 * power);
    const center = up.clone().multiplyScalar(PLANET_RADIUS + getUndamagedElevation(up));
    const old = this.craters.find(c => center.distanceToSquared(c.center) < (0.42 * c.radius) ** 2);
    const phase = Math.atan2(Math.sin(center.x * .79 + center.z), Math.cos(center.y * .53 + center.x));
    const crater = old ?? makeCrater(up.clone(), center, radius, depth, phase);
    if (old) {
      old.phase ??= phase;
      old.radius = Math.min(22, Math.max(old.radius, radius) + .55 + .9 * power);
      old.depth = Math.min(old.center.length() - PLANET_RADIUS - .8, 9.5, Math.max(old.depth, depth) + .38 + .62 * power);
    } else addBounded(this.craters, crater, MAX_CRATERS, c => c.center.distanceToSquared(center));
    this.sync();
    this.onExcavation?.(crater, descentSpeed);
    return true;
  }

  /** An actual substep has struck the hillside. Trace the bore until it emerges into daylight. */
  tryBore(feet: Vector3, delta: Vector3, velocity: Vector3): boolean {
    const speed = velocity.length();
    if (speed < 52) return false;
    const next = this.probe.copy(feet).add(delta);
    const up = this.radial.copy(next).normalize();
    const surface = PLANET_RADIUS + getPlanetElevation(up);
    if (next.length() > surface + 0.03 || surface < PLANET_RADIUS + 27 || !canExcavateTerrain(up)) return false;
    if (this.tunnelSection(next, up, 0.2)) return false;
    const radialSpeed = velocity.dot(up);
    if (Math.abs(radialSpeed) > 0.34 * speed) return false;
    const forward = velocity.clone().addScaledVector(up, -radialSpeed);
    const slope = radialSpeed / forward.length();
    const baseRadius = feet.length() + 1;
    const radius = MathUtils.clamp(4.6 + speed * 0.018, 5.5, 8.3);
    const t = makeTunnel(up.clone(), forward.normalize(), baseRadius, slope, 0, 0, radius);
    const dir = new Vector3();
    const clearance = (along: number) => {
      tunnelAxis(t, along, dir);
      return baseRadius + slope * along - PLANET_RADIUS - getPlanetElevation(dir);
    };
    let start = -4;
    while (start > -152 && clearance(start) < radius + 2) start -= 4;
    if (clearance(start) < radius + 2) return false;
    let end = 4, deepest = 0;
    for (; end <= 620; end += 4) {
      const gap = clearance(end);
      if (gap > radius + 2) break;
      if (baseRadius + slope * end - radius <= PLANET_RADIUS + 1 || !canExcavateTerrain(dir)) return false;
      deepest = Math.max(deepest, -gap);
    }
    if (end > 620 || deepest < 2 || end < 12) return false;
    const bore = makeTunnel(t.up, t.forward, baseRadius, slope, start, end, radius);
    addBounded(this.tunnels, bore, MAX_TUNNELS, old => old.midpoint.distanceToSquared(bore.midpoint));
    this.sync();
    return true;
  }

  /** Radial intersection of a curved tunnel at this point, valid only near its interior. */
  tunnelSection(point: Vector3, up: Vector3, tolerance: number, inset = 0): { floor: number; ceiling: number } | null {
    let found = false;
    for (const t of this.tunnels) {
      if (point.distanceToSquared(t.midpoint) > (t.reach + tolerance) ** 2) continue;
      const side = up.dot(t.normal) * t.baseRadius, radius = t.radius - inset;
      if (Math.abs(side) >= radius * 1.31) continue;
      const along = Math.atan2(up.dot(t.forward), up.dot(t.up)) * t.baseRadius;
      if (along < t.start || along > t.end) continue;
      const lateral = (side - t.radius * boreOffset(along)) / (radius * boreWidth(along));
      if (Math.abs(lateral) >= 1) continue;
      const half = Math.sqrt(1 - lateral * lateral) * radius * boreHeight(along, lateral);
      const center = t.baseRadius + t.slope * along + t.radius * boreLift(along, lateral);
      const r = point.length();
      if (r < center - half - tolerance || r > center + half + tolerance) continue;
      this.section.floor = found ? Math.min(this.section.floor, center - half) : center - half;
      this.section.ceiling = found ? Math.max(this.section.ceiling, center + half) : center + half;
      found = true;
    }
    return found ? this.section : null;
  }

  capture(): TerrainDamageSave {
    return {
      craters: this.craters.map(c => ({ up: c.up.toArray(), radius: c.radius, depth: c.depth, phase: c.phase })),
      tunnels: this.tunnels.map(t => ({ up: t.up.toArray(), forward: t.forward.toArray(), baseRadius: t.baseRadius,
        slope: t.slope, start: t.start, end: t.end, radius: t.radius })),
    };
  }

  restore(data: unknown): void {
    this.craters = [];
    this.tunnels = [];
    const saved = data as Partial<TerrainDamageSave> | null;
    if (Array.isArray(saved?.craters)) for (const c of saved.craters.slice(0, MAX_CRATERS)) {
      const up = readUnit(c?.up);
      if (!up || !numberIn(c.radius, 3, 22) || !numberIn(c.depth, 0.1, 9.5) || !canExcavateTerrain(up)) continue;
      const elev = getUndamagedElevation(up);
      if (elev - c.depth <= 0) continue;
      const phase = numberIn(c.phase, -Math.PI, Math.PI) ? c.phase : undefined;
      this.craters.push(makeCrater(up, up.clone().multiplyScalar(PLANET_RADIUS + elev), c.radius, c.depth, phase));
    }
    if (Array.isArray(saved?.tunnels)) for (const t of saved.tunnels.slice(0, MAX_TUNNELS)) {
      const up = readUnit(t?.up), forward = readUnit(t?.forward);
      if (!up || !forward || Math.abs(up.dot(forward)) > 0.001 || !numberIn(t.baseRadius, PLANET_RADIUS + 15, PLANET_RADIUS + 260)
        || !numberIn(t.slope, -0.38, 0.38) || !numberIn(t.start, -152, -4) || !numberIn(t.end, 12, 620)
        || !numberIn(t.radius, 5.5, 8.3) || !canExcavateTerrain(up)) continue;
      this.tunnels.push(makeTunnel(up, forward, t.baseRadius, t.slope, t.start, t.end, t.radius));
    }
    this.sync();
  }

  clear(near?: Vector3): void {
    this.craters = near ? this.craters.filter(c => c.center.distanceTo(near) > 330) : [];
    this.tunnels = near ? this.tunnels.filter(t => t.midpoint.distanceTo(near) > 330 + t.reach) : [];
    this.sync();
  }

  private sync(): void {
    this.onChange?.(this.craters, this.tunnels);
  }
}

export const terrainDamage = new TerrainDamage();
