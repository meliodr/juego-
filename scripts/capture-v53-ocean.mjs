import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const destination = 'output/v53/ocean';
fs.mkdirSync(destination, {recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true});
const captures = [
  { name:'puerto-shallows', region:'puerto_delta', position:[62, 24, -80, true], pitch:-.85, localHour:13.4, supportsWater:true },
  { name:'puerto-coast', region:'puerto_delta', position:[62, 9, -105, true], pitch:-.48, localHour:13.4, supportsWater:true },
  { name:'basin', latLon:[-35, -110, 45, true], pitch:-.64, localHour:13.4, supportsWater:true },
  { name:'puerto-dusk', region:'puerto_delta', position:[62, 12, -159, true], pitch:-.20, localHour:18.1, supportsWater:true },
];
const ports = [
  {version:'v52', port:Number(process.env.OCEAN_BASELINE_PORT || 4183)},
  {version:'v53', port:Number(process.env.OCEAN_PREVIEW_PORT || 4184)},
];
const filter = process.argv[2];
const results = [];
try {
  for (const {version, port} of ports.filter(row => !filter || row.version === filter)) {
    const page = await browser.newPage({ viewport:{width:1440,height:900} });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', entry => {
      if (entry.type() === 'error') errors.push(entry.text());
    });
    await page.addInitScript(() => {
      let seed = 1964;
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
    for (const capture of captures) {
      await page.evaluate(({region,position,latLon,pitch,localHour}) => {
        const game = window.__IMPACT_DEMO__;
        if (region) game.teleportToRegion(region, ...position);
        else game.teleportToLatLon(...latLon);
        game.setCameraPitchForQa(pitch);
        const [x,,z] = game.getState().pos;
        const noon = 6 + Math.atan2(z,x) * 12 / Math.PI;
        game.setWorldTimeForQa(localHour + noon - 12);
      }, capture);
      await page.waitForTimeout(800);
      const state = await page.evaluate(() => {
        const game = window.__IMPACT_DEMO__;
        const position = game.getState().pos;
        return { render:game.getRenderInfo(), camera:game.getCameraState(), support:game.getSupportForQa(position) };
      });
      if (capture.supportsWater) assert.equal(state.support.surface, 'water', capture.name);
      const path = destination + '/' + version + '-' + capture.name + '.png';
      await page.screenshot({path, style:'#ui-root, #fx-canvas, #ui, #hud-root {visibility:hidden!important}'});
      results.push({version, ...capture, path, ...state});
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  fs.writeFileSync(destination + '/' + (filter || 'comparison') + '-captures.json', JSON.stringify(results, null, 2) + '\n');
}
console.log(JSON.stringify(results.map(({version, name, support, path}) => ({version, name, support, path})), null, 2));
