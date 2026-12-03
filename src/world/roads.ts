import * as THREE from 'three';
import type { RegionId } from '../types';
import { CollisionWorld } from './collision';
import { HIGHWAY_LINKS, PLANET_RADIUS, SEA_LEVEL, getPlanetElevation, getRegionDef } from './planet';

const STATION_STEP_M = 6;
const ROAD_HALF_WIDTH_M = 7.5;
const MAX_GRADE = 0.13;
const DECK_CLEARANCE_M = 0.075;
const ROAD_DEPTH_M = 0.34;

export interface HighwayStation {
  center: THREE.Vector3;
  left: THREE.Vector3;
  right: THREE.Vector3;
  distanceM: number;
  bridge: boolean;
}

export interface HighwayProfile {
  id: string;
  from: RegionId;
  to: RegionId;
  stations: HighwayStation[];
  navigationNodes?: string[];
}

export const PILOT_HIGHWAY = 'cumbre_alta_canon_oeste';
let profileCache: HighwayProfile[] | null = null;

function offsetDirection(center: THREE.Vector3, side: THREE.Vector3, meters: number): THREE.Vector3 {
  return center.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(side, meters).normalize();
}

function localDirection(regionId: RegionId, x: number, z: number): THREE.Vector3 {
  const frame = getRegionDef(regionId).frame;
  return frame.centerDir.clone().multiplyScalar(PLANET_RADIUS)
    .addScaledVector(frame.right, x).addScaledVector(frame.forward, z).normalize();
}

function centerline(from: RegionId, to: RegionId): THREE.Vector3[] {
  const a = getRegionDef(from), b = getRegionDef(to);
  const spanRad = a.centerDir.angleTo(b.centerDir);
  const arc = (distance: number): THREE.Vector3 => {
    const t = distance / (spanRad * PLANET_RADIUS);
    return a.centerDir.clone().multiplyScalar(Math.sin((1 - t) * spanRad))
      .addScaledVector(b.centerDir, Math.sin(t * spanRad)).normalize();
  };
  const length = spanRad * PLANET_RADIUS;
  const pilot = `${from}_${to}` === PILOT_HIGHWAY;
  const start = Math.min(length * 0.29, pilot ? 192 : a.isCity ? 156 : 36);
  const end = length - Math.min(length * 0.29, pilot ? 66 : b.isCity ? 156 : 36);
  const steps = Math.max(3, Math.ceil((end - start) / (pilot ? 32 : STATION_STEP_M)));
  const points = Array.from({ length: steps + 1 }, (_, i) => arc(THREE.MathUtils.lerp(start, end, i / steps)));
  if (!pilot) return points;

  // The approach meets Cumbre Alta's asphalt before bending west beyond the houses.
  // At Cañón Oeste it enters the existing plaza from the clear eastern side.
  points.unshift(localDirection(from, 0, -104), localDirection(from, 0, -120),
    localDirection(from, -51, -132), localDirection(from, -115, -103));
  points.push(localDirection(to, 32, 6), localDirection(to, 12, 6));
  const path = new THREE.CatmullRomCurve3(points.map(point => point.multiplyScalar(PLANET_RADIUS)), false, 'centripetal');
  path.arcLengthDivisions = Math.ceil(path.getLength() / 1.2);
  return path.getSpacedPoints(Math.ceil(path.getLength() / STATION_STEP_M)).map(point => point.normalize());
}

function buildProfile(from: RegionId, to: RegionId): HighwayProfile {
  const directions = centerline(from, to);
  const rights = directions.map((up, i) => up.clone().cross(
    directions[Math.min(i + 1, directions.length - 1)].clone().sub(directions[Math.max(i - 1, 0)])
  ).normalize());
  const distances = [0];
  for (let i = 1; i < directions.length; i++) {
    distances.push(distances[i - 1] + directions[i].angleTo(directions[i - 1]) * PLANET_RADIUS);
  }
  const crossSlopeFloor: number[] = [];
  const groundSamples: number[] = [];
  for (let i = 0; i < directions.length; i++) {
    const direction = directions[i], side = rights[i];
    groundSamples.push(getPlanetElevation(direction));
    let required = SEA_LEVEL + 2.8;
    for (let lane = -6; lane <= 6; lane++) {
      const cross = offsetDirection(direction, side, lane * ROAD_HALF_WIDTH_M / 6);
      required = Math.max(required, getPlanetElevation(cross) + DECK_CLEARANCE_M);
    }
    crossSlopeFloor.push(required);
  }

  // Mid-strip checks catch terrain vertices between stations and across either lane.
  // Raising adjacent stations before limiting slope keeps the deck above the terrain.
  for (let i = 0; i < directions.length - 1; i++) {
    const a = directions[i], b = directions[i + 1];
    const alongCount = Math.ceil((distances[i + 1] - distances[i]) / 0.65);
    const probe = new THREE.Vector3(), side = new THREE.Vector3();
    let correction = 0;
    for (let k = 1; k < alongCount; k++) {
      const t = k / alongCount;
      probe.lerpVectors(a, b, t).normalize();
      side.lerpVectors(rights[i], rights[i + 1], t).normalize();
      const predicted = THREE.MathUtils.lerp(crossSlopeFloor[i], crossSlopeFloor[i + 1], t);
      for (let lane = -6; lane <= 6; lane++) {
        const cross = offsetDirection(probe, side, lane * ROAD_HALF_WIDTH_M / 6);
        correction = Math.max(correction, getPlanetElevation(cross) + DECK_CLEARANCE_M - predicted);
      }
    }
    crossSlopeFloor[i] += correction;
    crossSlopeFloor[i + 1] += correction;
  }
  for (let i = 1; i < directions.length; i++) {
    crossSlopeFloor[i] = Math.max(crossSlopeFloor[i], crossSlopeFloor[i - 1] - (distances[i] - distances[i - 1]) * MAX_GRADE);
  }
  for (let i = directions.length - 2; i >= 0; i--) {
    crossSlopeFloor[i] = Math.max(crossSlopeFloor[i], crossSlopeFloor[i + 1] - (distances[i + 1] - distances[i]) * MAX_GRADE);
  }

  const stations = directions.map((up, i) => {
    const center = up.clone().multiplyScalar(PLANET_RADIUS + crossSlopeFloor[i]);
    const packedVertex = (point: THREE.Vector3): THREE.Vector3 => point.set(Math.fround(point.x), Math.fround(point.y), Math.fround(point.z));
    return {
      center,
      left: packedVertex(center.clone().addScaledVector(rights[i], -ROAD_HALF_WIDTH_M)),
      right: packedVertex(center.clone().addScaledVector(rights[i], ROAD_HALF_WIDTH_M)),
      distanceM: distances[i],
      bridge: groundSamples[i] < SEA_LEVEL + 0.4 || crossSlopeFloor[i] - groundSamples[i] > 2.4,
    };
  });
  return { id: `${from}_${to}`, from, to, stations };
}

export function getHighwayProfiles(): HighwayProfile[] {
  profileCache ??= HIGHWAY_LINKS.map(([from, to]) => buildProfile(from, to));
  return profileCache;
}

export function makeHighwayGeometry(profile: HighwayProfile): THREE.BufferGeometry {
  const position: number[] = [], uv: number[] = [], index: number[] = [];
  for (const station of profile.stations) {
    position.push(...station.left.toArray(), ...station.right.toArray());
    uv.push(0, station.distanceM / 28, 1, station.distanceM / 28);
  }
  for (let i = 0; i < profile.stations.length - 1; i++) {
    const left = i * 2, right = left + 1;
    index.push(left, left + 2, right, left + 2, right + 2, right);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function makeHighwayCollider(profile: HighwayProfile, i: number) {
  const a = profile.stations[i], b = profile.stations[i + 1];
  const forward = b.center.clone().sub(a.center).normalize();
  const right = a.right.clone().sub(a.left).add(b.right.clone().sub(b.left)).normalize();
  const normal = forward.clone().cross(right).normalize();
  right.crossVectors(normal, forward).normalize();
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, normal, forward));
  const origin = a.center.clone().lerp(b.center, 0.5);
  const roadTop = [a.left, a.right, b.left, b.right] as const;
  const inverse = quat.clone().invert();
  const bounds = new THREE.Box3();
  for (const point of roadTop) bounds.expandByPoint(point.clone().sub(origin).applyQuaternion(inverse));
  bounds.min.y -= ROAD_DEPTH_M;
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3()).applyQuaternion(quat).add(origin);
  return CollisionWorld.makeOrientedBox({ id: `hwy_${profile.id}_${i}`, center, quat,
    hx: size.x * 0.5 + 0.035, hy: size.y * 0.5, hz: size.z * 0.5 + 0.02, roadTop, roadThickness: ROAD_DEPTH_M,
    surface: 'asphalt', isSolid: true, isClimbableRoof: true, tag: 'road' });
}

export function buildHighways(group: THREE.Group, collision: CollisionWorld,
  asphalt: THREE.Material, concrete: THREE.Material): HighwayProfile[] {
  const profiles = getHighwayProfiles();
  for (const profile of profiles) {
    const road = new THREE.Mesh(makeHighwayGeometry(profile), asphalt);
    road.name = `Carretera ${profile.id}`;
    road.receiveShadow = true;
    group.add(road);
    const sides: number[] = [];
    const pierPositions: { position: THREE.Vector3; length: number }[] = [];
    for (let i = 0; i < profile.stations.length - 1; i++) {
      const a = profile.stations[i], b = profile.stations[i + 1];
      collision.addOBB(makeHighwayCollider(profile, i));
      for (const edge of ['left', 'right'] as const) {
        const lowEdge = (station: HighwayStation): THREE.Vector3 => {
          const top = station[edge], up = top.clone().normalize();
          const ground = PLANET_RADIUS + getPlanetElevation(up) - 0.08;
          return up.multiplyScalar(station.bridge ? top.length() - ROAD_DEPTH_M : Math.min(ground, top.length() - ROAD_DEPTH_M));
        };
        const lowA = lowEdge(a), lowB = lowEdge(b);
        const face = [a[edge], lowA, b[edge], lowA, lowB, b[edge]];
        if (edge === 'right') face.reverse();
        for (const vertex of face) sides.push(...vertex.toArray());
      }
      if (a.bridge && i % 7 === 0) {
        const up = a.center.clone().normalize();
        const lower = PLANET_RADIUS + getPlanetElevation(up) - .2;
        // The pier stops under both edges of a sloped slab.
        const upper = a.center.length() - ROAD_DEPTH_M - MAX_GRADE * 1.3;
        if (upper - lower > 1) pierPositions.push({ position: up.multiplyScalar((upper + lower) / 2), length: upper - lower });
      }
    }
    const skirt = new THREE.BufferGeometry();
    skirt.setAttribute('position', new THREE.Float32BufferAttribute(sides, 3));
    skirt.computeVertexNormals();
    group.add(new THREE.Mesh(skirt, concrete));
    if (pierPositions.length > 0) {
      const pierMaterial = concrete;
      const piers = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 1, 2.6), pierMaterial, pierPositions.length);
      const transform = new THREE.Object3D();
      for (const [i, pier] of pierPositions.entries()) {
        transform.position.copy(pier.position);
        transform.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pier.position.clone().normalize());
        transform.scale.set(1, pier.length, 1);
        transform.updateMatrix();
        piers.setMatrixAt(i, transform.matrix);
        collision.addOBB(CollisionWorld.makeOrientedBox({ id: `hwy_pier_${profile.id}_${i}`,
          center: pier.position, quat: transform.quaternion, hx: 1.3, hy: pier.length * .5, hz: 1.3,
          surface: 'concrete', isSolid: true, tag: 'building' }));
      }
      group.add(piers);
    }
  }
  return profiles;
}
