import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const output = 'output/v53/planet';
const saveKey = 'impact_beyond_sandbox_save_v3';
const report = {views:[], routes:[], migration:null, errors:[], verified:false};
const browser = await chromium.launch({channel:'chrome',headless:true});
fs.mkdirSync(output,{recursive:true});

async function open(port, query='') {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') report.errors.push(entry.text()); });
  await page.addInitScript(() => {
    let seed = 53072;
    Math.random = () => {
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      return seed/4294967296;
    };
  });
  await page.goto('http://127.0.0.1:' + port + '/' + query);
  await page.waitForFunction(() => ['ready','unavailable'].includes(window.__IMPACT_DEMO__?.getBahiaPilot().status));
  return page;
}

const views = [
  {key:'montana', latLon:[15.5,-45,74], pitch:0.12, localHour:15},
  {key:'costa', region:['puerto_delta',62,9,-105,true], pitch:-0.48, localHour:14.5},
  {key:'ciudad-dia', region:['central',4,0.55,-76,false], pitch:0.06, localHour:14},
  {key:'ciudad-ocaso', region:['central',4,0.55,-76,false], pitch:0.06, localHour:17.7},
];
const cleanHud = '#ui-root,#hud-root,#ui,#fx-canvas{visibility:hidden!important}';

try {
  let oldSave;
  for (const [version,port] of [[52,4183],[53,4184]]) {
    const page = await open(port);
    await page.evaluate(() => window.__IMPACT_DEMO__.startSandbox());
    for (const view of views) {
      await page.evaluate(({latLon,region,pitch,localHour}) => {
        const q = window.__IMPACT_DEMO__;
        if (region) q.teleportToRegion(...region);
        else {
          const [lat,lon,absoluteAltitude] = latLon;
          q.teleportToLatLon(lat,lon,0,true);
          const groundAltitude = Math.hypot(...q.getState().pos)-1400;
          q.teleportToLatLon(lat,lon,absoluteAltitude-groundAltitude,true);
        }
        const [x,,z] = q.getState().pos;
        const noon = 6 + Math.atan2(z,x)*12/Math.PI;
        q.setWorldTimeForQa(noon+localHour-12);
        q.setCameraPitchForQa(pitch);
      },view);
      await page.waitForTimeout(650);
      await page.screenshot({path:output+'/v'+version+'-'+view.key+'.png',style:cleanHud});
      const capture = await page.evaluate(() => {
        const q = window.__IMPACT_DEMO__;
        return {camera:q.getCameraState(),render:q.getRenderInfo(),lighting:q.getLightingForQa?.() ?? null};
      });
      report.views.push({version,key:view.key,...capture});
    }

    if (version === 52) {
      oldSave = await page.evaluate(key => {
        const q = window.__IMPACT_DEMO__;
        q.teleportToLatLon(25,-45,0.15,false);
        q.saveGame();
        return localStorage.getItem(key);
      },saveKey);
      assert(oldSave);
    } else {
      report.migration = await page.evaluate(({key,data}) => {
        const q = window.__IMPACT_DEMO__;
        localStorage.setItem(key,data);
        if (!q.loadSavedGame()) throw new Error('Guardado V52 inaccesible.');
        const before = Math.hypot(...JSON.parse(data).position);
        const after = Math.hypot(...q.getState().pos);
        return {deltaM:after-before,clearanceM:after-1400-q.getTerrainElevationForQa(25,-45)};
      },{key:saveKey,data:oldSave});
      assert(report.migration.deltaM > 100);
      assert(report.migration.clearanceM >= 0.1);
    }
    await page.close();
  }

  const light = key => report.views.find(view=>view.version===53 && view.key===key).lighting;
  assert(light('ciudad-dia').shadow.casts);
  assert(light('montana').shadow.halfWidth > light('ciudad-dia').shadow.halfWidth);
  assert(light('ciudad-dia').shadow.texelM < 0.12);
  assert(light('ciudad-dia').sun > light('ciudad-ocaso').sun);

  for (const route of ['montana','ladera','costa','bosque','bosque-aire']) {
    const page = await open(4184,'?v53='+route);
    await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing');
    const state = await page.evaluate(()=>window.__IMPACT_DEMO__.getState());
    assert(state.pos.every(Number.isFinite));
    assert.equal(state.isFlying,!['bosque','ladera'].includes(route));
    if (route.startsWith('bosque') || route==='ladera') {
      await page.waitForTimeout(700);
      await page.screenshot({path:output+'/v53-'+route+'.png',style:cleanHud});
    }
    report.routes.push({route,flying:state.isFlying,lat:state.latDeg,lon:state.lonDeg});
    await page.close();
  }
  assert.deepEqual(report.errors,[]);
  report.verified=true;
} finally {
  await browser.close();
  fs.writeFileSync(output+'/results.json',JSON.stringify(report,null,2));
}
console.log(JSON.stringify({verified:report.verified,views:report.views.length,migration:report.migration,routes:report.routes}));
