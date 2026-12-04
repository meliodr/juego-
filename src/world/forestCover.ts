import * as THREE from 'three';
import { PLANET_RADIUS, latLonToDir } from './planet';
import { getHighwayProfiles } from './roads';

const BUCKET_METERS = 24;

export class GlobePointIndex {
  private readonly buckets = new Map<number, THREE.Vector3[]>();

  private key(x: number, y: number, z: number): number {
    return x + y * 1024 + z * 1048576;
  }

  add(point: THREE.Vector3): void {
    const key = this.key(Math.floor(point.x / BUCKET_METERS), Math.floor(point.y / BUCKET_METERS), Math.floor(point.z / BUCKET_METERS));
    const bucket = this.buckets.get(key);
    if (bucket) bucket.push(point.clone());
    else this.buckets.set(key, [point.clone()]);
  }

  anyWithin(point: THREE.Vector3, range: number): boolean {
    const square = range * range;
    for (let z = Math.floor((point.z - range) / BUCKET_METERS); z <= Math.floor((point.z + range) / BUCKET_METERS); z++) {
      for (let y = Math.floor((point.y - range) / BUCKET_METERS); y <= Math.floor((point.y + range) / BUCKET_METERS); y++) {
        for (let x = Math.floor((point.x - range) / BUCKET_METERS); x <= Math.floor((point.x + range) / BUCKET_METERS); x++) {
          const bucket = this.buckets.get(this.key(x, y, z));
          if (bucket?.some(other => other.distanceToSquared(point) < square)) return true;
        }
      }
    }
    return false;
  }
}

const highwayBufferMeters = 16;

export function forestHighwayClearance(): (direction: THREE.Vector3) => boolean {
  const road = new GlobePointIndex();
  const position = new THREE.Vector3();
  for (const profile of getHighwayProfiles()) for (const station of profile.stations) {
    // Stations are at most about 6 m apart. This buffer includes the full carriageway,
    // plus the verge and room for the widest crown between two consecutive stations.
    road.add(position.copy(station.center).normalize().multiplyScalar(PLANET_RADIUS));
  }
  return direction => !road.anyWithin(position.copy(direction).multiplyScalar(PLANET_RADIUS), highwayBufferMeters);
}

export function forestMoisture(up: THREE.Vector3): number {
  return .7 * Math.sin(up.x * 6 + up.z * 4) * Math.cos(up.y * 5 - up.z * 3)
    + .3 * Math.sin(up.x * 19 + up.y * 10 - up.z * 8);
}

export const namedForests = [
  { id: 'bruma', name: 'Bosque de Bruma', center: latLonToDir(9, 19) },
  { id: 'ladera', name: 'Bosque de la Ladera Verde', center: latLonToDir(14.3, 22.5) },
  { id: 'viento', name: 'Pinar del Viento', center: latLonToDir(19, -52.5) },
] as const;

export const goldenAngle = Math.PI * (3 - Math.sqrt(5));
export interface ForestPlant {
  up: THREE.Vector3;
  elevation: number;
  size: number;
}

export interface ForestPatch {
  id: string;
  name: string;
  center: THREE.Vector3;
  evergreen: boolean;
  trees: Array<ForestPlant & { seedIndex: number }>;
  shrubs: ForestPlant[];
}

export function createForestCover(
  isClear: (up: THREE.Vector3) => boolean,
  existingTrees: GlobePointIndex,
  heightAt: (up: THREE.Vector3) => number,
): ForestPatch[] {
  let seed = 537879;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const position = new THREE.Vector3();
  const slopeProbe = new THREE.Vector3();
  const east = new THREE.Vector3();
  const north = new THREE.Vector3();
  const candidates: Array<{ id: string; name: string; center: THREE.Vector3 }> = [...namedForests];
  const peaks: Array<{ index: number; center: THREE.Vector3; favor: number }> = [];
  for (let index = 0; index < 520; index++) {
    const y = 1 - 2 * (index + .5) / 520;
    if (Math.abs(y) > .77) continue;
    const r = Math.sqrt(1 - y * y), angle = index * goldenAngle;
    const center = new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r);
    const moisture = forestMoisture(center);
    if (moisture < -.18 || !isClear(center)) continue;
    const elevation = heightAt(center);
    if (elevation < 5 || elevation > 127) continue;
    const favor = .72 * moisture + random() * .39 - Math.max(0, elevation - 60) * .004;
    peaks.push({ index, center, favor });
  }
  peaks.sort((a, b) => b.favor - a.favor);
  for (const { index, center } of peaks) {
    if (candidates.length >= 17) break;
    if (candidates.some(patch => patch.center.dot(center) > Math.cos(275 / PLANET_RADIUS))) continue;
    candidates.push({ id: `arboleda_${index}`, name: 'Bosque mixto', center });
  }

  const patches: ForestPatch[] = [];
  for (const { id, name, center } of candidates) {
    const evergreen = id === 'viento' || Math.abs(center.y) > .42;
    const trees: ForestPatch['trees'] = [];
    const shrubs: ForestPlant[] = [];
    const dryLimit = id === 'viento' ? -.82 : -.42;
    const shrubLocations = new GlobePointIndex();
    const newTrees = new GlobePointIndex();
    const side = new THREE.Vector3(0, 1, 0).cross(center).normalize();
    const front = center.clone().cross(side).normalize();
    const seedAngle = random() * Math.PI * 2;
    const span = 104 + random() * 24;
    for (let attempt = 0; attempt < 235 && trees.length < 118; attempt++) {
      const angle = seedAngle + attempt * goldenAngle + (random() - .5) * .24;
      const distance = Math.sqrt((attempt + .5) / 235) * span;
      const lobe = .88 + .15 * Math.sin(3 * angle + seedAngle);
      const dx = Math.cos(angle) * distance * lobe;
      const dz = Math.sin(angle) * distance * lobe * .82;
      const gap = .46 + .31 * Math.sin(dx * .063 + dz * .012) * Math.cos(dz * .049 - .7);
      if (random() > gap + .37) continue;
      position.copy(center).multiplyScalar(PLANET_RADIUS).addScaledVector(side, dx).addScaledVector(front, dz).normalize();
      if (!isClear(position)) continue;
      const elevation = heightAt(position);
      if (elevation < 3.4 || elevation > 156 || forestMoisture(position) < dryLimit) continue;
      const up = position.clone();
      east.copy(side).addScaledVector(up, -side.dot(up)).normalize();
      north.crossVectors(up, east);
      slopeProbe.copy(up).multiplyScalar(PLANET_RADIUS).addScaledVector(east, 4).normalize();
      const riseAcross = Math.abs(heightAt(slopeProbe) - elevation);
      slopeProbe.copy(up).multiplyScalar(PLANET_RADIUS).addScaledVector(north, 4).normalize();
      if (Math.hypot(riseAcross, heightAt(slopeProbe) - elevation) > 1.67) continue;
      position.multiplyScalar(PLANET_RADIUS);
      if (existingTrees.anyWithin(position, 6.9) || newTrees.anyWithin(position, 6.9)) continue;
      newTrees.add(position);
      const age = random();
      const size = age < .25 ? .56 + .32 * random() : .8 + .66 * random();
      trees.push({ up, elevation, size, seedIndex: attempt });

      for (let undergrowth = 0; undergrowth < 2; undergrowth++) {
        const azimuth = random() * Math.PI * 2, radius = 2.7 + random() * 4;
        const shrubUp = up.clone().multiplyScalar(PLANET_RADIUS)
          .addScaledVector(east, Math.cos(azimuth) * radius).addScaledVector(north, Math.sin(azimuth) * radius).normalize();
        if (!isClear(shrubUp)) continue;
        const shrubElevation = heightAt(shrubUp);
        if (shrubElevation < 3.1 || Math.abs(shrubElevation - elevation) > 3.5) continue;
        position.copy(shrubUp).multiplyScalar(PLANET_RADIUS);
        if (shrubLocations.anyWithin(position, 2.7)) continue;
        shrubLocations.add(position);
        shrubs.push({ up: shrubUp, elevation: shrubElevation, size: .65 + random() * 1.05 });
      }
    }
    if (trees.length >= 31) {
      for (const tree of trees) existingTrees.add(position.copy(tree.up).multiplyScalar(PLANET_RADIUS));
      patches.push({ id, name, center, evergreen, trees, shrubs });
    }
  }
  return patches;
}
