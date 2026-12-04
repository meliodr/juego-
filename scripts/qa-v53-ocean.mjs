import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import * as THREE from 'three';

const artifact = await build({
  stdin: {
    contents: "export * from './src/world/ocean'; export { createTerrainGeometry, getPlanetElevation, getRegionDef, latLonToDir, placeOnSphere, PLANET_RADIUS, SEA_LEVEL } from './src/world/planet';",
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
});
const module = { exports: {} };
new Function('require', 'module', 'exports', artifact.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { buildSphericalOcean, createTerrainGeometry, getPlanetElevation, getRegionDef, latLonToDir,
  placeOnSphere, PLANET_RADIUS, SEA_LEVEL } = module.exports;

const renderMesh = buildSphericalOcean({
  uTime: {value:0}, uSunDir: {value:new THREE.Vector3(1, 0, 0)}, uCameraPos: {value:new THREE.Vector3()},
});
const terrain = createTerrainGeometry();
const surface = renderMesh.geometry;
const depths = surface.attributes.aDepth;
const terrainPositions = terrain.attributes.position;
assert.equal(depths.count, terrainPositions.count);
assert(renderMesh.material.transparent);
assert.equal(renderMesh.material.depthWrite, false);
const direction = new THREE.Vector3();
let maxWaterLevelError = 0;
let maxDepthError = 0;
let maximumDepth = 0;
let shallows = 0;
let deep = 0;
for (let i = 0; i < depths.count; i++) {
  const waterLevel = direction.fromBufferAttribute(surface.attributes.position, i).length() - PLANET_RADIUS;
  const actualBed = direction.fromBufferAttribute(terrainPositions, i).length() - PLANET_RADIUS;
  const opticalDepth = depths.getX(i);
  assert(Number.isFinite(opticalDepth));
  maxDepthError = Math.max(maxDepthError, Math.abs(opticalDepth - (SEA_LEVEL - actualBed)));
  maxWaterLevelError = Math.max(maxWaterLevelError, Math.abs(waterLevel - SEA_LEVEL));
  maximumDepth = Math.max(maximumDepth, opticalDepth);
  shallows += Number(opticalDepth > 0 && opticalDepth < 3);
  deep += Number(opticalDepth > 10);
}
const indices = surface.index;
const terrainIndices = terrain.index;
for (let tri = 0, candidate = 0; tri < terrainIndices.count; tri += 3) {
  const vertices = [terrainIndices.getX(tri), terrainIndices.getX(tri + 1), terrainIndices.getX(tri + 2)];
  const wet = Math.max(...vertices.map(i => depths.getX(i))) >= -0.19;
  if (wet) {
    assert.deepEqual([indices.getX(candidate), indices.getX(candidate + 1), indices.getX(candidate + 2)], vertices);
    candidate += 3;
  }
  if (tri === terrainIndices.count - 3) assert.equal(candidate, indices.count);
}
assert(maxWaterLevelError < .001, 'The water sphere changed its physical reference level');
assert(maxDepthError < .001, 'Optical depth disagrees with the rendered sea bed');
assert(shallows > 500 && deep > 500, 'Both shore shallows and deep water must exist');

const coastProfile = [];
const frame = getRegionDef('puerto_delta').frame;
for (const z of [-68,-88,-108,-126,-150,-170,-195,-230]) {
  coastProfile.push({z, depthM:-placeOnSphere(frame, 62, 0, z, direction, undefined, 0, true)});
}
const basin = -getPlanetElevation(latLonToDir(-35, -110, direction));
const result = { meshVertices:depths.count, waterTriangles:indices.count / 3, landTrianglesOmitted:(terrainIndices.count-indices.count) / 3,
  maxWaterLevelError, maxDepthError, maximumDepthM:maximumDepth, shallows, deep, puertoDeltaCoast:coastProfile, openBasinM:basin };
console.log(JSON.stringify(result, null, 2));
fs.mkdirSync('output/v53/ocean', {recursive:true});
fs.writeFileSync('output/v53/ocean/geometry.json', JSON.stringify(result, null, 2) + '\n');
renderMesh.geometry.dispose();
renderMesh.material.dispose();
terrain.dispose();
