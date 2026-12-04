import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const origin = process.argv[2] ?? 'http://127.0.0.1:4190';
const folder = 'output/release-qa/workshops';
fs.mkdirSync(folder, {recursive:true});
const report = { origin, patio: null, talleres: null, errors:[], verified:false };
const browser = await chromium.launch({channel:'chrome', headless:true});

async function enter(button, waitFor) {
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') report.errors.push(entry.text()); });
  await page.goto(origin);
  await page.locator(button).click();
  await page.waitForFunction(waitFor, null, {timeout:45000});
  await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().isGrounded);
  return page;
}

async function pose(page, id, distance, area, yaw = 0) {
  assert(await page.evaluate(args => window.__IMPACT_DEMO__.poseMapYardForQa(...args), [id,yaw,distance,area]));
  await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().isGrounded);
}

async function strike(page, id, area, times = 1, distance = 1.55, yaw = 0) {
  for (let turn = 0; turn < times; turn++) {
    if (!await page.evaluate(args => window.__IMPACT_DEMO__.poseMapYardForQa(...args), [id,yaw,distance,area])) break;
    await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().isGrounded);
    await page.keyboard.press('KeyK');
    await page.waitForTimeout(1050);
  }
}

try {
  const patio = await enter('#btn-workshop-yard', () => window.__IMPACT_DEMO__?.getMapYardState().ready);
  const patioBefore = await patio.evaluate(() => window.__IMPACT_DEMO__.getMapYardState());
  assert(patioBefore.active && patioBefore.props.length === 31 && patioBefore.props.every(prop => prop.hasCollider));
  assert(patioBefore.cover.every(prop => prop.hasCollider));
  await patio.screenshot({path:folder+'/patio.png'});
  const barrel = 'yard_barrel';
  await pose(patio, barrel, 1.5, 'yard');
  await patio.keyboard.press('KeyG');
  await patio.waitForFunction(id => window.__IMPACT_DEMO__.getHeldPhysicsForQa()?.id === id, barrel);
  await patio.keyboard.press('KeyG');
  await strike(patio, barrel, 'yard', 2);
  const patioBroken = await patio.evaluate(id => window.__IMPACT_DEMO__.getMapYardState().props.find(prop => prop.id === id), barrel);
  assert(patioBroken.broken && !patioBroken.hasCollider);
  const fragments = await patio.evaluate(id => window.__IMPACT_DEMO__.getMapYardState().fragments.filter(prop => prop.parentId === id), barrel);
  assert.equal(fragments.length, 2);
  assert(fragments.every(prop => prop.hasCollider));
  assert(await patio.evaluate(() => window.__IMPACT_DEMO__.saveGame()));
  await patio.keyboard.press('F5');
  await patio.waitForFunction(id => window.__IMPACT_DEMO__.getMapYardState().props.find(prop => prop.id === id).hasCollider, barrel);
  assert(await patio.evaluate(() => window.__IMPACT_DEMO__.loadSavedGame()));
  assert(!(await patio.evaluate(id => window.__IMPACT_DEMO__.getMapYardState().props.find(prop => prop.id === id).hasCollider, barrel)));
  await patio.keyboard.press('F5');
  await patio.waitForFunction(id => window.__IMPACT_DEMO__.getMapYardState().props.find(prop => prop.id === id).hasCollider, barrel);
  report.patio = { props:patioBefore.props.length, assets:patioBefore.assets.length, held:barrel, fragmentCount:fragments.length, persisted:true, restored:true };
  await patio.close();

  const talleres = await enter('#btn-workshop-district', () => window.__IMPACT_DEMO__?.getMapDistrictState().ready);
  const talleresBefore = await talleres.evaluate(() => window.__IMPACT_DEMO__.getMapDistrictState());
  assert(talleresBefore.active && talleresBefore.props.length === 18 && talleresBefore.props.every(prop => prop.hasCollider));
  assert(talleresBefore.vehicles.length === 5 && talleresBefore.vehicles.every(vehicle => vehicle.hasCollider));
  assert(talleresBefore.buildings.filter(building => building.kind === 'gate').length === 2);
  assert(talleresBefore.buildings.find(building => building.kind === 'canopy').roofActive);
  await talleres.screenshot({path:folder+'/talleres.png'});
  const compact = 'district_car_compact';
  await pose(talleres, compact, 1.85, 'district', 90);
  await talleres.keyboard.press('KeyG');
  await talleres.waitForFunction(id => window.__IMPACT_DEMO__.getHeldPhysicsForQa()?.id === id, compact, {timeout:4000});
  await talleres.evaluate(() => window.__IMPACT_DEMO__.stepDeterministicForQa(30));
  await talleres.keyboard.press('KeyF');
  await talleres.waitForFunction(() => window.__IMPACT_DEMO__.getState().isFlying);
  const flight = await talleres.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    qa.pressActionForQa('jumpAscend',true);
    qa.stepDeterministicForQa(95);
    qa.pressActionForQa('jumpAscend',false);
    return {grip: qa.getHeldGripForQa(), state: qa.getState()};
  });
  const grip = flight.grip;
  report.talleres = { props:talleresBefore.props.length, vehicles:talleresBefore.vehicles.length, flight };
  await talleres.screenshot({path:folder+'/talleres-agarre.png'});
  assert(grip?.contacts.length === 2 && grip.wrists.length === 2);
  const palmGaps = grip.wrists.map((wrist, index) => Math.hypot(...wrist.map((value, axis) => value - grip.contacts[index][axis])));
  assert(palmGaps.every(gap => gap < 0.12), JSON.stringify(palmGaps));
  await talleres.keyboard.press('KeyG');
  await talleres.waitForFunction(() => !window.__IMPACT_DEMO__.getHeldPhysicsForQa());
  await talleres.keyboard.press('F5');
  await strike(talleres,'district_gate_workshop','district',2,1.65,180);
  const gate = await talleres.evaluate(() => window.__IMPACT_DEMO__.getMapDistrictState().buildings.find(building => building.id === 'district_gate_workshop'));
  assert(gate.broken && !gate.hasCollider);
  await talleres.keyboard.press('F5');
  await talleres.waitForFunction(() => window.__IMPACT_DEMO__.getMapDistrictState().buildings.find(building => building.id === 'district_gate_workshop').hasCollider);
  report.talleres = { props:talleresBefore.props.length, vehicles:talleresBefore.vehicles.length, palmGaps, workshopGateBroken:true, restored:true };
  await talleres.close();
  assert.deepEqual(report.errors, []);
  report.verified = true;
} finally {
  await browser.close();
  fs.writeFileSync(folder+'/results.json', JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
