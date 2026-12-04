import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import * as THREE from 'three';

async function scenery(directory) {
  const source = await build({
    stdin: { contents: "export { WorldLife } from './src/world/worldLife'; export { CollisionWorld } from './src/world/collision';", resolveDir: directory },
    bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', source.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  return new mod.exports.WorldLife(new THREE.Scene(), new mod.exports.CollisionWorld());
}

const base = await scenery(path.resolve(process.argv[2] ?? '../impact-mundo-ampliado'));
const current = await scenery(process.cwd());
const forest = current.chunks.find(c => c.forest?.id === 'bruma').trees;
const route = forest.slice(0, 32).map(tree => tree.pos.clone().addScaledVector(tree.up, 5));
const velocity = new THREE.Vector3(48, 0, 0);

// Count distance tests on actual tree and rock positions in the same forced
// streaming updates. This includes the work of sorting the nearby candidates.
function measure(world) {
  let tests = 0;
  for (const item of world.items) item.pos.distanceToSquared = function(other) {
    tests++;
    return THREE.Vector3.prototype.distanceToSquared.call(this, other);
  };
  const activeSets = [];
  for (const point of route) {
    world.update(.2, point, velocity, true);
    activeSets.push([...world.active.keys()].sort());
  }
  for (const item of world.items) delete item.pos.distanceToSquared;
  return { tests, activeSets };
}

const before = measure(base), after = measure(current);
assert.deepEqual(after.activeSets, before.activeSets);
assert(after.tests < before.tests * .7);

// Aim one tree at a neighbour inside the sweep of its falling trunk.
let tree, neighbour;
for (const first of forest) {
  neighbour = forest.find(other => other !== first && first.pos.distanceTo(other.pos) < first.height * .95
    && Math.abs(other.pos.clone().sub(first.pos).dot(first.up)) < 1.1);
  if (neighbour) { tree = first; break; }
}
assert(tree && neighbour);
const direction = neighbour.pos.clone().sub(tree.pos).normalize();
const at = tree.pos.clone().addScaledVector(tree.up, 2);
current.update(0, at, velocity, true);
assert.equal(current.breakOnContact(tree.id, 80, direction), true);
assert(!current.active.has(tree.id));
const chunk = current.chunks[tree.chunk];
const transform = new THREE.Matrix4();
current.update(.33, at, velocity);
chunk.trunk.getMatrixAt(tree.index, transform);
assert(transform.determinant() > .01 && !transform.equals(tree.bodyMatrix));
for (let i = 0; i < 150; i++) current.update(1 / 60, at, velocity);
assert(neighbour.broken && current.getBrokenIds().length === 2);
assert.equal(current.fallingTrees.length, 0);
const saved = current.getBrokenIds();
current.restore(at);
current.applySavedBroken(saved);
chunk.trunk.getMatrixAt(tree.index, transform);
assert.equal(transform.determinant(), 0);
current.restore(at);
current.update(0, at, velocity, true);
assert(current.active.has(tree.id) && current.active.has(neighbour.id));

// Resetting during the animation must not hide a freshly restored tree.
current.breakOnContact(tree.id, 80, direction);
current.update(.23, at, velocity);
current.restore(at);
current.update(2, at, velocity, true);
assert(!tree.broken && !neighbour.broken);
chunk.trunk.getMatrixAt(tree.index, transform);
assert(transform.determinant() > .01);
const report = { route: 'Bosque de Bruma', positions: route.length, identicalColliderSets: true,
  distanceTestsBefore: before.tests, distanceTestsAfter: after.tests,
  reductionPercent: +(100 * (1 - after.tests / before.tests)).toFixed(1), felled: saved,
  checked: ['caída animada', 'impacto de tronco', 'guardado', 'restauración durante la caída'] };
fs.mkdirSync('output/destruccion', { recursive: true });
fs.writeFileSync('output/destruccion/bosque.json', JSON.stringify(report, null, 2));
console.log(report);
