import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import * as THREE from 'three';

async function loadScenery(directory) {
  const bundle = await build({
    stdin: { contents: `
      export { WorldLife } from './src/world/worldLife';
      export { CollisionWorld } from './src/world/collision';
      export { PLANET_RADIUS, SEA_LEVEL, getPlanetElevation, dirToLatLon } from './src/world/planet';
      export { getHighwayProfiles } from './src/world/roads';`,
      resolveDir: directory,
      loader: 'ts',
    },
    bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  return mod.exports;
}

const before = await loadScenery(path.resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '../impact-v52-sandbox'));
const after = await loadScenery(process.cwd());
const baseline = new before.WorldLife(new THREE.Scene(), new before.CollisionWorld());
const scene = new THREE.Scene();
const collision = new after.CollisionWorld();
const candidate = new after.WorldLife(scene, collision);
const stats = candidate.debug(), reference = baseline.debug();
const patch = stats.forests.find(stand => stand.id === 'bruma');
assert(stats.trees >= reference.trees * 1.3, 'Se esperaba al menos 30% más de árboles a escala planetaria');
assert(stats.forests.length >= 12 && patch?.trees >= 75 && patch.shrubs >= 100);

const items = new Map(candidate.items.map(item => [item.id, item]));
const missing = baseline.items.filter(item => !items.has(item.id)).length;
const kindChanges = baseline.items.filter(item => items.has(item.id) && items.get(item.id).kind !== item.kind).length;
assert.equal(kindChanges, 0, 'Los IDs de partidas anteriores deben conservar su tipo');
assert(missing < baseline.items.length * .035, 'El relieve invalidó demasiados puntos previos');

const stations = after.getHighwayProfiles().flatMap(profile => profile.stations
  .map(station => station.center.clone().normalize().multiplyScalar(after.PLANET_RADIUS)));
let nearestSq = Infinity, forestPlants = 0;
const point = new THREE.Vector3();
for (const chunk of candidate.chunks) if (chunk.forest) {
  for (const plant of [...chunk.forest.trees, ...chunk.forest.shrubs]) {
    forestPlants++;
    assert(plant.elevation > after.SEA_LEVEL + .75);
    point.copy(plant.up).multiplyScalar(after.PLANET_RADIUS);
    for (const station of stations) nearestSq = Math.min(nearestSq, station.distanceToSquared(point));
  }
}
assert(nearestSq >= 16 ** 2, 'Un árbol o un arbusto invade la reserva de carretera');

const tree = candidate.sample('tree', 'bruma');
assert(tree);
const east = new THREE.Vector3(0, 1, 0).cross(tree.up).normalize();
const start = tree.pos.clone().addScaledVector(east, 4).addScaledVector(tree.up, 1.35);
const movement = east.clone().multiplyScalar(-6);
const highSpeed = movement.clone().setLength(167);
candidate.update(0, start, highSpeed, true);
assert(candidate.debug().activeColliders <= 140);
const collisionBeforeBreak = collision.sweepMove(start, movement, .44, 1.84, undefined, false);
assert.equal(collisionBeforeBreak.hitColliderId, tree.id, 'El tronco debe bloquear la cápsula en la primera actualización');
const chunk = candidate.chunks[tree.chunk];
const canopyMatrix = new THREE.Matrix4();
chunk.crown.getMatrixAt(tree.index, canopyMatrix);
const initialScale = new THREE.Vector3().setFromMatrixScale(canopyMatrix).length();
assert(!candidate.breakOnContact(tree.id, 10, movement), 'Un golpe débil no derriba el tronco');
assert(candidate.breakOnContact(tree.id, 24, movement));
assert(!collision.queryNear(tree.pos.x, tree.pos.y, tree.pos.z, 3).some(box => box.id === tree.id));
// The crown stays attached while the trunk falls, then both instances disappear.
for (let frame = 0; frame < 80; frame++) candidate.update(1 / 60, start, highSpeed);
chunk.crown.getMatrixAt(tree.index, canopyMatrix);
assert.equal(new THREE.Vector3().setFromMatrixScale(canopyMatrix).length(), 0, 'La copa no se debe quedar flotando');
const saved = candidate.getBrokenIds();
assert(saved.includes(tree.id));
candidate.restore(start);
candidate.update(0, start, highSpeed, true);
chunk.crown.getMatrixAt(tree.index, canopyMatrix);
assert.equal(new THREE.Vector3().setFromMatrixScale(canopyMatrix).length(), initialScale);
assert.equal(collision.sweepMove(start, movement, .44, 1.84, undefined, false).hitColliderId, tree.id);
candidate.applySavedBroken(saved);
assert(candidate.getBrokenIds().includes(tree.id));
assert(!collision.queryNear(tree.pos.x, tree.pos.y, tree.pos.z, 3).some(box => box.id === tree.id));
candidate.restore();
candidate.update(0, start, highSpeed, true);
const closeTriangles = (chunk.crown.geometry.index?.count ?? chunk.crown.geometry.getAttribute('position').count) / 3;
const closeBrush = chunk.brush.visible;
const overhead = tree.up.clone().multiplyScalar(tree.pos.length() + 540);
candidate.update(0, overhead, new THREE.Vector3(), true);
const distantTriangles = (chunk.crown.geometry.index?.count ?? chunk.crown.geometry.getAttribute('position').count) / 3;
assert(closeBrush && !chunk.brush.visible && distantTriangles < closeTriangles);
assert.equal(candidate.debug().activeColliders, 0);
const result = {
  trees: { v52: reference.trees, v53: stats.trees, addedInPatches: stats.forests.reduce((sum, stand) => sum + stand.trees, 0) },
  shrubs: stats.forests.reduce((sum, stand) => sum + stand.shrubs, 0),
  patches: stats.forests,
  forestView: candidate.getForestView(),
  forestPlants, roadStationClearanceM: Math.sqrt(nearestSq),
  saveCompatibility: { kept: baseline.items.length - missing, noLongerValid: missing, kindChanges },
  collision: { firstStepBlocked: collisionBeforeBreak.hitColliderId, weakImpactHeld: true,
    broke: true, restored: true, savedBreakRestored: true },
  canopyLOD: { closeTriangles, distantTriangles, closeBrush, distantBrush: chunk.brush.visible },
};
fs.mkdirSync('output/v53', { recursive: true });
if (process.argv.includes('--browser')) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', event => { if (event.type() === 'error') errors.push(event.text()); });
    const enter = async route => {
      await page.goto('http://127.0.0.1:' + (process.env.FOREST_PREVIEW_PORT || '4184') + '/?v53=' + route);
      await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState().screen === 'playing');
      await page.waitForTimeout(500);
    };
    await enter('bosque');
    await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().isGrounded);
    const screenshotStyle = '#ui-root, #fx-canvas, #ui, #hud-root { visibility:hidden!important }';
    await page.screenshot({ path: 'output/v53/forest-ground.png', style: screenshotStyle });
    const walked = await page.evaluate(() => {
      const game = window.__IMPACT_DEMO__;
      const before = game.getState();
      game.pressActionForQa('moveForward', true);
      game.stepDeterministicForQa(80);
      game.pressActionForQa('moveForward', false);
      const after = game.getState();
      return { distanceM: Math.hypot(...after.pos.map((value, i) => value - before.pos[i])),
        grounded: after.isGrounded, hp: [before.heroHp, after.heroHp] };
    });
    assert(walked.distanceM > 3 && walked.grounded, 'El sendero inicial debe permitir caminar');
    assert.equal(walked.hp[0], walked.hp[1]);
    await enter('bosque-aire');
    const flight = await page.evaluate(() => {
      const game = window.__IMPACT_DEMO__;
      return { flying: game.getState().isFlying, altitudeM: game.getState().altitudeM,
        calls: game.getRenderInfo().calls, triangles: game.getRenderInfo().triangles };
    });
    assert(flight.flying && flight.altitudeM > 60);
    await page.screenshot({ path: 'output/v53/forest-air.png', style: screenshotStyle });
    assert.deepEqual(errors, []);
    result.browser = { walked, flight, errors };
    console.log(JSON.stringify(result.browser, null, 2));
  } finally {
    await browser.close();
  }
}
fs.writeFileSync('output/v53/forest.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ trees: result.trees, shrubs: result.shrubs, patches: result.patches.length,
  roadStationClearanceM: result.roadStationClearanceM, compatibility: result.saveCompatibility,
  firstStepBlocked: result.collision.firstStepBlocked, lod: result.canopyLOD, forestView: result.forestView }, null, 2));
