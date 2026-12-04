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
  await page.locator('#btn-play').click();

  const samples = await page.evaluate(seconds => {
    const game = window.__IMPACT_DEMO__;
    // Keep the observer on the sidewalk so the traffic never needs to yield to the hero.
    game.teleportToRegion('central', 18, 0.32, 5);
    game.setWorldTimeForQa(10);
    const radius = game.getState().planetRadiusM;
    const snapshots = [];
    for (let second = 0; second <= seconds; second++) {
      // Central is at latitude/longitude zero. Invert placeOnSphere's tangent projection.
      const cars = game.getVehicleList().filter(car => car.cityId === 'central').map(car => {
        const [east, north, radial] = car.pos;
        return { id: car.id, mode: car.mode, x: radius * east / radial, z: -radius * north / radial };
      });
      snapshots.push(cars);
      if (second < seconds) game.stepDeterministicForQa(60);
    }
    return snapshots;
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
  assert.equal(errors.length, 0, errors.join('\n'));
  assert.equal(report.offPavement.length, 0, `Tráfico fuera del asfalto en ${report.offPavement.length} muestras`);
  for (const [id, distance] of Object.entries(driveDistance)) {
    assert.ok(distance > 100, `${id} solo avanzó ${distance.toFixed(1)} m en ${seconds} s`);
  }
  assert.equal(delivery?.mode, 'stopped', 'La furgoneta debe completar el reparto');
  assert.ok(Math.hypot(delivery.x - 7.9, delivery.z - 63) < 2, 'La furgoneta debe aparcar en el apartadero');
  report.passed = true;
  console.log(`Central: ${report.activeSamples} muestras de tráfico sobre el asfalto; reparto completado.`);
} finally {
  mkdirSync(out, { recursive: true });
  writeFileSync(out + '/results.json', JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
