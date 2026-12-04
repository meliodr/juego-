import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';
import { build } from 'esbuild';
import * as THREE from 'three';

const previous = path.resolve(process.argv[2] ?? '../impact-v52-sandbox');

async function terrainIn(directory) {
  const artifact = await build({
    stdin: {
      contents: 'export * from "./src/world/planet"; export * from "./src/world/roads"; export * from "./src/world/worldSiteSpecs";',
      resolveDir: directory,
      loader: 'ts',
    },
    bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
  });
  const module = { exports: {} };
  compileFunction(artifact.outputFiles[0].text, ['require', 'module', 'exports'])(
    createRequire(import.meta.url), module, module.exports,
  );
  return module.exports;
}

const [v52, v53] = await Promise.all([terrainIn(previous), terrainIn(process.cwd())]);
const measure = dir => ({ v52: v52.getPlanetElevation(dir), v53: v53.getPlanetElevation(dir) });
const sampleCount = 18000;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const statistics = { samples: sampleCount, v52: {}, v53: {}, coastalSignChanges: 0 };
const heights = { v52: [], v53: [] };
for (let index = 0; index < sampleCount; index++) {
  const y = 1 - 2 * (index + 0.5) / sampleCount;
  const radial = Math.sqrt(1 - y * y), angle = index * goldenAngle;
  const dir = new THREE.Vector3(radial * Math.cos(angle), y, radial * Math.sin(angle));
  const pair = measure(dir);
  if ((pair.v52 >= 0) !== (pair.v53 >= 0)) statistics.coastalSignChanges++;
  for (const name of ['v52', 'v53']) heights[name].push({ elev: pair[name], ...v53.dirToLatLon(dir) });
}
for (const name of ['v52', 'v53']) {
  const land = heights[name].filter(sample => sample.elev > 0).sort((a,b) => a.elev - b.elev);
  const water = heights[name].filter(sample => sample.elev < 0).sort((a,b) => a.elev - b.elev);
  statistics[name] = {
    summit: land.at(-1), deepest: water[0],
    landAbove100m: land.filter(sample => sample.elev > 100).length,
    coastalShelf: water.filter(sample => sample.elev >= -3).length,
  };
}

const protect = (regionId, x, z) => {
  const frame = v53.getRegionDef(regionId).frame;
  const dir = frame.centerDir.clone().multiplyScalar(v53.PLANET_RADIUS)
    .addScaledVector(frame.right, x).addScaledVector(frame.forward, z).normalize();
  const pair = measure(dir);
  return Math.abs(pair.v53 - pair.v52);
};
const regionPlatforms = v53.PLANET_REGIONS.map(region => {
  const span = region.angularRadius * v53.PLANET_RADIUS * 0.61;
  let max = 0;
  for (const x of [-span, 0, span]) for (const z of [-span, 0, span]) {
    max = Math.max(max, protect(region.id, x, z));
  }
  return { region: region.id, maxDeltaM: max };
});
const sitePlatforms = v53.WORLD_SITE_SPECS.map(([id,x,z,name]) => ({
  name, maxDeltaM: Math.max(...[-10,0,10].flatMap(dx => [-9,0,9].map(dz => protect(id,x+dx,z+dz)))),
}));
const roadProfiles = v53.getHighwayProfiles().map((route, index) => {
  const earlier = v52.getHighwayProfiles()[index];
  assert.equal(route.stations.length, earlier.stations.length);
  return { id: route.id, stations: route.stations.length,
    maxDeltaM: Math.max(...route.stations.map((station, i) => earlier.stations[i].center.distanceTo(station.center))) };
});

const viewpoints = [
  { name: 'Cordillera Verde', lat: 15, lon: 15 },
  { name: 'Sierra del Viento', lat: 25, lon: -45 },
  { name: 'Macizo del Poniente', lat: 15, lon: -135 },
  { name: 'Cordillera Ámbar', lat: -15, lon: 110 },
  { name: 'Cordillera Austral', lat: -60, lon: 95 },
  { name: 'Cuenca occidental', lat: -35, lon: -110 },
  { name: 'Vista hacia Sierra del Viento', lat: 15.5, lon: -45 },
  { name: 'Vista hacia Cordillera Verde', lat: 8, lon: 15 },
  { name: 'Ladera de Cordillera Verde', lat: 12, lon: 18 },
  { name: 'Ladera al sur de Sierra del Viento', lat: 20, lon: -47 },
].map(point => ({ ...point, ...measure(v53.latLonToDir(point.lat, point.lon)) }));

assert(statistics.v53.summit.elev > 150);
assert(statistics.v53.deepest.elev < -95);
assert(statistics.coastalSignChanges < sampleCount * 0.002);
assert(regionPlatforms.every(platform => platform.maxDeltaM < 0.01));
assert(sitePlatforms.every(platform => platform.maxDeltaM < 0.01));
assert(roadProfiles.every(route => route.maxDeltaM < 0.01));

const report = { statistics, viewpoints, regionPlatforms, sitePlatforms, roadProfiles };
fs.mkdirSync('output/v53', { recursive: true });
fs.writeFileSync('output/v53/relieve.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
