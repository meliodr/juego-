import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const output = 'output/v50/cityscape';
const onlyLighting = process.argv.includes('--lighting-only');
const views = [
  {name:'puerto-street', region:'puerto_delta', x:51, y:0.6, z:14, air:false, localHour:14.5, pitch:-0.02},
  {name:'central-street', region:'central', x:4, y:0.55, z:-78, air:false, localHour:13.6, pitch:0.23, opposite:true},
  {name:'central-skyline', region:'central', x:8, y:91, z:-322, air:true, localHour:14.5, pitch:0.015},
  {name:'central-dusk', region:'central', x:8, y:91, z:-322, air:true, localHour:18.5, pitch:0.015},
  {name:'forja-industrial', region:'forja_sur', x:50, y:46, z:11, air:true, localHour:14, pitch:-0.24, opposite:true},
  {name:'alba-market', region:'bazar_alba', x:73, y:18, z:27, air:true, localHour:15, pitch:-0.21, opposite:true},
  {name:'alba-street', region:'bazar_alba', x:69, y:0.64, z:-7, air:false, localHour:15, pitch:0.06, opposite:true},
];
const effectOnlyViews = [views[0], views[2]];
const selected = onlyLighting ? effectOnlyViews : views;

fs.mkdirSync(output, {recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true});
const results = [];
let playability = null;
try {
  for (const [version, port] of [['v49',4177], ['v50',4180]]) {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', entry => {
      if (entry.type() === 'error') errors.push(entry.text());
    });
    await page.addInitScript(() => {
      let seed = 64;
      Math.random = () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
    });
    await page.goto('http://127.0.0.1:' + port + '/');
    await page.waitForFunction(() => {
      const status = window.__IMPACT_DEMO__?.getBahiaPilot().status;
      return status === 'ready' || status === 'unavailable';
    });
    await page.evaluate(() => window.__IMPACT_DEMO__.startSandbox());
    for (const view of selected) {
      await page.evaluate(({region,x,y,z,air,localHour,pitch,opposite}) => {
        const game = window.__IMPACT_DEMO__;
        game.teleportToRegion(region,x,y,z,air);
        if (opposite) {
          const initial = navigator.getGamepads;
          try {
            const pad = {connected:true, axes:[0,0,1,0], buttons:[]};
            Object.defineProperty(navigator, 'getGamepads', {configurable:true, value:()=>[pad]});
            for (let i = 0; i < 102; i++) game.processGamepadForQa(1/60);
          } finally {
            Object.defineProperty(navigator, 'getGamepads', {configurable:true, value:initial});
          }
        }
        game.setCameraPitchForQa(pitch);
        const [px,,pz] = game.getState().pos;
        const noon = 6 + Math.atan2(pz,px) * 12 / Math.PI;
        game.setWorldTimeForQa(localHour + noon - 12);
      }, view);
      await page.waitForTimeout(750);
      const state = await page.evaluate(() => {
        const game = window.__IMPACT_DEMO__;
        return { render:game.getRenderInfo(), camera:game.getCameraState(), region:game.getRegionStatus() };
      });
      await page.screenshot({path:output + '/' + version + '-' + view.name + '.png',
        style:'#ui-root, #fx-canvas, #ui, #hud-root {visibility:hidden!important}'});
      results.push({version, ...view, ...state});
    }
    if (version === 'v50' && !onlyLighting) {
      const districts = await page.evaluate(() => window.__IMPACT_DEMO__.getCityDistrictsForQa());
      assert.equal(districts.find(d => d.regionId === 'central').landmarks.filter(l => l.height >= 90).length, 5);
      assert(districts.some(d => d.regionId === 'forja_sur'));
      assert(districts.some(d => d.regionId === 'bazar_alba'));
      const arrivals = [];
      for (const [route, region, city] of [['1','central','Central'], ['forja','forja_sur','Forja Sur'], ['alba','bazar_alba','Bazar del Alba']]) {
        await page.goto(`http://127.0.0.1:${port}/?v50=${route}`);
        await page.waitForFunction(({region,city}) => {
          const game = window.__IMPACT_DEMO__;
          return game?.getState().screen === 'playing' && game.getRegionStatus().loaded.includes(region)
            && document.querySelector('#hud-city-name')?.textContent === city;
        }, {region, city});
        const arrival = await page.evaluate(() => ({position:window.__IMPACT_DEMO__.getState().pos,
          city:document.querySelector('#hud-city-name')?.textContent}));
        arrivals.push({route, ...arrival});
      }
      playability = {arrivals, roof:await page.evaluate(() => {
        const game = window.__IMPACT_DEMO__;
        const tower = game.getCityDistrictsForQa().find(d => d.regionId === 'central').landmarks[0];
        game.toggleMap(true);
        if (!game.flyAboveLandmarkForQa(tower.id)) throw new Error('No se pudo iniciar el vuelo sobre la torre');
        game.pressActionForQa('toggleFlight', true);
        game.pressActionForQa('toggleFlight', false);
        for (let frame = 0; frame < 116; frame++) game.stepDeterministicForQa(1);
        const state = game.getState();
        return {name:tower.name, grounded:state.isGrounded, altitude:state.altitudeM,
          expected:tower.colliderId, support:game.getSupportForQa(state.pos).id};
      })};
      assert(playability.roof.grounded, 'El héroe debe aterrizar en la azotea');
      assert.equal(playability.roof.support, playability.roof.expected);
      await page.goto(`http://127.0.0.1:${port}/?v50=1&hero=rig`);
      await page.waitForFunction(() => {
        const game = window.__IMPACT_DEMO__;
        return game?.getState().screen === 'playing' && game.getHeroRigForQa().visible;
      });
      await page.waitForTimeout(500);
      await page.screenshot({path:output + '/v50-h01-central.png',
        style:'#ui-root, #fx-canvas, #ui, #hud-root {visibility:hidden!important}'});
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  fs.writeFileSync(output + '/captures.json',JSON.stringify({viewport:'1440x900',results,playability},null,2));
}
