import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const out = 'output/qa-central-traffic';
const seconds = 48;
const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];
const report = { url, seconds, errors };

function onCentralPavement({ x, z }) {
  // Footprints of the 20 m boulevard and the two 18 m cross streets in WorldBuilder.
  const onAvenue = Math.abs(x) <= 10 && Math.abs(z) <= 193;
  const onCrossStreet = Math.abs(x) <= 158 && Math.abs(Math.abs(z) - 50) <= 9;
  return onAvenue || onCrossStreet;
}

try {
  const page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState());
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });

  const { samples, crossings, offZebra, driverReaction, responderDrift } = await page.evaluate(seconds => {
    const game = window.__IMPACT_DEMO__;
    game.startSandbox();
    game.toggleMap(true);
    // Keep the observer on the sidewalk so the traffic never needs to yield to the hero.
    game.teleportToRegion('central', 18, 0.32, 5);
    game.setWorldTimeForQa(10);
    const radius = game.getState().planetRadiusM;
    const cityPosition = ([east, north, radial]) => ({x: radius * east / radial, z: -radius * north / radial});
    const snapshots = [], offZebra = [];
    const crossings = { north: 0, south: 0 };
    let driverReaction;
    for (let sample = 0; sample <= seconds * 5; sample++) {
      const cars = game.getVehicleList().filter(car => car.cityId === 'central');
      const van = cars.find(car => car.id === 'cen_driver_van');
      if (!driverReaction && van.driverNpcId) {
        game.triggerThreatAtNpc(van.driverNpcId, 0.5);
        driverReaction = game.getNpcById(van.driverNpcId).state;
      }
      if (sample % 5 === 0) {
        snapshots.push(cars.map(car => ({ id: car.id, mode: car.mode, ...cityPosition(car.pos) })));
      }
      for (const npc of game.getNpcList()) {
        if (npc.cityId !== 'central' || !['caminando', 'regresando', 'esperando_paso'].includes(npc.state)) continue;
        const {x, z} = cityPosition(npc.pos);
        if (Math.abs(x) >= 9.9) continue;
        crossings[z < 0 ? 'north' : 'south']++;
        if (Math.abs(z) < 35 || Math.abs(z) > 38.3) offZebra.push({ id: npc.id, x, z });
      }
      if (sample < seconds * 5) game.stepDeterministicForQa(12);
    }
    const responder = 'npc_cen_emg_1';
    const before = game.getNpcById(responder).pos;
    game.triggerThreatAtNpc(responder, 0.5);
    game.triggerThreatAtNpc('npc_forja_emg', 0.5);
    game.stepDeterministicForQa(30);
    const after = game.getNpcById(responder).pos;
    return { samples: snapshots, crossings, offZebra, driverReaction,
      responderDrift: Math.hypot(...after.map((axis, i) => axis - before[i])) };
  }, seconds);

  const ambientIds = ['traf_central_ave_0', 'traf_central_ave_1', 'life_car_central_0', 'life_car_central_1'];
  const driveDistance = Object.fromEntries(ambientIds.map(id => [id, 0]));
  let previous = new Map();
  report.offPavement = [];
  report.activeSamples = 0;
  for (const [second, cars] of samples.entries()) {
    for (const car of cars) {
      if (car.mode === 'traffic') {
        report.activeSamples++;
        if (!onCentralPavement(car)) report.offPavement.push({ second, ...car });
      }
      const last = previous.get(car.id);
      if (last && Object.hasOwn(driveDistance, car.id)) {
        driveDistance[car.id] += Math.hypot(last.x - car.x, last.z - car.z);
      }
    }
    previous = new Map(cars.map(car => [car.id, car]));
  }

  report.distanceMeters = driveDistance;
  const delivery = samples.at(-1).find(car => car.id === 'cen_driver_van');
  report.delivery = delivery;
  Object.assign(report, { crossings, offZebra, driverReaction, responderDrift });
  assert.equal(errors.length, 0, errors.join('\n'));
  assert(crossings.north > 20 && crossings.south > 20, 'Se deben usar las dos cebras interiores');
  assert.equal(offZebra.length, 0, `Cruces fuera de la cebra: ${JSON.stringify(offZebra.slice(0, 5))}`);
  assert.equal(driverReaction, 'conduciendo', 'Una alerta no puede separar a un conductor de su vehículo');
  assert.ok(responderDrift < 0.1, 'El personal de Central no debe acudir a la alerta de Forja Sur');
  assert.equal(report.offPavement.length, 0, `Tráfico fuera del asfalto en ${report.offPavement.length} muestras`);
  for (const [id, distance] of Object.entries(driveDistance)) {
    assert.ok(distance > 100, `${id} solo avanzó ${distance.toFixed(1)} m en ${seconds} s`);
  }
  assert.equal(delivery?.mode, 'stopped', 'La furgoneta debe completar el reparto');
  assert.ok(Math.hypot(delivery.x - 7.9, delivery.z - 63) < 2, 'La furgoneta debe aparcar en el apartadero');
  const reopen = async () => {
    await page.reload({waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState());
  };
  await reopen();
  const pedestrianId = 'npc_cen_stu_1';
  const savedIncident = await page.evaluate(id => {
    const game = window.__IMPACT_DEMO__;
    game.startSandbox();
    game.toggleMap(true);
    game.teleportToRegion('central', 18, 0.32, 5);
    game.setWorldTimeForQa(10);
    for (let tick = 0; tick < 150; tick++) {
      const npc = game.getNpcById(id);
      if (npc.currentNodeId === 'central_nav_sws_west' && npc.targetNodeId === 'central_nav_park') {
        game.triggerThreatAtNpc(id, 0.5);
        return {saved: game.saveGame(), state: game.getNpcById(id).state, target: npc.targetNodeId};
      }
      game.stepDeterministicForQa(12);
    }
    return null;
  }, pedestrianId);
  assert.ok(savedIncident?.saved && savedIncident.state === 'refugiado', JSON.stringify(savedIncident));
  await reopen();
  report.incidentReload = await page.evaluate(id => {
    const game = window.__IMPACT_DEMO__;
    const loaded = game.loadSavedGame();
    game.toggleMap(true);
    const { state, currentNodeId, targetNodeId } = game.getNpcById(id);
    game.stepDeterministicForQa(1);
    return { loaded, state, currentNodeId, targetNodeId, next: game.getNpcById(id).targetNodeId };
  }, pedestrianId);
  assert.ok(report.incidentReload.loaded);
  assert.equal(report.incidentReload.state, 'caminando');
  assert.equal(report.incidentReload.currentNodeId, savedIncident.target, 'La ruta debe partir del nodo donde reaparece el peatón');
  assert.notEqual(report.incidentReload.next, 'central_nav_sws_east');
  assert.deepEqual(errors, []);
  report.passed = true;
  console.log(`Central: ${report.activeSamples} muestras de tráfico sobre el asfalto; reparto completado.`);
} finally {
  mkdirSync(out, { recursive: true });
  writeFileSync(out + '/results.json', JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
