import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import * as THREE from 'three';

const artifact = await build({
  stdin: { contents: `export * from './src/world/roads';
    export { CollisionWorld } from './src/world/collision';
    export { PLANET_RADIUS, getPlanetElevation, getRegionDef, placeOnSphere } from './src/world/planet';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', artifact.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
const { buildHighways, makeHighwayGeometry, CollisionWorld, PLANET_RADIUS, getPlanetElevation, PILOT_HIGHWAY } = mod.exports;
const collision = new CollisionWorld();
const world = new THREE.Group();
const material = new THREE.MeshBasicMaterial();
const roads = buildHighways(world, collision, material, material);
const roadTags = new Set(['road']);

const result = { links: roads.length, samples: 0, profiles: [] };
const centralFrame = mod.exports.getRegionDef('central').frame;
const cityExit = roads.find(road => road.id === 'central_vertice_norte');
for (const z of [-194, -197, -203]) {
  for (const x of [-6, 0, 6]) {
    const point = new THREE.Vector3();
    mod.exports.placeOnSphere(centralFrame, x, .45, z, point);
    const support = collision.getSupportBelow(point, point.clone().normalize(), .25, .7, null, roadTags);
    assert(support.colliderId?.startsWith('hwy_' + cityExit.id), `Salida norte sin carretera en x=${x}, z=${z}`);
  }
}
for (const road of roads) {
  const geometry = makeHighwayGeometry(road);
  const vertices = geometry.getAttribute('position');
  const report = { id: road.id, stations: road.stations.length,
    samples: 0, bridgeTransitions: 0, minimumTerrainClearanceM: Number.POSITIVE_INFINITY,
    maxSupportErrorM: 0, noRoadSupport: 0, largestGrade: 0, maxMeshJointDistanceM: 0, worst: null };
  for (let i = 0; i < road.stations.length - 1; i++) {
    const a = road.stations[i], b = road.stations[i + 1];
    if (a.bridge !== b.bridge) report.bridgeTransitions++;
    report.largestGrade = Math.max(report.largestGrade, Math.abs(a.center.length() - b.center.length()) / (b.distanceM - a.distanceM));
    const alongSteps = Math.ceil((b.distanceM - a.distanceM) / 1.5);
    const leftA = new THREE.Vector3().fromBufferAttribute(vertices, i * 2);
    const rightA = new THREE.Vector3().fromBufferAttribute(vertices, i * 2 + 1);
    const leftB = new THREE.Vector3().fromBufferAttribute(vertices, (i + 1) * 2);
    const rightB = new THREE.Vector3().fromBufferAttribute(vertices, (i + 1) * 2 + 1);
    if (i < road.stations.length - 2) {
      const indices = geometry.index.array;
      const jointBefore = new THREE.Vector3().fromBufferAttribute(vertices, indices[i * 6 + 1]);
      const jointAfter = new THREE.Vector3().fromBufferAttribute(vertices, indices[(i + 1) * 6]);
      report.maxMeshJointDistanceM = Math.max(report.maxMeshJointDistanceM, jointBefore.distanceTo(jointAfter));
    }
    for (let j = 0; j <= alongSteps; j++) {
      const t = j / alongSteps;
      for (const lateral of [0, 0.25, 0.5, 0.75, 1]) {
        const point = lateral + t <= 1 ? leftA.clone().multiplyScalar(1 - lateral - t).addScaledVector(rightA, lateral).addScaledVector(leftB, t)
          : rightB.clone().multiplyScalar(lateral + t - 1).addScaledVector(rightA, 1 - t).addScaledVector(leftB, 1 - lateral);
        const up = point.clone().normalize();
        const ground = PLANET_RADIUS + getPlanetElevation(up);
        const clearance = point.length() - ground;
        report.minimumTerrainClearanceM = Math.min(report.minimumTerrainClearanceM, clearance);
        const checkPoint = point.clone().addScaledVector(up, .28);
        const support = collision.getSupportBelow(checkPoint, up, .065, .24, null, roadTags);
        if (!support.colliderId?.startsWith('hwy_')) report.noRoadSupport++;
        const error = Math.abs(support.radius - point.length());
        if (error > report.maxSupportErrorM) {
          report.maxSupportErrorM = error;
          report.worst = { i, t, lateral, collider: support.colliderId, point: point.toArray() };
        }
        report.samples++;
      }
    }
  }
  result.samples += report.samples;
  result.profiles.push(report);
  geometry.dispose();
}
fs.mkdirSync('output/v49', { recursive: true });
fs.writeFileSync('output/v49/roads.json', JSON.stringify(result, null, 2));
for (const r of result.profiles) console.log(`${r.id}: ${r.samples} muestras, cota mínima ${r.minimumTerrainClearanceM.toFixed(3)}, error ${r.maxSupportErrorM.toFixed(3)}, sin soporte ${r.noRoadSupport}, juntas ${r.maxMeshJointDistanceM.toFixed(3)}, puentes ${r.bridgeTransitions}`);
assert(result.profiles.every(r => r.minimumTerrainClearanceM >= -.02 && r.maxMeshJointDistanceM <= .03 && r.largestGrade <= .131), 'Terreno, juntas o pendiente no pasan');
const pilot = result.profiles.find(road => road.id === PILOT_HIGHWAY);
assert(pilot.maxSupportErrorM <= .05 && pilot.noRoadSupport === 0, 'El piloto tiene muestras sin apoyo o desnivel respecto a la malla visible');

const route = roads.find(road => road.id === PILOT_HIGHWAY);
const traversals = [];
for (const reverse of [false, true]) {
  const stations = reverse ? [...route.stations].reverse() : route.stations;
  for (const mode of [{ name: 'pie', speed: 7, radius: .48, height: 1.85 }, { name: 'cuerpo de vehículo', speed: 16, radius: 1.08, height: 1.65 }]) {
    let feet = stations[0].center.clone().multiplyScalar(1.000001);
    let steps = 0, maxPositionErrorM = 0, lostSupportSteps = 0, solidHits = 0;
    for (let i = 1; i < stations.length; i++) {
      const before = stations[i - 1].center, after = stations[i].center;
      const frameCount = Math.ceil(before.distanceTo(after) / (mode.speed / 60));
      for (let frame = 1; frame <= frameCount; frame++) {
        const target = before.clone().lerp(after, frame / frameCount);
        const displacement = target.clone().sub(feet);
        const hit = collision.sweepMove(feet, displacement, mode.radius, mode.height);
        if (hit.hitSolid) solidHits++;
        feet = hit.position;
        const up = feet.clone().normalize();
        const support = collision.getSupportBelow(feet, up, mode.radius, .12, null, roadTags);
        if (!support.colliderId) lostSupportSteps++;
        maxPositionErrorM = Math.max(maxPositionErrorM, feet.distanceTo(target));
        steps++;
      }
    }
    const traversal = { reverse, mode: mode.name, steps, maxPositionErrorM, lostSupportSteps, solidHits };
    console.log(JSON.stringify(traversal));
    traversals.push(traversal);
  }
}
result.traversals = traversals;
fs.writeFileSync('output/v49/roads.json', JSON.stringify(result, null, 2));
assert(traversals.every(t => t.solidHits === 0 && t.lostSupportSteps === 0 && t.maxPositionErrorM <= .05),
  'Un recorrido barrido del piloto tuvo una interrupción de apoyo o un contacto inesperado');
