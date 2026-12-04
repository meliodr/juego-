import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const previousUrl = process.argv[3] ?? 'http://127.0.0.1:4213/';
const out = 'output/qa-fleet';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const report = { url, previousUrl, cities: [], errors: [] };
const hideUi = '#ui-root,#fx-canvas{visibility:hidden!important}';

async function open(address) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') report.errors.push(m.text()); });
  await page.goto(address);
  await page.locator('#btn-play').click();
  await page.evaluate(() => window.__IMPACT_DEMO__.toggleMap(true));
  return page;
}

async function frameVehicle(page, id, file) {
  await page.evaluate(id => {
    const q = window.__IMPACT_DEMO__, rad = Math.PI / 180;
    const region = 'costa_ambar', lat = -23 * rad, lon = 74 * rad;
    const up = [Math.cos(lat)*Math.sin(lon), Math.sin(lat), Math.cos(lat)*Math.cos(lon)];
    const east = [Math.cos(lon),0,-Math.sin(lon)];
    const south = [Math.sin(lat)*Math.sin(lon),-Math.cos(lat),Math.sin(lat)*Math.cos(lon)];
    const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
    q.teleportToRegion(region, 0, 15, 0, true);
    q.stepDeterministicForQa(4);
    const vehicle = q.getVehicleList().find(v => v.id === id);
    const radius = q.getState().planetRadiusM;
    const x = dot(vehicle.pos, east) * radius / dot(vehicle.pos, up);
    const z = dot(vehicle.pos, south) * radius / dot(vehicle.pos, up);
    q.teleportToRegion(region, x + .4, .46, z - 9.2, false);
    const state = q.getState();
    q.setWorldTimeForQa(6 + Math.atan2(state.pos[2],state.pos[0])*12/Math.PI + 2.6);
    q.setCameraPitchForQa(-.025);
    q.stepDeterministicForQa(22);
  }, id);
  await page.waitForTimeout(900);
  await page.screenshot({ path: out + '/' + file + '.jpg', type:'jpeg', quality:91, style:hideUi });
}

try {
  const before = await open(previousUrl);
  await frameVehicle(before, 'life_car_costa_ambar_1', 'antes-costa');
  const oldSave = await before.evaluate(() => {
    const g = window.__IMPACT_DEMO__;
    g.saveGame();
    return JSON.parse(localStorage.getItem('impact_beyond_sandbox_save_v3'));
  });
  await before.close();
  const page = await open(url);
  await frameVehicle(page, 'life_car_costa_ambar_1', 'autobus-costa');
  const cases = [
    ['costa_ambar',['compact','bus']], ['altos_de_lumbre',['sedan','suv']],
    ['villa_olivar',['compact','pickup']], ['nova_austral',['pickup','truck']],
    ['cumbre_alta',['suv','van']],
  ];
  for (const [city, types] of cases) {
    await page.evaluate(city => {
      const g = window.__IMPACT_DEMO__;
      g.teleportToRegion(city, 0, 8, 0, true);
      g.stepDeterministicForQa(4);
    }, city);
    await page.waitForFunction(city => {
      const vehicles = window.__IMPACT_DEMO__.getVehicleVisualsForQa().filter(v => v.id.startsWith('life_car_' + city + '_'));
      return vehicles.length === 2 && vehicles.every(v => v.loadedModel || v.variant === 'pickup');
    }, city);
    const cars = await page.evaluate(city => {
      const g = window.__IMPACT_DEMO__;
      const fleet = g.getVehicleVisualsForQa().filter(v => v.id.startsWith('life_car_' + city + '_')).sort((a,b)=>a.id.localeCompare(b.id));
      const previous = new Map(g.getVehicleList().map(v => [v.id, v.pos]));
      g.stepDeterministicForQa(6 * 60);
      const after = new Map(g.getVehicleList().map(v => [v.id, v]));
      return fleet.map(v => {
        const car = after.get(v.id);
        return { ...v, mode: car.mode, displacementM: Math.hypot(...car.pos.map((x,i)=>x-previous.get(v.id)[i])) };
      });
    }, city);
    report.cities.push({city, cars});
    assert.deepEqual(cars.map(v => v.variant), types);
    assert.ok(cars.every(v => v.footprint.every((metres,i)=> Math.abs(metres-v.visibleSize[i]) < .08)), JSON.stringify(cars));
    assert.ok(cars.every(v => v.mode === 'traffic'));
    if (['costa_ambar','altos_de_lumbre','villa_olivar','nova_austral'].includes(city)) {
      assert.ok(cars.every(v => v.displacementM > 8), JSON.stringify(cars));
    }
  }
  assert.equal(report.cities[0].cars[1].footprint[2], 11.7);
  assert.equal(report.cities[3].cars[1].footprint[1], 3.3);
  report.legacy = await page.evaluate(save => {
    const id = 'life_car_costa_ambar_1', key = 'impact_beyond_sandbox_save_v3';
    const game = window.__IMPACT_DEMO__;
    localStorage.setItem(key, JSON.stringify(save));
    if (!game.loadSavedGame()) throw new Error('No se pudo cargar la flota anterior.');
    const before = save.vehicleStates.find(v=>v.id===id);
    const after = game.getVehicleList().find(v=>v.id===id);
    const wheelHeightDeltaM = (Math.hypot(...after.pos) - 1.61) - (Math.hypot(...before.pos) - .83);
    game.saveGame();
    const newlySaved = JSON.parse(localStorage.getItem(key)).vehicleStates.find(v=>v.id===id);
    game.loadSavedGame();
    const again = game.getVehicleList().find(v=>v.id===id);
    return { wheelHeightDeltaM, savedHalfHeightM: newlySaved.halfHeightM,
      roundtripCenterErrorM: Math.hypot(...again.pos.map((v,i)=>v-after.pos[i])) };
  },oldSave);
  assert.ok(Math.abs(report.legacy.wheelHeightDeltaM) < .005 && report.legacy.savedHalfHeightM === 1.61 &&
    report.legacy.roundtripCenterErrorM < .005,JSON.stringify(report.legacy));
  assert.deepEqual(report.errors, []);
  report.passed = true;
} finally {
  writeFileSync(out + '/results.json', JSON.stringify(report,null,2));
  await browser.close();
}
