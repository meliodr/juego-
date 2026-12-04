import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';
import { build } from 'esbuild';
import * as THREE from 'three';

const bundled = await build({ stdin: { contents: `
  export * from './src/world/planet'; export * from './src/world/hydrology';
  export * from './src/world/collision'; export * from './src/world/harborFreighter';
`, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node', format: 'cjs', external: ['three'] });
const module = { exports: {} };
compileFunction(bundled.outputFiles[0].text, ['require','module','exports'])(createRequire(import.meta.url), module, module.exports);
const { PLANET_RADIUS, CollisionWorld, getPlanetElevation, latLonToDir, getWaterDepth, getBodyImmersion, addHarborFreighter } = module.exports;
const world = new CollisionWorld(), up = latLonToDir(-35, -110), atDepth = depth => up.clone().multiplyScalar(PLANET_RADIUS - depth);
const bedDepth = -getPlanetElevation(up);
assert(bedDepth > 95);
const move = (from, to, water = 'seabed') => world.sweepMove(from, to.clone().sub(from), 0.44, 1.84, undefined, false, water);
assert.equal(getBodyImmersion(atDepth(-4)), 0);
assert.equal(getBodyImmersion(atDepth(2)), 1);
assert(Math.abs(getWaterDepth(atDepth(60)) - 60) < 1e-9);
const dive = move(atDepth(-5), atDepth(65)), rise = move(atDepth(65), atDepth(-7));
assert(!dive.hit && !rise.hit && dive.position.distanceTo(atDepth(65)) < 0.001 && rise.position.distanceTo(atDepth(-7)) < 0.001);
const bottom = move(atDepth(bedDepth - 5), atDepth(bedDepth + 3));
assert(bottom.hitGround && bottom.surface === 'sand' && Math.abs(getWaterDepth(bottom.position) - bedDepth) < 0.001);
const walking = move(atDepth(-3), atDepth(5), 'surface');
assert(walking.hitGround && walking.surface === 'water' && walking.position.length() > PLANET_RADIUS - 0.2);
const walkSupport = world.getSupportBelow(atDepth(0), up);
const seabedSupport = world.getSupportBelow(atDepth(60), up, 0.44, 0.72, undefined, undefined, 'seabed');
assert(Math.abs(walkSupport.radius - PLANET_RADIUS) < 0.2);
assert(Math.abs(seabedSupport.radius - (PLANET_RADIUS - bedDepth)) < 1e-5);
assert.equal(world.raycastCamera(atDepth(-3), atDepth(8)), 1);
assert.equal(world.raycastCamera(atDepth(40), atDepth(55)), 1);
assert(world.raycastCamera(atDepth(bedDepth - 4), atDepth(bedDepth + 2)) < 0.8);
assert.equal(world.raycastSolid(atDepth(10), atDepth(18)).colliderId, null);
assert.equal(world.raycastSolid(atDepth(bedDepth - 2), atDepth(bedDepth + 2)).colliderId, 'terrain');

const group = new THREE.Group();
addHarborFreighter({ getRegion: () => ({ group }), addStaticCollider: (_, collider) => world.addOBB(collider) },
  'sur', 36, -112, 0x804d47);
const ship = group.children[0], local = (x,y,z) => new THREE.Vector3(x,y,z).applyQuaternion(ship.quaternion).add(ship.position);
const underside = move(local(6,-6,8), local(6,6,8)), deck = move(local(6,8,8), local(6,1,8));
assert(underside.hitSolid && underside.hitColliderId.startsWith('ship_sur_hull'));
assert(deck.hitGround && deck.hitColliderId.startsWith('ship_sur_hull'));
const shipUp = new THREE.Vector3(0,1,0).applyQuaternion(ship.quaternion);
const keelGap = underside.position.clone().sub(ship.position).dot(shipUp);
assert(Math.abs(keelGap - (-2.6 - 1.84)) < 0.06);
assert(Math.abs(deck.position.clone().sub(ship.position).dot(shipUp) - 3.15) < 0.06);
assert(world.raycastCamera(local(6,-6,8), local(6,0,8)) < 1);
ship.updateMatrixWorld(true);
const keelPixels = new THREE.Raycaster(local(6, -6, 8), shipUp, 0.01, 6).intersectObject(ship.children[0]);
assert(keelPixels.length && Math.abs(keelPixels[0].distance - 3.4) < 0.01, 'la cara exterior de la quilla es visible desde abajo');
const report = { basinDepthM: bedDepth, diverAtM: getWaterDepth(dive.position), diverExitAltitudeM: rise.position.length() - PLANET_RADIUS,
  bottom: bottom.surface, walking: walking.surface, keelContactFeetM: keelGap, deckCollider: deck.hitColliderId };
fs.mkdirSync('output/inmersion', {recursive:true});
fs.writeFileSync('output/inmersion/colision.json', JSON.stringify(report, null, 2));
console.log(report);
