import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const previousUrl = process.argv[3] ?? 'http://127.0.0.1:4195/';
const out = 'output/qa-world-expansion';
const saveKey = 'impact_beyond_sandbox_save_v3';
const cityIds = ['costa_ambar', 'altos_de_lumbre', 'villa_olivar', 'nova_austral'];
const viewport = { width: 1440, height: 900 };
const hideHud = '#ui-root, #fx-canvas { visibility: hidden !important }';
const report = { url, previousUrl, cities: [], errors: [] };
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });

async function openGame(address) {
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') report.errors.push(message.text());
  });
  if (address === url) await page.addInitScript(() => {
    window.__atlasNames = new Set();
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(label, ...args) {
      if (this.canvas.width === 960 && this.canvas.height === 560 && this.textAlign === 'left') {
        window.__atlasNames.add(label);
      }
      return draw.call(this, label, ...args);
    };
  });
  await page.goto(address);
  await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState());
  return page;
}

async function getNetwork(page) {
  return page.evaluate(() => window.__IMPACT_DEMO__.getHighwaysForQa().map(road => ({
    id: road.id, from: road.from, to: road.to, stations: road.stations.length,
    lengthM: road.stations.at(-1).distance,
    continuous: road.stations.every((s, i, stations) => s.center.every(Number.isFinite) &&
      (i === 0 || (s.distance > stations[i - 1].distance && s.distance - stations[i - 1].distance < 100))),
  })));
}

function verifyConnected(roads, destinations) {
  const connected = new Set(['central']);
  const pending = ['central'];
  while (pending.length) {
    const here = pending.pop();
    for (const { from, to } of roads.filter(road => road.from === here || road.to === here)) {
      const next = from === here ? to : from;
      if (connected.has(next)) continue;
      connected.add(next);
      pending.push(next);
    }
  }
  for (const id of destinations) assert.ok(connected.has(id), 'Sin conexión vial desde Central a ' + id);
}

async function walkAvenue(page, cityId) {
  return page.evaluate(id => {
    const game = window.__IMPACT_DEMO__;
    game.teleportToRegion(id, 0, 0.85, 0, false);
    game.stepDeterministicForQa(40);
    const start = game.getState().pos;
    const samples = [];
    game.pressActionForQa('moveForward', true);
    try {
      for (let i = 0; i < 5; i++) {
        game.stepDeterministicForQa(30);
        const s = game.getState();
        const support = game.getSupportForQa(s.pos);
        samples.push({ pos: s.pos, grounded: s.isGrounded, support: support.id, surface: support.surface });
      }
    } finally {
      game.pressActionForQa('moveForward', false);
    }
    return { samples, distanceM: Math.hypot(...samples.at(-1).pos.map((v,i) => v - start[i])) };
  }, cityId);
}

async function landOnRoof(page, cityId) {
  return page.evaluate(id => {
    const game = window.__IMPACT_DEMO__;
    const district = game.getNeighborhoodsForQa().find(d => d.regionId === id);
    // Sample the tallest roof. Its top may be offset from the building's footprint.
    const target = district.buildings.reduce((a, b) => a.height > b.height ? a : b);
    const [x, y, z] = target.roof.position;
    const radius = Math.hypot(x, y, z);
    const lat = Math.asin(y / radius) * 180 / Math.PI;
    const lon = Math.atan2(x, z) * 180 / Math.PI;
    const terrain = game.getTerrainElevationForQa(lat, lon);
    const offset = radius - game.getState().planetRadiusM - terrain;
    game.teleportToLatLon(lat, lon, offset + 5, true);
    const approach = game.getState();
    game.pressActionForQa('toggleFlight', true);
    game.pressActionForQa('toggleFlight', false);
    game.stepDeterministicForQa(120);
    const landed = game.getState();
    const support = game.getSupportForQa(landed.pos);
    return { buildingId: target.id, expectedCollider: target.roof.colliderId, support: support.id,
      buildingHeightM: target.height, startFlying: approach.isFlying, approachGapM: Math.hypot(...approach.pos) - radius,
      grounded: landed.isGrounded, flying: landed.isFlying, landingGapM: Math.hypot(...landed.pos) - radius };
  }, cityId);
}

async function flyBetweenCities(page) {
  return page.evaluate(() => {
    const g = window.__IMPACT_DEMO__;
    const from = 'puerto_delta', to = 'costa_ambar';
    const destination = g.getNeighborhoodsForQa().find(n => n.regionId === to);
    const roof = destination.buildings.find(b => b.name)?.roof ?? destination.buildings[0].roof;
    const unit = v => v.map(n => n / Math.hypot(...v));
    const dot = (a,b) => a.reduce((n, v, i) => n + v * b[i], 0);
    const cross = (a,b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
    const target = unit(roof.position);
    const probe = roof.position.map((n,i) => n + .15 * target[i]);
    const oldPad = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    const axes = [0, 0, 0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true, value: () => [{ connected: true, axes, buttons }],
    });
    const flight = { from, to, previewAtM: null, collisionAtM: null, originUnloadedAtM: null,
      roofCollider: roof.colliderId, maxSpeedMps: 0, distanceFlownM: 0, samples: [] };
    try {
      // This is the only positioning step. All travel afterwards uses the normal flight controller.
      g.teleportToRegion(from, 0, 165, 0, true);
      g.setCameraPitchForQa(0);
      g.pressActionForQa('speedUp', true);
      g.pressActionForQa('speedUp', false);
      let previous = g.getState().pos;
      for (let tick = 0; tick <= 3600; tick += 6) {
        const state = g.getState(), region = g.getRegionStatus();
        const up = unit(state.pos), radial = dot(up, target);
        const remainingM = Math.acos(Math.min(1, Math.max(-1, radial))) * state.planetRadiusM;
        const data = { seconds: tick/60, remainingM, originLoaded: region.loaded.includes(from),
          skylineVisible: region.skylines.includes(to), destinationLoaded: region.loaded.includes(to),
          solidRoof: g.getSupportForQa(probe).id === roof.colliderId };
        if (tick === 0) flight.start = data;
        if (data.skylineVisible && !data.destinationLoaded && !data.solidRoof) flight.previewAtM ??= remainingM;
        if (data.destinationLoaded && data.solidRoof) flight.collisionAtM ??= remainingM;
        if (!data.originLoaded) flight.originUnloadedAtM ??= remainingM;
        if (tick % 120 === 0) flight.samples.push(data);
        flight.maxSpeedMps = Math.max(flight.maxSpeedMps, state.speedActual);
        flight.distanceFlownM += Math.hypot(...state.pos.map((v,i) => v - previous[i]));
        previous = state.pos;
        flight.end = data;
        if (!state.isFlying || remainingM < 30) break;
        const direction = target.map((v,i) => v - radial * up[i]);
        const cam = g.getCameraState();
        const forward = dot(direction, cam.forward), right = dot(direction, cross(cam.forward, cam.up));
        const length = Math.max(1e-6, Math.hypot(forward, right));
        axes[0] = right / length;
        axes[1] = -forward / length;
        g.stepDeterministicForQa(6);
      }
    } finally {
      if (oldPad) Object.defineProperty(navigator, 'getGamepads', oldPad);
      else delete navigator.getGamepads;
    }
    return flight;
  });
}

try {
  const before = await openGame(previousUrl);
  await before.locator('#btn-play').click();
  await before.waitForFunction(() => window.__IMPACT_DEMO__.getState().screen === 'playing');
  await before.keyboard.press('m');
  await before.locator('#map-destination-list .map-travel').first().waitFor();
  const oldDestinations = await before.locator('#map-destination-list .map-travel')
    .evaluateAll(buttons => buttons.map(b => b.dataset.travel));
  const oldRoads = await getNetwork(before);
  await before.keyboard.press('m');
  const oldState = await before.evaluate(key => {
    const game = window.__IMPACT_DEMO__;
    game.teleportToLatLon(0, 0, 95, true);
    game.setCustomMarkerForQa(0, 0);
    if (!game.saveGame()) throw new Error('Error al crear guardado en la edición anterior');
    const save = JSON.parse(localStorage.getItem(key));
    const halfHeights = {};
    for (const car of game.getVehicleList().filter(v => v.cityId === 'central')) {
      const radius = Math.hypot(...car.pos);
      const roof = game.getSupportForQa(car.pos.map(v => v * (radius + 3) / radius));
      if (roof.id === 'col_' + car.id) halfHeights[car.id] = Math.hypot(...roof.position) - radius;
    }
    return { save, halfHeights };
  }, saveKey);
  await before.close();

  const page = await openGame(url);
  await page.getByRole('button', { name: 'Explorar las ciudades' }).click();
  const canvas = page.locator('#world-map-canvas');
  await canvas.waitFor({ state: 'visible' });
  const destinations = await page.locator('#map-destination-list .map-travel')
    .evaluateAll(buttons => buttons.map(b => b.dataset.travel));
  const expected = [...oldDestinations, ...cityIds];
  assert.deepEqual(destinations.toSorted(), expected.toSorted());
  await page.screenshot({ path: out + '/atlas.png' });
  report.mapLabels = await page.locator('#map-destination-list [data-city] strong')
    .evaluateAll(names => names.map(n => ({ name: n.textContent, drawn: window.__atlasNames.has(n.textContent) })));
  const roads = await getNetwork(page);
  verifyConnected(roads, expected);
  for (const road of roads) assert.ok(road.stations > 3 && road.continuous, JSON.stringify(road));
  const hasLink = (r, a, b) => (r.from === a && r.to === b) || (r.from === b && r.to === a);
  for (const road of oldRoads) {
    if (hasLink(road, 'canon_oeste', 'bazar_alba')) {
      assert.ok(roads.some(r => hasLink(r, 'canon_oeste', 'villa_olivar')) &&
        roads.some(r => hasLink(r, 'villa_olivar', 'bazar_alba')), 'Falta un tramo de la ruta por Villa Olivar');
    } else {
      assert.ok(roads.some(r => hasLink(r, road.from, road.to)), 'Falta ' + road.id);
    }
  }
  assert.equal(roads.length, 21);
  const expansion = await page.evaluate(() => {
    const game = window.__IMPACT_DEMO__;
    return { radiusM: game.getState().planetRadiusM, neighborhoods: game.getNeighborhoodsForQa().map(d => ({
      regionId: d.regionId, buildings: d.buildings.length, drawCalls: d.drawCalls,
      minHeightM: Math.min(...d.buildings.map(b => b.height)), maxHeightM: Math.max(...d.buildings.map(b => b.height)),
      uniqueBuildings: new Set(d.buildings.map(b => b.id)).size,
    })) };
  });
  assert.equal(expansion.radiusM, 1850);
  report.world = { ...expansion, destinations, previousDestinations: oldDestinations.length,
    previousRoads: oldRoads.length, roads };

  for (const [index, id] of cityIds.entries()) {
    if (index) await page.keyboard.press('m');
    await page.locator('[data-city=' + id + ']').click();
    const marker = await page.evaluate(() => window.__IMPACT_DEMO__.getState().customMarker);
    await page.locator('[data-travel=' + id + ']').click();
    await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().screen === 'playing');
    const arrival = await page.evaluate(() => {
      const g = window.__IMPACT_DEMO__, s = g.getState();
      return { flying: s.isFlying, pos: s.pos, loaded: g.getRegionStatus().loaded,
        altitudeM: s.altitudeM, render: g.getRenderInfo() };
    });
    const city = { id, name: marker.label, arrival };
    report.cities.push(city);
    assert.ok(arrival.flying && arrival.loaded.includes(id), 'Destino descargado o sin vuelo: ' + id);
    assert.ok(Math.hypot(...arrival.pos.map((v,i) => v - [marker.x,marker.y,marker.z][i])) < 480);
    const district = expansion.neighborhoods.find(d => d.regionId === id);
    assert.ok(district && district.buildings >= 16 && district.uniqueBuildings === district.buildings);
    await page.evaluate(() => {
      const g = window.__IMPACT_DEMO__, s = g.getState();
      const noon = 6 + Math.atan2(s.pos[2], s.pos[0]) * 12 / Math.PI;
      g.setWorldTimeForQa(noon + 3.5);
    });
    // Keep the normal atlas arrival pose, lighting it consistently for the gallery.
    await page.waitForTimeout(650);
    await page.screenshot({ path: out + '/' + id + '.jpg', type: 'jpeg', quality: 90, style: hideHud });
    city.walk = await walkAvenue(page, id);
    assert.ok(city.walk.distanceM > 14 && city.walk.samples.every(s => s.grounded), JSON.stringify(city.walk));
    city.roof = await landOnRoof(page, id);
    assert.equal(city.roof.support, city.roof.expectedCollider, JSON.stringify(city.roof));
    assert.ok(city.roof.startFlying && city.roof.grounded && !city.roof.flying &&
      city.roof.approachGapM > 4 && Math.abs(city.roof.landingGapM) < 0.35, JSON.stringify(city.roof));
  }

  report.flight = await flyBetweenCities(page);
  const f = report.flight;
  assert.ok(f.start.originLoaded && !f.start.destinationLoaded && !f.start.solidRoof, JSON.stringify(f.start));
  assert.ok(f.previewAtM !== null && f.collisionAtM !== null && f.previewAtM > f.collisionAtM + 50, JSON.stringify(f));
  assert.ok(f.originUnloadedAtM !== null && !f.end.originLoaded && f.end.destinationLoaded && f.end.solidRoof);
  assert.ok(f.end.remainingM < 30 && f.maxSpeedMps > 45 && f.distanceFlownM > 1200, JSON.stringify(f));

  report.oldSave = await page.evaluate(({ key, save, halfHeights }) => {
    localStorage.setItem(key, JSON.stringify(save));
    const game = window.__IMPACT_DEMO__;
    if (!game.loadSavedGame()) throw new Error('La partida anterior no cargó');
    const state = game.getState();
    const marker = state.customMarker;
    const oldMarker = save.customMarker;
    const oldRadius = 1400, radius = state.planetRadiusM;
    const vehicles = new Map(game.getVehicleList().map(vehicle => [vehicle.id, vehicle]));
    const centralVehicles = save.vehicleStates.filter(vehicle => vehicles.get(vehicle.id)?.cityId === 'central');
    const streetOffsets = ([x,y,z], planetRadius) => [x * planetRadius / z, -y * planetRadius / z];
    const restoredCars = centralVehicles.map(vehicle => {
      const next = vehicles.get(vehicle.id);
      const oldLocal = streetOffsets(vehicle.pos, oldRadius), local = streetOffsets(next.pos, radius);
      const pivot = Math.hypot(...next.pos);
      const roof = game.getSupportForQa(next.pos.map(v => v * (pivot + 3) / pivot));
      if (roof.id !== 'col_' + vehicle.id || !Number.isFinite(halfHeights[vehicle.id])) {
        throw new Error('No se pudo medir el chasis de ' + vehicle.id);
      }
      const nextHalfHeight = Math.hypot(...roof.position) - pivot;
      return { id: vehicle.id, streetOffsetM: Math.hypot(local[0] - oldLocal[0], local[1] - oldLocal[1]),
        tireHeightChangeM: pivot - radius - nextHalfHeight - (Math.hypot(...vehicle.pos) - oldRadius - halfHeights[vehicle.id]) };
    });
    return { radiusChangeM: radius - oldRadius, lat: state.latDeg, lon: state.lonDeg, flying: state.isFlying,
      restoredCars,
      playerAltitudeChangeM: Math.hypot(...state.pos) - radius - (Math.hypot(...save.position) - oldRadius),
      markerAltitudeChangeM: Math.hypot(marker.x,marker.y,marker.z) - radius -
        (Math.hypot(oldMarker.x,oldMarker.y,oldMarker.z) - oldRadius) };
  }, { key: saveKey, ...oldState });
  const m = report.oldSave;
  assert.ok(m.flying && Math.hypot(m.lat, m.lon) < .02 && Math.abs(m.playerAltitudeChangeM) < 1 &&
    Math.abs(m.markerAltitudeChangeM) < 1, JSON.stringify(m));
  assert.ok(m.restoredCars.length > 0 && m.restoredCars.every(car =>
    car.streetOffsetM < .25 && Math.abs(car.tireHeightChangeM) < .25), JSON.stringify(m.restoredCars));
  assert.ok(report.mapLabels.every(label => label.drawn), JSON.stringify(report.mapLabels.filter(label => !label.drawn)));
  assert.deepEqual(report.errors, []);
  report.passed = true;
  console.log('Atlas, ' + roads.length + ' carreteras, cuatro ciudades, calles, azoteas y guardado anterior verificados.');
} finally {
  writeFileSync(out + '/results.json', JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
