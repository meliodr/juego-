import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { Quaternion, Scene, Vector3 } from 'three';

const compiled = await build({
  stdin: {
    contents: [
      "export { CollisionWorld } from './src/world/collision';",
      "export { VehicleSystem } from './src/gameplay/vehicles';",
      "export { getPlanetElevation, PLANET_RADIUS } from './src/world/planet';",
    ].join('\n'),
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['three'],
  write: false,
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
  createRequire(import.meta.url), mod, mod.exports,
);
const { CollisionWorld, VehicleSystem, getPlanetElevation, PLANET_RADIUS } = mod.exports;
const up = new Vector3(0, 1, 0);
const rotation = new Quaternion();
const northAltitude = PLANET_RADIUS + Math.max(0.5, getPlanetElevation(up));
const altitude = northAltitude + 35;
const results = {};

function addBox(world, id, tag, center, half, roadTop) {
  world.addOBB(CollisionWorld.makeOrientedBox({
    id, center, tag, surface: 'concrete', isSolid: true, quat: rotation,
    hx: half.x, hy: half.y, hz: half.z, roadTop, roadThickness: roadTop ? 0.34 : undefined,
  }));
}

results.camera = {};
for (const tag of ['crate', 'vehicle', 'building', 'npc']) {
  const world = new CollisionWorld();
  addBox(world, tag, tag, new Vector3(0, altitude, 0), new Vector3(1, 1, 1));
  const from = new Vector3(0, altitude, -3);
  const to = new Vector3(0, altitude, 3);
  const fraction = world.raycastCamera(from, to);
  assert(fraction > 0.2 && fraction < 1 / 3, `Camera crossed ${tag}: ${fraction}`);
  assert.equal(world.raycastCamera(from, to, 0.46, undefined, undefined, undefined, undefined, 0.3, tag), 1);
  const near = world.raycastCamera(new Vector3(0, altitude, -1.55), to);
  assert(near * 4.55 < 0.24, `Camera ignored a close barrier: ${near}`);
  results.camera[tag] = { fraction, near };
}

const wallWorld = new CollisionWorld();
addBox(wallWorld, 'thin', 'wall', new Vector3(0, altitude + 1.5, 0), new Vector3(0.055, 3, 6));
const start = new Vector3(-4, altitude, 0);
const distance = new Vector3(8, 0, 0);
const sweep = wallWorld.sweepMove(start, distance, 0.44, 1.84, undefined, false);
assert.equal(sweep.firstSolid?.colliderId, 'thin');
assert(sweep.firstSolid.normal.x < -0.99);
assert(sweep.firstSolid.fraction > 0.41 && sweep.firstSolid.fraction < 0.49);
assert(sweep.position.x < -0.49);
const slide = wallWorld.sweepMove(new Vector3(-0.54, altitude, -3), new Vector3(0.4, 0, 4), 0.44, 1.84);
assert.equal(slide.firstSolid?.colliderId, 'thin');
assert(slide.position.z > 0.8 && slide.position.x < -0.49);
results.capsule = {
  fraction: sweep.firstSolid.fraction, wallNormal: sweep.firstSolid.normal.toArray(), slideEnd: slide.position.toArray(),
};

const broadside = new Quaternion().setFromAxisAngle(up, Math.PI / 2);
const half = new Vector3(0.95, 0.9, 2.5);
const bodyStart = start.clone().addScaledVector(up, 1.5);
const bodyHit = wallWorld.sweepOrientedBody(bodyStart, distance, half, broadside, broadside);
assert.equal(bodyHit.hitColliderId, 'thin');
assert(bodyHit.hitSolid && bodyHit.position.x < -2.54 && bodyHit.position.x > -2.61);
const rotationStart = new Vector3(-1.3, altitude + 1.5, 0);
const rotationHit = wallWorld.sweepOrientedBody(rotationStart, new Vector3(), half, rotation, broadside);
assert.equal(rotationHit.rotated, false);
assert(rotationHit.position.distanceTo(rotationStart) < 1e-6);
const landingWorld = new CollisionWorld();
addBox(landingWorld, 'deck', 'road', new Vector3(0, altitude - 0.25, 0), new Vector3(10, 0.25, 3));
const landingStart = new Vector3(-4, altitude + half.y + 0.01, 0);
const landing = landingWorld.sweepOrientedBody(landingStart, new Vector3(8, -0.25, 0), half, rotation, rotation);
assert(landing.hitGround);
assert(landing.position.x > 3.99, `A deck consumed the body’s horizontal displacement: ${landing.position.x}`);
addBox(landingWorld, 'deck-wall', 'wall', new Vector3(2.5, altitude + 1, 0), new Vector3(0.06, 1, 3));
const floorAndWall = landingWorld.sweepOrientedBody(landingStart, new Vector3(8, -0.25, 0), half, rotation, rotation);
assert(floorAndWall.hitGround && floorAndWall.hitSolid);
assert.equal(floorAndWall.hitColliderId, 'deck-wall');
results.body = { stoppedCenterX: bodyHit.position.x, blockedRotation: !rotationHit.rotated, afterLandingX: landing.position.x };

const bridgeWorld = new CollisionWorld();
const deck = northAltitude + 7;
const roadTop = [
  new Vector3(-12, deck, -4), new Vector3(-12, deck, 4),
  new Vector3(14, deck, -4), new Vector3(14, deck, 4),
];
addBox(bridgeWorld, 'bridge', 'road', new Vector3(1, deck - 0.17, 0), new Vector3(13, 0.17, 4), roadTop);
addBox(bridgeWorld, 'underpass', 'building', new Vector3(-3, deck - 2.4, 0), new Vector3(0.6, 0.85, 3));
addBox(bridgeWorld, 'blocker', 'wall', new Vector3(9, deck + 1, 0), new Vector3(0.05, 1.1, 3));
const vehicles = new VehicleSystem(new Scene(), bridgeWorld, {}, {});
const startNode = new Vector3(-8, deck + 0.04, 0);
vehicles.addWorldRoadNode('start', 'cumbre_alta', 'cumbre_alta', startNode);
vehicles.addWorldRoadNode('end', 'cumbre_alta', 'cumbre_alta', new Vector3(13, deck + 0.04, 0));
vehicles.connectRoad('start', 'end', true);
const traffic = vehicles.spawnVehicleWorld({
  id: 'bridge-test', label: 'Vehicle on bridge', cityId: 'cumbre_alta', variant: 'suv',
  pos: startNode, forward: new Vector3(1, 0, 0), colorHex: 0x3d7393,
  mode: 'traffic', startNodeId: 'start', cruiseSpeed: 8,
});
let maxDeckError = 0;
for (let i = 0; i < 180; i++) {
  vehicles.update(1 / 60, new Vector3(-3, deck + 2, 15));
  maxDeckError = Math.max(maxDeckError, Math.abs(traffic.position.y - traffic.halfHeight - deck));
}
assert(maxDeckError < 0.045, `Vehicle left its elevated support: ${maxDeckError}`);
assert(traffic.position.x > 0, `Vehicle stopped for an obstacle on a different layer: ${traffic.position.x}`);
assert(traffic.position.x + traffic.halfLength < 8.96, `Vehicle penetrated the active lane blocker: ${traffic.position.x}`);
assert(traffic.currentTrafficSpeed < 0.15);
results.elevatedTraffic = { supportHeightM: 7, maxDeckErrorM: maxDeckError, stoppedCenterX: traffic.position.x };

mkdirSync('output/v49', { recursive: true });
writeFileSync('output/v49/physics-components.json', JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results));
