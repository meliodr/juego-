import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const origin = process.argv[2] ?? 'http://127.0.0.1:4256/';
const dir = 'output/qa-realismo';
mkdirSync(dir,{ recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport:{ width:1280,height:800 } });
const report = { origin, errors: [] };
page.on('pageerror',e=>report.errors.push(e.message));
async function enter(entry) {
  await page.goto(new URL('?vuelo='+entry,origin).href);
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen === 'playing'
    && window.__IMPACT_DEMO__.getHeroRigForQa().visible);
}
try {
  await enter('avenida');
  report.build = await page.evaluate(() => ({ title:document.title, planetRadiusM:window.__IMPACT_DEMO__.getState().planetRadiusM }));
  report.pass = await page.evaluate(()=>{
    const g = window.__IMPACT_DEMO__;
    g.setCameraPitchForQa(0);
    g.stepDeterministicForQa(24);
    const idle = g.getFlightWakeForQa();
    g.pressActionForQa('speedUp',true); g.pressActionForQa('speedUp',false);
    g.pressActionForQa('moveForward',true); g.pressActionForQa('sprintBoost',true);
    g.stepDeterministicForQa(72);
    const low = g.getFlightWakeForQa();
    const speed = g.getState().speedActual;
    g.teleportToRegion('central',0,96,80,true); g.setCameraPitchForQa(0);
    g.pressActionForQa('moveForward',true); g.pressActionForQa('sprintBoost',true);
    g.stepDeterministicForQa(72);
    return { idle,low,high:g.getFlightWakeForQa(),speed };
  });
  assert.equal(report.pass.idle.pulses,0);
  assert(report.pass.low.pulses>0,JSON.stringify(report.pass));
  assert.equal(report.pass.low.surface,'asphalt');
  assert.equal(report.pass.high.pulses,report.pass.low.pulses);

  await enter('brecha');
  await page.screenshot({path:dir+'/aproximacion.jpg',quality:88});
  report.opening = await page.evaluate(()=>{
    const g = window.__IMPACT_DEMO__, id='central_pasaje_libreria_left_1_0', floor='central_pasaje_libreria_floor_1_0_0';
    const opposite='central_pasaje_libreria_right_1_0';
    const initial = g.getFractureForQa(id), slab=g.getFractureForQa(floor);
    const start=g.getState().pos;
    const top=slab.position.map(x=>x*(1+.5/Math.hypot(...slab.position)));
    const support=g.getSupportForQa(top);
    g.setCameraPitchForQa(0);
    g.pressActionForQa('moveForward',true); g.pressActionForQa('sprintBoost',true);
    let entryFrame = -1, exitFrame=-1;
    for(let frame=0;frame<180;frame++) {
      g.stepDeterministicForQa(1);
      if(entryFrame<0 && g.getItemBrokenState(id)) entryFrame=frame;
      if(g.getItemBrokenState(opposite)) {exitFrame=frame;break;}
    }
    g.pressActionForQa('moveForward',false); g.pressActionForQa('sprintBoost',false);
    return { initial, support, entryFrame, exitFrame, start, end:g.getState().pos, after:g.getFractureForQa(id) };
  });
  assert(report.opening.initial.solid);
  assert.equal(report.opening.support.id,'col_central_pasaje_libreria_floor_1_0_0');
  assert(report.opening.entryFrame>=0 && report.opening.exitFrame>report.opening.entryFrame,JSON.stringify(report.opening));
  assert(!report.opening.after.solid && report.opening.after.borders>0 && report.opening.after.fragments>0);
  report.saved = await page.evaluate(()=>{
    const g=window.__IMPACT_DEMO__, id='central_pasaje_libreria_left_1_0';
    g.saveGame(); g.restoreCurrentZone(); const reset=g.getFractureForQa(id);
    g.loadSavedGame(); return {reset, loaded:g.getFractureForQa(id)};
  });
  assert(report.saved.reset.solid && report.saved.reset.borders===0 && report.saved.reset.fragments===0);
  assert(report.saved.loaded.broken && !report.saved.loaded.solid && report.saved.loaded.borders>0);
  report.loadBearing = await page.evaluate(()=>{
    const g=window.__IMPACT_DEMO__, prefix='central_pasaje_libreria_', pier=prefix+'pier_1_0_0';
    g.restoreAllWorld();
    const neighboring=prefix+'floor_1_1_0';
    const checks=()=>[pier,prefix+'floor_1_0_0',prefix+'pier_2_0_0',neighboring].map(id=>g.getFractureForQa(id)?.solid);
    const before=checks();
    const launch=g.launchAtBuildingForQa({speed:106,standOffM:2.5,sectionId:pier});
    if(!launch) throw Error('Falta el pilar de la librería');
    g.pressActionForQa('moveForward',true);
    for(let i=0;i<12&&!g.getItemBrokenState(pier);i++) g.stepDeterministicForQa(1);
    const after=checks();
    g.restoreAllWorld();
    return {before,after,restored:checks()};
  });
  assert.deepEqual(report.loadBearing.before,[true,true,true,true]);
  assert.deepEqual(report.loadBearing.after,[false,false,false,true]);
  assert.deepEqual(report.loadBearing.restored,report.loadBearing.before);
  assert.deepEqual(report.errors,[]);
  console.log('PASS pasada rasante, cruce de fachadas, apoyo interior, guardado y restauración');
} finally {
  writeFileSync(dir+'/vuelo-calle.json',JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
