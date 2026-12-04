import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const baseline = process.argv.includes('--baseline');
const proceduralOnly = process.argv.includes('--procedural-only');
const args = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const url = args[0] ?? 'http://127.0.0.1:4177/?v49=1';
const assetUrl = args[1] ?? 'http://127.0.0.1:5390/';
const output = 'output/v49/grip';
const run = baseline ? 'before' : proceduralOnly ? 'public' : 'after';
const maxGapM = 0.08;
const report = {run, url, maxGapM, cases:[], errors:[]};
fs.mkdirSync(output, {recursive:true});

const browser = await chromium.launch({channel:'chrome', headless:true});
const viewport = {width:1440, height:900};
const screenshotStyle = '#ui-root, #fx-canvas, #ui, #hud-root {visibility:hidden!important}';

async function open(candidateUrl) {
  const page = await browser.newPage({viewport});
  page.on('pageerror', error => report.errors.push(error.message));
  await page.goto(candidateUrl);
  await page.waitForFunction(() => Boolean(window.__IMPACT_DEMO__));
  return page;
}

async function v49Case(model, object) {
  const candidateUrl = new URL(url);
  candidateUrl.searchParams.set('v49', '1');
  candidateUrl.searchParams.set('hero', model === 'h01-rig' ? 'rig' : 'procedural');
  const page = await open(candidateUrl.toString());
  await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().screen === 'playing');
  if (model === 'h01-rig') {
    await page.waitForFunction(() => window.__IMPACT_DEMO__.getHeroRigForQa().visible);
  }
  const snapshot = stage => page.evaluate(stage => {
    const q = window.__IMPACT_DEMO__;
    const state = q.getState();
    const held = q.getHeldPhysicsForQa();
    const grip = q.getHeldGripForQa?.() ?? null;
    const rig = q.getHeroRigForQa();
    const objectDistance = held ? Math.hypot(...held.pos.map((value, axis) => value - state.pos[axis])) : null;
    return {stage, id:held?.id ?? null, pos:held?.pos ?? null, state, rig, grip, objectDistance};
  }, stage);
  const expectedId = {vehicle:'arena_sedan', 'small-prop':'arena_wt_light', generator:'arena_asset_generator'}[object];
  await page.evaluate(object => {
    const q = window.__IMPACT_DEMO__;
    q.restoreAllWorld();
    q.enterTestArena();
    q.setWorldTimeForQa(10.5);
    q.toggleMap(true);
    if (object === 'generator') q.teleportToRegion('zona_pruebas', -10, 0.36, 20.5);
    q.stepDeterministicForQa(1);
  }, object);
  if (object === 'generator') {
    await page.waitForFunction(id => window.__IMPACT_DEMO__.getPropsForQa()
      .some(prop => prop.id === id && prop.assetStatus === 'loaded'), expectedId);
  }
  const start = await page.evaluate(object => {
    const q = window.__IMPACT_DEMO__;
    if (object === 'vehicle') {
      q.teleportToRegion('zona_pruebas', 0, 0.36, 25);
      q.liftTrafficCarById('arena_sedan');
    } else {
      if (object === 'generator') q.teleportToRegion('zona_pruebas', -10, 0.36, 20.5);
      else q.teleportToRegion('zona_pruebas', 12, 0.36, 8.5);
      q.pressActionForQa('grabCatch', true);
      q.pressActionForQa('grabCatch', false);
    }
    for (let i = 0; i < 30; ++i) q.stepDeterministicForQa(1);
    return q.getHeldPhysicsForQa()?.id;
  }, object);
  assert.equal(start, expectedId, 'The configured object must be grabbed by the real action');
  const samples = [await snapshot('ground')];
  await page.screenshot({path:output+'/'+run+'-'+model+'-'+object+'-ground.png', style:screenshotStyle});

  await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.pressActionForQa('toggleFlight', true);
    q.pressActionForQa('toggleFlight', false);
    q.pressActionForQa('jumpAscend', true);
    for (let i = 0; i < 13; ++i) q.stepDeterministicForQa(1);
  });
  samples.push(await snapshot('takeoff'));
  await page.screenshot({path:output+'/'+run+'-'+model+'-'+object+'-takeoff.png', style:screenshotStyle});

  const duringFlight = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    for (let i = 0; i < 80; ++i) q.stepDeterministicForQa(1);
    q.pressActionForQa('jumpAscend', false);
    q.pressActionForQa('speedUp', true);
    q.pressActionForQa('speedUp', false);
    q.pressActionForQa('moveForward', true);
    q.pressActionForQa('sprintBoost', true);
    const frames = [];
    for (let i = 0; i < 90; ++i) {
      q.stepDeterministicForQa(1);
      const state = q.getState();
      const grip = q.getHeldGripForQa?.() ?? null;
      frames.push({
        frame:i + 1,
        speed:state.speedActual,
        relativeOriginM:state.heldPos ? Math.hypot(...state.heldPos.map((value, axis) => value - state.pos[axis])) : null,
        grip,
      });
    }
    q.pressActionForQa('sprintBoost', false);
    q.pressActionForQa('moveForward', false);
    return frames;
  });
  samples.push(await snapshot('fast-flight'));
  await page.screenshot({path:output+'/'+run+'-'+model+'-'+object+'-flight.png', style:screenshotStyle});

  const drop = await page.evaluate(({object, expectedId}) => {
    const q = window.__IMPACT_DEMO__;
    const find = () => (object === 'vehicle' ? q.getVehicleList() : q.getPropsForQa()).find(item => item.id === expectedId);
    q.pressActionForQa('grabCatch', true);
    q.pressActionForQa('grabCatch', false);
    for (let i = 0; i < 80; ++i) q.stepDeterministicForQa(1);
    return {object:find(), currentGrip:q.getHeldGripForQa?.() ?? null, held:q.getHeldPhysicsForQa()};
  }, {object, expectedId});
  const result = {model, object, samples, duringFlight, drop};
  report.cases.push(result);
  await page.close();

  assert(samples[0].state.isGrounded, 'Ground sample must be grounded');
  assert(samples[1].state.isFlying, 'Takeoff sample must be airborne');
  assert(samples[2].state.isFlying, 'Fast flight sample must be airborne');
  assert(samples[2].state.speedActual >= 25, 'Fast flight sample must reach 25 m/s');
  assert(samples.every(sample => sample.id === expectedId), 'The hero must keep the same item until release');
  assert(duringFlight.every(frame => frame.relativeOriginM !== null && frame.relativeOriginM < 3.9), 'The item drifted away');
  assert.equal(drop.held, null, 'G must release the object');
  assert.equal(drop.currentGrip, null, 'Release must clear both contact targets');
  assert(drop.object?.pos.every(Number.isFinite), 'Released object must remain in the world');
  assert(Math.hypot(...drop.object.pos.map((value, axis) => value - samples[2].pos[axis])) > 1,
    'Released object must continue under physics');
  assert(object === 'vehicle' ? drop.object.mode !== 'held' : !drop.object.held, 'The released item must become physical');
  if (!baseline) {
    const points = [...samples.map(sample => sample.grip), ...duringFlight.map(frame => frame.grip)];
    const gaps = points.flatMap(grip => {
      assert.equal(grip?.wrists?.length, 2, 'Expose both rendered palm points');
      assert.equal(grip?.contacts?.length, 2, 'Expose both points on the visual prop surface');
      return grip.wrists.map((palm, index) => Math.hypot(...palm.map((value, axis) => value - grip.contacts[index][axis])));
    });
    result.maxGripGapM = Math.max(...gaps);
    assert(result.maxGripGapM <= maxGapM,
      model+'/'+object+' palm/contact gap '+result.maxGripGapM.toFixed(3)+' m exceeds '+maxGapM+' m');
    console.log('PASS', model, object, 'max gap', result.maxGripGapM.toFixed(3), 'm');
  } else {
    console.log('CAPTURED', model, object);
  }
}

async function legacyGenerator() {
  const page = await open(assetUrl);
  await page.evaluate(() => window.__IMPACT_DEMO__.enterTestArena());
  await page.waitForFunction(() => window.__IMPACT_DEMO__.getAssetProps()
    .some(prop => prop.id === 'arena_asset_generator' && prop.status === 'loaded'));
  const sample = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.toggleMap(true);
    const grabbed = q.grabAssetForQa('arena_asset_generator');
    q.pressActionForQa('toggleFlight', true);
    q.pressActionForQa('toggleFlight', false);
    q.pressActionForQa('jumpAscend', true);
    for (let i = 0; i < 13; ++i) q.stepDeterministicForQa(1);
    q.pressActionForQa('jumpAscend', false);
    return {grabbed, hero:q.getState(), generator:q.getAssetProps().find(item => item.id === 'arena_asset_generator')};
  });
  assert(sample.generator?.isHeld, 'The original generator must be held');
  assert(sample.hero.isFlying, 'The original generator reproduction must include takeoff');
  await page.screenshot({path:output+'/before-original-generator-takeoff.png', style:screenshotStyle});
  report.originalGenerator = {url:assetUrl, sample};
  await page.close();
}

try {
  for (const model of proceduralOnly ? ['default'] : ['default', 'h01-rig']) {
    const objects = baseline ? ['vehicle', 'small-prop'] : ['vehicle', 'small-prop', 'generator'];
    for (const object of objects) await v49Case(model, object);
  }
  if (baseline && args[1]) await legacyGenerator();
  assert.deepEqual(report.errors, []);
} finally {
  fs.writeFileSync(output+'/'+run+'.json', JSON.stringify(report, null, 2));
  await browser.close();
}
