import assert from 'node:assert/strict';
import { compileFunction } from 'node:vm';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { build } from 'esbuild';
import * as THREE from 'three';

const artifact = await build({
  stdin: { contents: 'export * from "./src/world/planet"; export * from "./src/world/terrainDamage"; export * from "./src/world/terrainDamageMesh"; export * from "./src/world/collision";', resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
});
const module = { exports: {} };
compileFunction(artifact.outputFiles[0].text, ['require', 'module', 'exports'])(createRequire(import.meta.url), module, module.exports);
const { CollisionWorld, terrainDamage, latLonToDir, getPlanetElevation, getUndamagedElevation, PLANET_RADIUS, createTerrainGeometry } = module.exports;
const collision = new CollisionWorld(), boreHeight = 119;
const radial = (lat, height) => latLonToDir(lat, -45).multiplyScalar(PLANET_RADIUS + height);
const base = createTerrainGeometry();
const terrainColors = new Float32Array(base.attributes.position.count * 3).fill(0.2);
base.setAttribute('color', new THREE.BufferAttribute(terrainColors, 3));
const mesh = new THREE.Mesh(base, new THREE.MeshStandardMaterial({ vertexColors: true }));
module.exports.attachTerrainDamageMesh(mesh);

let enter = null, leave = null, deepest = 0;
for (let lat = 17; lat < 28; lat += 0.03) {
  const feet = radial(lat, boreHeight), next = radial(lat + 0.03, boreHeight);
  const delta = next.clone().sub(feet);
  const velocity = delta.clone().normalize().multiplyScalar(130);
  let hit = collision.sweepMove(feet, delta, 0.4, 1.85);
  if (hit.hitGround && !enter) {
    assert(!terrainDamage.tryBore(feet, delta, velocity.clone().setLength(20)));
    assert(terrainDamage.tryBore(feet, delta, velocity), 'un impulso debe abrir paso por esta ladera');
    enter = lat;
    hit = collision.sweepMove(feet, delta, 0.4, 1.85);
  }
  assert(hit.position.distanceTo(next) < 0.015, 'la cápsula se mantuvo en la trayectoria bajo el relieve');
  const depth = getPlanetElevation(latLonToDir(lat, -45)) - boreHeight;
  deepest = Math.max(deepest, depth);
  if (enter && !leave && depth < -8) leave = lat;
}
assert(enter && leave && deepest > 48);
const center = radial(24, boreHeight), up = center.clone().normalize(), surface = getPlanetElevation(up) + PLANET_RADIUS;
const floor = collision.getSupportBelow(center, up);
assert(floor.radius < center.length() - 3 && floor.radius > center.length() - 10);
assert.equal(collision.getSupportBelow(up.clone().multiplyScalar(surface + 0.1), up).radius, surface);
const downHit = collision.sweepMove(center, up.clone().multiplyScalar(-14), 0.4, 1.85);
assert(downHit.hitGround && Math.abs(downHit.position.length() - floor.radius) < 0.2);
const upHit = collision.sweepMove(center, up.clone().multiplyScalar(18), 0.4, 1.85);
assert(upHit.hitSolid && upHit.position.length() < center.length() + 9);
const smallMove = collision.sweepMove(radial(24, boreHeight), radial(24.02, boreHeight).sub(center), 0.4, 1.85);
assert(!smallMove.hit, 'paso reutilizable incluso a baja velocidad');
assert.equal(mesh.children.filter(m => m.name === 'Roca expuesta del túnel').length, 1);
assert(mesh.children.find(m => m.name === 'Roca expuesta del túnel').geometry.attributes.position.count > 500);

const grass = latLonToDir(24, -44), raw = getPlanetElevation(grass);
const oldFloor = grass.clone().multiplyScalar(PLANET_RADIUS + raw);
assert(!terrainDamage.openCrater(oldFloor, 9));
assert(!terrainDamage.openCrater(oldFloor.clone().addScaledVector(grass, 6), 85));
assert(!terrainDamage.openCrater(latLonToDir(0, 0).multiplyScalar(PLANET_RADIUS + 6), 90));
assert(terrainDamage.openCrater(oldFloor, 78));
const newFloor = getPlanetElevation(grass);
assert(raw - newFloor > 3);
assert(Math.abs(collision.getSupportBelow(oldFloor, grass).radius - PLANET_RADIUS - newFloor) < 0.00001);
const crater = mesh.children.find(m => m.name === 'Cráter de impacto');
const vertex = new THREE.Vector3().fromBufferAttribute(crater.geometry.attributes.position, 0);
assert(Math.abs(vertex.length() - PLANET_RADIUS - newFloor) < 0.001);
const save = JSON.parse(JSON.stringify(terrainDamage.capture()));
terrainDamage.clear();
assert(Math.abs(getPlanetElevation(grass) - getUndamagedElevation(grass)) < 0.001);
assert.equal(mesh.geometry.drawRange.count, mesh.geometry.index.count);
terrainDamage.restore(save);
assert.equal(terrainDamage.getStats().craters, 1);
assert.equal(terrainDamage.getStats().tunnels, 1);
assert.equal(getPlanetElevation(grass), newFloor);
assert(collision.getSupportBelow(center, up).radius < center.length() - 3);
const original = save.craters[0];
assert(Number.isFinite(original.phase));
const first = { radius: original.radius, depth: original.depth };
const excavation = [];
terrainDamage.onExcavation = (crater, speed) => excavation.push({ radius: crater.radius, depth: crater.depth, speed });
for (let i = 0; i < 14; i++) {
  const surface = grass.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(grass));
  assert(terrainDamage.openCrater(surface, 115));
}
const repeated = terrainDamage.capture().craters;
assert.equal(repeated.length, 1);
assert(repeated[0].radius > 22 && repeated[0].radius === module.exports.MAX_CRATER_RADIUS);
assert(repeated[0].depth > 9.5 && repeated[0].depth === module.exports.MAX_CRATER_DEPTH);
const legacy = structuredClone(save);
delete legacy.craters[0].phase;
terrainDamage.restore(legacy);
assert.equal(terrainDamage.capture().craters[0].phase, undefined);
assert.equal(getPlanetElevation(grass), newFloor);
assert.equal(excavation.length, 14, 'Solo los impactos deben expulsar fragmentos');
terrainDamage.restore({ craters: [null], tunnels: [{ up: [] }] });
assert.deepEqual(terrainDamage.getStats(), { craters: 0, tunnels: 0 });

const surfaceDir = latLonToDir(24,-44);
const originalFloor = surfaceDir.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(surfaceDir));
const east = new THREE.Vector3(0,1,0).cross(surfaceDir).normalize();
const drilling = east.clone().negate().addScaledVector(surfaceDir,-.78).normalize().multiplyScalar(126);
const advance = drilling.clone().multiplyScalar(1/60);
assert(terrainDamage.tryBore(originalFloor,advance,drilling),'entrada oblicua en tierra firme');
const blindSave = terrainDamage.capture(), blind = blindSave.tunnels[0];
const at = along => new THREE.Vector3().fromArray(blind.up).multiplyScalar(Math.cos(along/blind.baseRadius))
  .addScaledVector(new THREE.Vector3().fromArray(blind.forward),Math.sin(along/blind.baseRadius))
  .multiplyScalar(blind.baseRadius+along*blind.slope);
const tip = at(blind.end), bedrockDepth = PLANET_RADIUS + getPlanetElevation(tip.clone().normalize()) - tip.length();
assert(bedrockDepth > blind.radius + 3 && bedrockDepth < module.exports.MAX_BORE_DEPTH);
const segment = (a,b) => collision.sweepMove(a,b.clone().sub(a),.4,1.85);
assert(!segment(at(6),at(blind.end-2)).hitSolid,'galería transitable hasta el fondo');
assert(segment(at(blind.end-2),at(blind.end+3)).hitSolid,'la cápsula se detiene contra roca al fondo');
terrainDamage.clear();
terrainDamage.restore(blindSave);
assert(!segment(at(blind.end-3),at(5)).hitSolid,'la galería persiste y se puede recorrer en sentido inverso');

const result = { first, repeated: repeated[0], entranceLatitude: enter, exitLatitude: leave, maximumRockAboveM: deepest, craterDepthM: raw - newFloor,
  tunnelFloorFromFlightM: center.length() - floor.radius, blindLength:blind.end-blind.start, bedrockDepth };
fs.mkdirSync('output/destruccion', { recursive: true });
fs.writeFileSync('output/destruccion/terreno.json', JSON.stringify(result, null, 2));
console.log(result);
