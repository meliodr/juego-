import * as THREE from 'three';
import type { RegionId } from '../types';
import { CollisionWorld } from './collision';
import type { RegionManager } from './regionManager';
import { HIGHWAY_LINKS, PLANET_RADIUS, SEA_LEVEL, getPlanetElevation, getRegionDef, placeOnSphere } from './planet';

const STATION_STEP_M = 6;
const ROAD_HALF_WIDTH_M = 7.5;
const MAX_GRADE = 0.13;
const DECK_CLEARANCE_M = 0.075;
const ROAD_DEPTH_M = 0.34;
export const CENTRAL_AVENUE = { endTileZ: 175, step: 35, depth: 36, width: 20, base: .04, thickness: .14 };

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
const CITIES_WITH_AVENUES = new Set<RegionId>(['costa_ambar', 'altos_de_lumbre', 'villa_olivar', 'nova_austral']);
const GATE_DISTANCE_M = 156;
let profileCache: HighwayProfile[] | null = null;

function offsetDirection(center: THREE.Vector3, side: THREE.Vector3, meters: number): THREE.Vector3 {
  return center.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(side, meters).normalize();
}

function localDirection(regionId: RegionId, x: number, z: number): THREE.Vector3 {
  const frame = getRegionDef(regionId).frame;
  return frame.centerDir.clone().multiplyScalar(PLANET_RADIUS)
    .addScaledVector(frame.right, x).addScaledVector(frame.forward, z).normalize();
}

function centralAvenueEnd() {
  const tile = CENTRAL_AVENUE, origin = new THREE.Vector3(), rotation = new THREE.Quaternion();
  placeOnSphere(getRegionDef('central').frame, 0, tile.base + tile.thickness / 2, -tile.endTileZ, origin, rotation);
  const edge = (x: number) => new THREE.Vector3(x, tile.thickness / 2, -tile.depth / 2).applyQuaternion(rotation).add(origin);
  return { center: edge(0), left: edge(tile.width / 2), right: edge(-tile.width / 2) };
}

// Terminal tiles of the original towns, in the same local coordinates as worldBuilder.
// The offsets are measured from each tile's centre to a clear opening in its edge.
type Junction = { tile: [number, number], offset: [number, number], axis: [number, number], top: number };
const OLD_JUNCTIONS: Record<string, Junction> = {
  archipielago_este_costa_ambar: { tile: [0, 0], offset: [-4, 20], axis: [0, 1], top: .29 },
  puerto_delta_costa_ambar: { tile: [70, 8], offset: [18, 0], axis: [1, 0], top: .46 },
  canon_oeste_altos_de_lumbre: { tile: [0, 0], offset: [0, -20], axis: [0, -1], top: .29 },
  vertice_norte_altos_de_lumbre: { tile: [-70, 0], offset: [-18, 0], axis: [-1, 0], top: .18 },
  canon_oeste_villa_olivar: { tile: [0, 0], offset: [-20, 4], axis: [-1, 0], top: .29 },
  bazar_alba_villa_olivar: { tile: [105, 0], offset: [18, 0], axis: [1, 0], top: .18 },
  estacion_meridiana_nova_austral: { tile: [0, 105], offset: [9, -10], axis: [1, 0], top: .18 },
  canon_oeste_nova_austral: { tile: [0, 0], offset: [-5, 20], axis: [0, 1], top: .29 },
};

function cityGate(id: RegionId, neighborId: RegionId, entering: boolean) {
  const junction = OLD_JUNCTIONS[`${id}_${neighborId}`];
  if (!junction && !CITIES_WITH_AVENUES.has(id)) return undefined;
  const frame = getRegionDef(id).frame, neighbor = getRegionDef(neighborId).centerDir;
  const east = neighbor.dot(frame.right), south = neighbor.dot(frame.forward);
  const axisX = junction ? junction.axis[0] : Math.abs(east) > Math.abs(south) ? Math.sign(east) : 0;
  const axisZ = junction ? junction.axis[1] : axisX === 0 ? Math.sign(south) : 0;
  const side = entering ? -1 : 1;
  const origin = new THREE.Vector3(), rotation = new THREE.Quaternion();
  if (junction) placeOnSphere(frame, junction.tile[0], junction.top, junction.tile[1], origin, rotation);
  const atEdge = (lateral: number) => {
    const x = lateral * side * axisZ, z = -lateral * side * axisX, position = new THREE.Vector3();
    if (junction) return position.set(junction.offset[0] + x, 0, junction.offset[1] + z).applyQuaternion(rotation).add(origin);
    placeOnSphere(frame, GATE_DISTANCE_M * axisX + x, .15, GATE_DISTANCE_M * axisZ + z, position);
    return position;
  };
  return { id, axisX, axisZ, frame, center: atEdge(0), left: atEdge(-ROAD_HALF_WIDTH_M), right: atEdge(ROAD_HALF_WIDTH_M) };
}

/** Approach along the city avenue, then gradually bend onto the great circle. */
function connectGate(points: THREE.Vector3[], gate: NonNullable<ReturnType<typeof cityGate>>): THREE.Vector3[] {
  const result = [gate.center.clone().normalize()];
  const centerScale = PLANET_RADIUS / gate.center.dot(gate.frame.up);
  const entryX = gate.center.dot(gate.frame.right) * centerScale;
  const entryZ = gate.center.dot(gate.frame.forward) * centerScale;
  for (const point of points) {
    const radial = point.dot(gate.frame.up);
    if (radial > .9) {
      const x = PLANET_RADIUS * point.dot(gate.frame.right) / radial;
      const z = PLANET_RADIUS * point.dot(gate.frame.forward) / radial;
      const beyond = (x - entryX) * gate.axisX + (z - entryZ) * gate.axisZ;
      if (beyond < 3) continue;
      if (beyond < 154) {
        const blend = THREE.MathUtils.smoothstep(beyond, 10, 154);
        result.push(localDirection(gate.id, gate.axisX ? x : THREE.MathUtils.lerp(entryX, x, blend),
          gate.axisZ ? z : THREE.MathUtils.lerp(entryZ, z, blend)));
        continue;
      }
    }
    result.push(point);
  }
  return result;
}

function centerline(from: RegionId, to: RegionId, avenueEnd?: THREE.Vector3): THREE.Vector3[] {
  const a = getRegionDef(from), b = getRegionDef(to);
  const spanRad = a.centerDir.angleTo(b.centerDir);
  const arc = (distance: number): THREE.Vector3 => {
    const t = distance / (spanRad * PLANET_RADIUS);
    return a.centerDir.clone().multiplyScalar(Math.sin((1 - t) * spanRad))
      .addScaledVector(b.centerDir, Math.sin(t * spanRad)).normalize();
  };
  const length = spanRad * PLANET_RADIUS;
  const pilot = `${from}_${to}` === PILOT_HIGHWAY;
  const joinedAvenues = CITIES_WITH_AVENUES.has(from) || CITIES_WITH_AVENUES.has(to);
  const start = joinedAvenues ? 0 : Math.min(length * 0.29, pilot ? 192 : a.isCity ? 156 : 36);
  const end = joinedAvenues ? length : length - Math.min(length * 0.29, pilot ? 66 : b.isCity ? 156 : 36);
  const steps = Math.max(3, Math.ceil((end - start) / (pilot ? 32 : STATION_STEP_M)));
  const points = Array.from({ length: steps + 1 }, (_, i) => arc(THREE.MathUtils.lerp(start, end, i / steps)));
  if (avenueEnd) {
    const frame = a.frame;
    const localZ = (p: THREE.Vector3) => PLANET_RADIUS * p.dot(frame.forward) / p.dot(frame.up);
    const endZ = localZ(avenueEnd);
    const result = [avenueEnd.clone().normalize()];
    for (const point of points) {
      if (point.dot(frame.up) > .9) {
        const z = localZ(point), beyond = endZ - z;
        if (beyond < 3) continue;
        if (beyond < 84) {
          const x = PLANET_RADIUS * point.dot(frame.right) / point.dot(frame.up);
          result.push(localDirection(from, x * THREE.MathUtils.smoothstep(beyond, 0, 84), z));
          continue;
        }
      }
      result.push(point);
    }
    return result;
  }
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
  const approach = from === 'central' && to === 'vertice_norte' ? centralAvenueEnd() : undefined;
  const fromGate = cityGate(from, to, false), toGate = cityGate(to, from, true);
  let directions = centerline(from, to, approach?.center);
  if (fromGate) directions = connectGate(directions, fromGate);
  if (toGate) directions = connectGate(directions.reverse(), toGate).reverse();
  const startEdge = approach ?? fromGate, endIndex = directions.length - 1;
  const rights = directions.map((up, i) => up.clone().cross(
    directions[Math.min(i + 1, directions.length - 1)].clone().sub(directions[Math.max(i - 1, 0)])
  ).normalize());
  const distances = [0];
  for (let i = 1; i < directions.length; i++) {
    distances.push(distances[i - 1] + directions[i].angleTo(directions[i - 1]) * PLANET_RADIUS);
  }
  const widths = distances.map(distance => approach
    ? THREE.MathUtils.lerp(CENTRAL_AVENUE.width / 2, ROAD_HALF_WIDTH_M, THREE.MathUtils.smoothstep(distance, 0, 42))
    : ROAD_HALF_WIDTH_M);
  const crossSlopeFloor: number[] = [];
  const groundSamples: number[] = [];
  for (let i = 0; i < directions.length; i++) {
    const direction = directions[i], side = rights[i];
    groundSamples.push(getPlanetElevation(direction));
    let required = SEA_LEVEL + 2.8;
    for (let lane = -6; lane <= 6; lane++) {
      const cross = offsetDirection(direction, side, lane * widths[i] / 6);
      required = Math.max(required, getPlanetElevation(cross) + DECK_CLEARANCE_M);
    }
    crossSlopeFloor.push(required);
  }
  if (startEdge) crossSlopeFloor[0] = startEdge.center.length() - PLANET_RADIUS;
  if (toGate) crossSlopeFloor[endIndex] = toGate.center.length() - PLANET_RADIUS;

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
      const width = THREE.MathUtils.lerp(widths[i], widths[i + 1], t);
      for (let lane = -6; lane <= 6; lane++) {
        const cross = offsetDirection(probe, side, lane * width / 6);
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
    const edge = i === 0 ? startEdge : i === endIndex ? toGate : undefined;
    const packedVertex = (point: THREE.Vector3): THREE.Vector3 => point.set(Math.fround(point.x), Math.fround(point.y), Math.fround(point.z));
    return {
      center: edge?.center ?? center,
      left: packedVertex(edge?.left ?? center.clone().addScaledVector(rights[i], -widths[i])),
      right: packedVertex(edge?.right ?? center.clone().addScaledVector(rights[i], widths[i])),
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
  return makeRoadCell(`hwy_${profile.id}_${i}`, a.left, a.right, b.left, b.right);
}

/** Use precisely the same two triangles for pedestrian/vehicle support and the rendered pavement. */
export function makeRoadCell(id: string, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
  const forward = c.clone().sub(a).add(d).sub(b).normalize();
  const right = b.clone().sub(a).add(d).sub(c).normalize();
  const normal = forward.clone().cross(right).normalize();
  right.crossVectors(normal, forward).normalize();
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, normal, forward));
  const roadTop = [a,b,c,d] as const;
  const origin = a.clone().add(b).add(c).add(d).multiplyScalar(.25);
  const inverse = quat.clone().invert();
  const bounds = new THREE.Box3();
  for (const point of roadTop) bounds.expandByPoint(point.clone().sub(origin).applyQuaternion(inverse));
  bounds.min.y -= ROAD_DEPTH_M;
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3()).applyQuaternion(quat).add(origin);
  return CollisionWorld.makeOrientedBox({ id, center, quat,
    hx: size.x * 0.5 + 0.035, hy: size.y * 0.5, hz: size.z * 0.5 + 0.02, roadTop, roadThickness: ROAD_DEPTH_M,
    surface: 'asphalt', isSolid: true, isClimbableRoof: true, tag: 'road' });
}

/** Raise adjoining vertices together where a hillcrest crosses the interior of a paved quad. */
export function clearTerrainUnderPaving(a:THREE.Vector3,b:THREE.Vector3,c:THREE.Vector3,d:THREE.Vector3,minimum=.12) {
  const probe=new THREE.Vector3(),nx=Math.ceil(a.distanceTo(b)/.7),nz=Math.ceil(a.distanceTo(c)/.7);
  let lift=0;
  for(let ix=0;ix<=nx;ix++)for(let iz=0;iz<=nz;iz++) {
    const u=ix/nx,t=iz/nz;
    if(u+t<=1)probe.copy(a).multiplyScalar(1-u-t).addScaledVector(b,u).addScaledVector(c,t);
    else probe.copy(d).multiplyScalar(u+t-1).addScaledVector(b,1-t).addScaledVector(c,1-u);
    const radius=probe.length();
    lift=Math.max(lift,PLANET_RADIUS+getPlanetElevation(probe.normalize())+minimum-radius);
  }
  if(lift>0)for(const p of [a,b,c,d]) p.setLength(p.length()+lift);
}

/** Grade municipal pavement against the terrain while preserving its original lane-marking UVs. */
export function groundedStreetTile(regions:RegionManager, regionId:RegionId,id:string, x:number,z:number,width:number,depth:number,yaw:number,
    top:number,mat:THREE.Material) {
  const region=regions.getRegion(regionId), nx=Math.ceil(width/3.5), nz=Math.ceil(depth/3.5);
  const geometry=new THREE.PlaneGeometry(width,depth,nx,nz);
  const attr=geometry.attributes.position, pts:THREE.Vector3[]=[];
  for(let i=0;i<attr.count;i++) {
    const p=new THREE.Vector3();
    const dx=attr.getX(i),dz=-attr.getY(i);
    placeOnSphere(region.def.frame,x+dx*Math.cos(yaw)+dz*Math.sin(yaw),top,z+dz*Math.cos(yaw)-dx*Math.sin(yaw),p);
    attr.setXYZ(i,p.x,p.y,p.z);pts.push(p);
  }
  if(regionId==='cumbre_alta') {
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++) {
      const k=j*(nx+1)+i;
      clearTerrainUnderPaving(pts[k],pts[k+1],pts[k+nx+1],pts[k+nx+2],.20);
    }
    pts.forEach((p,i)=>attr.setXYZ(i,p.x,p.y,p.z));
  }
  for(let j=0;j<nz;j++) for(let i=0;i<nx;i++) {
    const k=j*(nx+1)+i;
    regions.addStaticCollider(regionId,makeRoadCell(k===0?id:id+'_celda_'+k,
      pts[k],pts[k+1],pts[k+nx+1],pts[k+nx+2]));
  }
  geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,mat);mesh.receiveShadow=true;region.group.add(mesh);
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
