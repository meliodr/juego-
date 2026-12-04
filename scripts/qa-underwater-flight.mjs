import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const base = args.find(arg => !arg.startsWith('--')) ?? 'http://127.0.0.1:4256/';
const out = 'output/inmersion';
fs.mkdirSync(out, {recursive: true});
const report = { errors: [] }, browser = await chromium.launch({channel:'chrome', headless:true});
try {
  const page = await browser.newPage({viewport:{width:1280,height:720}});
  // Keep this snapshot of the development build stable during the two independent runs.
  await page.routeWebSocket(/.*/, () => {});
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') report.errors.push(m.text()); });
  const open = async entry => {
    await page.goto(new URL('?prueba=' + entry, base).href);
    await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState().screen === 'playing');
    await page.waitForFunction(expectRig => window.__IMPACT_DEMO__?.getHeroRigForQa().visible === expectRig, !publicBuild);
    await page.evaluate(() => window.__IMPACT_DEMO__.toggleMap(true));
  };
  const shot = async name => {
    // A bulk simulation call advances the camera once. Let the chase camera
    // settle to the hero at the end of a long descent before recording the view.
    await page.evaluate(() => {
      const q=window.__IMPACT_DEMO__;
      for(let frame=0;frame<60;frame++) q.stepDeterministicForQa(1);
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path:out+'/'+name+'.png', style:'#ui-root,#fx-canvas{visibility:hidden!important}' });
  };
  await open('inmersion');
  report.coast = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__, state = () => {
      const s = q.getState(); return { flying:s.isFlying, depth:s.planetRadiusM-Math.hypot(...s.pos), altitude:s.altitudeM, speed:s.speedActual };
    };
    const start = state();
    q.pressActionForQa('descend', true);
    for (let i=0; i<200 && state().depth < 3.4; i++) q.stepDeterministicForQa(1);
    q.pressActionForQa('descend', false); q.pressActionForQa('airBrake', true); q.stepDeterministicForQa(36); q.pressActionForQa('airBrake', false);
    return { start, immersed:state(), camera:q.getCameraState() };
  });
  assert(report.coast.start.depth < 0 && report.coast.immersed.depth > 3 && report.coast.immersed.flying);
  await shot('costa-desde-el-agua');
  report.coast.exit = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__; q.pressActionForQa('jumpAscend', true); q.stepDeterministicForQa(76); q.pressActionForQa('jumpAscend', false);
    const s = q.getState(); return { height:Math.hypot(...s.pos)-s.planetRadiusM, flying:s.isFlying };
  });
  assert(report.coast.exit.height > 2 && report.coast.exit.flying);
  report.freighter = await page.evaluate(() => {
    const q=window.__IMPACT_DEMO__, radius=q.getState().planetRadiusM;
    q.teleportToRegion('puerto_delta',42,-6, -104,true);
    q.pressActionForQa('jumpAscend',true); q.stepDeterministicForQa(100); q.pressActionForQa('jumpAscend',false);
    const underside=q.getState();
    q.teleportToRegion('puerto_delta',42,9, -104,true);
    q.pressActionForQa('descend',true); q.stepDeterministicForQa(100); q.pressActionForQa('descend',false);
    const skim=q.getState();
    q.pressActionForQa('toggleFlight',true); q.pressActionForQa('toggleFlight',false); q.stepDeterministicForQa(12);
    const deck=q.getState(), support=q.getSupportForQa(deck.pos);
    return { belowHullDepth:radius-Math.hypot(...underside.pos), underFlying:underside.isFlying,
      skimFlying:skim.isFlying && !skim.isGrounded,
      deckId:support.id, deckGrounded:deck.isGrounded, deckHeight:Math.hypot(...deck.pos)-radius };
  });
  assert(report.freighter.underFlying && report.freighter.belowHullDepth>4.1 && report.freighter.skimFlying && report.freighter.deckGrounded);
  assert(report.freighter.deckId.startsWith('ship_sur_hull'));

  await open('abisal');
  report.deep = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    const state = () => { const s=q.getState(); return { depth:s.planetRadiusM-Math.hypot(...s.pos), floor:s.altitudeM, speed:s.speedActual,
      latitude:s.latDeg, longitude:s.lonDeg, pos:s.pos, flying:s.isFlying }; };
    // Cross from air using the gameplay dive and normal descent controls.
    q.teleportToLatLon(-35,-110,9,true); q.setCameraPitchForQa(0);
    q.pressActionForQa('impactSlam',true); q.pressActionForQa('impactSlam',false);
    for (let i=0;i<70 && state().depth<1;i++) q.stepDeterministicForQa(1);
    const crossed=state();
    q.pressActionForQa('descend',true);
    for (let i=0;i<500 && state().depth<49;i++) q.stepDeterministicForQa(1);
    q.pressActionForQa('descend',false); q.pressActionForQa('airBrake',true); q.stepDeterministicForQa(40); q.pressActionForQa('airBrake',false);
    const suspended = state(), saved=q.saveGame();
    q.restoreAllWorld(); const loaded=q.loadSavedGame(); q.toggleMap(true);
    const restored=state();
    const run = (under, brake) => {
      q.teleportToLatLon(-35,-110,under ? -46 : 22,true); q.setCameraPitchForQa(0);
      q.pressActionForQa('moveForward',true); q.stepDeterministicForQa(120); q.pressActionForQa('moveForward',false);
      const cruise=state();
      if (brake) q.pressActionForQa('airBrake',true);
      q.stepDeterministicForQa(12);
      if (brake) q.pressActionForQa('airBrake',false);
      return { cruise:cruise.speed, residual:state().speed, drift:Math.hypot(...state().pos.map((p,i)=>p-cruise.pos[i])) };
    };
    const air=run(false,false), coasting=run(true,false), braking=run(true,true);
    q.teleportToLatLon(-35,-110,-45,true); q.setCameraPitchForQa(-.12);
    q.pressActionForQa('descend',true); q.stepDeterministicForQa(400); q.pressActionForQa('descend',false);
    const floor=state();
    q.pressActionForQa('jumpAscend',true); q.stepDeterministicForQa(33); q.pressActionForQa('jumpAscend',false);
    q.pressActionForQa('airBrake',true); q.stepDeterministicForQa(32); q.pressActionForQa('airBrake',false);
    return { crossed, suspended, saved, loaded, restored, air, coasting, braking, floor, aboveFloor:state() };
  });
  const d=report.deep;
  assert(d.crossed.flying && d.crossed.depth>0,'entrada con picado desde el aire');
  assert(d.suspended.depth>46 && d.suspended.flying && d.suspended.floor>30);
  assert(d.saved && d.loaded && Math.abs(d.suspended.depth-d.restored.depth)<.05 && d.restored.flying);
  assert(d.coasting.cruise < d.air.cruise*.7 && d.coasting.cruise>8,'resistencia al avance bajo el agua');
  assert(d.coasting.residual > d.braking.residual*3 && d.coasting.drift>d.braking.drift*1.5,'inercia y freno activos');
  assert(d.floor.depth>95 && d.floor.flying && d.floor.floor<.1 && d.aboveFloor.floor>3);
  await shot('cuenca-profunda');
  assert.deepEqual(report.errors,[]);
} finally {
  fs.writeFileSync(out+'/vuelo.json',JSON.stringify(report,null,2));
  await browser.close();
}
console.log(JSON.stringify(report,null,2));
