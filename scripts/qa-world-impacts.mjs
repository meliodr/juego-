import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const url = args.find(arg => !arg.startsWith('--')) ?? 'http://127.0.0.1:4256/';
const out = 'output/destruccion';
fs.mkdirSync(out, { recursive: true });
const report = { url, errors: [] };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 720 } });
  page.on('pageerror', e => { report.errors.push(e.message); console.error(e.message); });
  page.on('console', m => { if (m.type() === 'error') { report.errors.push(m.text()); console.error(m.text()); } });
  await page.goto(url);
  await page.getByRole('button', { name: 'Perforar la Sierra del Viento' }).click();
  await page.waitForFunction(expectRig => window.__IMPACT_DEMO__?.getHeroRigForQa().visible === expectRig, !publicBuild);
  // Pause the live simulation between checkpoints. Each manual fixed step still
  // runs the player's input, physics, world, camera and effects.
  await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.toggleMap(true);
    q.pressActionForQa('moveForward', true);
    q.pressActionForQa('sprintBoost', true);
    window.sampleRidge = () => {
      const state = q.getState();
      return { latitude: state.latDeg, pos: state.pos, speed: state.speedActual,
        rockOverhead: state.planetRadiusM + q.getTerrainElevationForQa(state.latDeg, state.lonDeg) - Math.hypot(...state.pos),
        friction: q.getFrictionForQa(), tunnels: q.getTerrainDamageForQa().tunnels.length };
    };
  });
  const shot = async name => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: `${out}/${name}.png`, style: '#ui-root,#fx-canvas{visibility:hidden!important}' });
  };
  report.interior = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    for (let i = 0; i < 600; i++) {
      q.stepDeterministicForQa(1);
      const state = window.sampleRidge();
      if (state.rockOverhead > 14 && state.tunnels) return state;
    }
    return window.sampleRidge();
  });
  await shot('interior');
  assert(report.interior.tunnels === 1 && report.interior.rockOverhead > 14, JSON.stringify(report.interior));
  assert(report.interior.friction.heat > .35 && report.interior.friction.visible);
  assert(await page.evaluate(() => window.__IMPACT_DEMO__.saveGame()));
  report.exit = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    let deepest = 0;
    for (let i = 0; i < 520; i++) {
      q.stepDeterministicForQa(1);
      const state = window.sampleRidge();
      deepest = Math.max(deepest, state.rockOverhead);
      if (state.rockOverhead < -9 && state.latitude > 24) {
        q.pressActionForQa('moveForward', false);
        q.pressActionForQa('sprintBoost', false);
        return { ...state, deepest };
      }
    }
    return { ...window.sampleRidge(), deepest };
  });
  await shot('salida');
  assert(report.exit.rockOverhead < -9 && report.exit.tunnels === 1, JSON.stringify(report.exit));
  report.load = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.restoreAllWorld();
    const empty = q.getTerrainDamageForQa();
    const loaded = q.loadSavedGame();
    q.toggleMap(true);
    return { empty, loaded, state: window.sampleRidge() };
  });
  assert(report.load.loaded && !report.load.empty.tunnels.length);
  assert(report.load.state.rockOverhead > 14 && report.load.state.tunnels === 1);
  assert(Math.hypot(...report.load.state.pos.map((v, i) => v - report.interior.pos[i])) < .25);

  await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__, tunnel = q.getTerrainDamageForQa().tunnels[0];
    const along = tunnel.start - 16, angle = along / tunnel.baseRadius;
    const dir = tunnel.up.map((up, i) => up * Math.cos(angle) + tunnel.forward[i] * Math.sin(angle));
    const lat = Math.asin(dir[1]) * 180 / Math.PI, lon = Math.atan2(dir[0], dir[2]) * 180 / Math.PI + .19;
    const altitude = tunnel.baseRadius + along * tunnel.slope - q.getState().planetRadiusM - q.getTerrainElevationForQa(lat, lon);
    q.teleportToLatLon(lat, lon, altitude, true);
    q.setCameraPitchForQa(.05);
    for (let i = 0; i < 80; i++) q.stepDeterministicForQa(1);
  });
  await shot('entrada');

  report.crater = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.teleportToLatLon(14.5, -43, 56, true);
    const before = q.getTerrainElevationForQa(14.5, -43);
    q.pressActionForQa('impactSlam', true);
    q.pressActionForQa('impactSlam', false);
    for (let i = 0; i < 260 && !q.getTerrainDamageForQa().craters.length; i++) q.stepDeterministicForQa(1);
    const state = q.getState(), damage = q.getTerrainDamageForQa();
    const after = q.getTerrainElevationForQa(state.latDeg, state.lonDeg);
    return { before, after, state, damage, ejecta: q.getCraterEjectaForQa() };
  });
  assert(report.crater.damage.craters.length === 1, JSON.stringify(report.crater));
  assert(report.crater.before - report.crater.after > 2 && report.crater.state.isFlying && !report.crater.state.isGrounded);
  assert(report.crater.ejecta.airborneAndSettled >= 10);
  await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__, s = q.getState();
    q.teleportToLatLon(s.latDeg - .62, s.lonDeg, 13, true);
    q.setCameraPitchForQa(-.59);
    for (let i = 0; i < 130; i++) q.stepDeterministicForQa(1);
  });
  await shot('crater');
  report.bounce = await page.evaluate(() => window.__IMPACT_DEMO__.getCraterEjectaForQa());
  assert(report.bounce.bounces > 0);
  report.afterRestore = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    const saved = q.saveGame();
    q.restoreCurrentZone();
    const cleared = q.getTerrainDamageForQa();
    const loaded = q.loadSavedGame();
    const restored = q.getTerrainDamageForQa();
    q.restoreAllWorld();
    return { saved, cleared, loaded, restored, elevation: q.getTerrainElevationForQa(14.5, -43) };
  });
  assert(report.afterRestore.saved && report.afterRestore.loaded);
  assert.equal(report.afterRestore.cleared.craters.length, 0);
  assert.equal(report.afterRestore.restored.craters.length, 1);
  assert(Math.abs(report.afterRestore.elevation - report.crater.before) < .02);
  report.avenue = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.toggleMap(true);
    q.teleportToRegion('central', 0, 35, -81, true);
    q.pressActionForQa('impactSlam', true);
    q.pressActionForQa('impactSlam', false);
    for (let i = 0; i < 150 && !q.getPavementScarsForQa().length; i++) q.stepDeterministicForQa(1);
    return { marks: q.getPavementScarsForQa(), ground: q.getTerrainDamageForQa(), state: q.getState() };
  });
  assert(report.avenue.marks.length === 1 && report.avenue.ground.craters.length === 0, JSON.stringify(report.avenue));
  assert.deepEqual(report.errors, []);
} finally {
  fs.writeFileSync(`${out}/vuelo-e-impacto.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
console.log(JSON.stringify({ inside:report.interior.rockOverhead, deepest:report.exit.deepest,
  heat:report.interior.friction.heat, crater:report.crater.damage.craters[0], errors:report.errors }));
