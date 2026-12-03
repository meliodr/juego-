import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const destination = 'output/v49-art';
const views = [
  {name:'street', x:51, y:0.6, z:14, flying:false, time:15, pitch:-0.02},
  {name:'low-flight', x:56, y:3.5, z:6, flying:true, time:15, pitch:-0.16},
  {name:'overhead', x:58, y:12, z:4, flying:true, time:15, pitch:-0.24},
  {name:'dusk', x:51, y:0.6, z:14, flying:false, time:19, pitch:-0.02},
];

fs.mkdirSync(destination,{recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true});
const results = [];
try {
  for (const [version, port] of [['v48',4175], ['v49',4177]]) {
    const page = await browser.newPage({viewport:{width:1280,height:720}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + port + '/');
    await page.waitForFunction(() => window.__IMPACT_DEMO__?.getBahiaPilot().status === 'ready');
    await page.evaluate(() => window.__IMPACT_DEMO__.startSandbox());
    for (const view of views) {
      await page.evaluate(({x,y,z,flying,time,pitch}) => {
        const game = window.__IMPACT_DEMO__;
        game.setWorldTimeForQa(time);
        game.teleportToRegion('puerto_delta',x,y,z,flying);
        game.setCameraPitchForQa(pitch);
      },view);
      await page.waitForTimeout(950);
      await page.screenshot({path:destination + '/' + version + '-' + view.name + '.png'});
    }
    let colliderCount = 0;
    if (version === 'v49') {
      await page.keyboard.press('F3');
      colliderCount = await page.evaluate(() => {
        const boxes = window.__IMPACT_DEMO__.getPuertoColliderViewForQa();
        const layer = document.createElement('canvas');
        layer.width = innerWidth;
        layer.height = innerHeight;
        layer.style.cssText = 'position:fixed;inset:0;z-index:10000;pointer-events:none';
        document.body.append(layer);
        const context = layer.getContext('2d');
        context.strokeStyle = '#5fff9b';
        context.lineWidth = 1.3;
        for (const {corners} of boxes) {
          context.beginPath();
          for (let i = 0; i < 8; i++) for (const axis of [1,2,4]) {
            if (i & axis) continue;
            const from = corners[i], to = corners[i | axis];
            if (!from || !to) continue;
            context.moveTo((from[0]+1)*innerWidth/2, (1-from[1])*innerHeight/2);
            context.lineTo((to[0]+1)*innerWidth/2, (1-to[1])*innerHeight/2);
          }
          context.stroke();
        }
        return boxes.length;
      });
      assert(colliderCount > 0, 'La vista de depuración no encontró colisiones del puerto');
      await page.screenshot({path:destination + '/v49-colliders.png'});
    }
    results.push({version, colliderCount, errors,
      report:await page.evaluate(() => window.__IMPACT_DEMO__.getPuertoArtForQa?.() ?? null)});
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  fs.writeFileSync(destination + '/browser.json',JSON.stringify({viewport:'1280x720',views,results},null,2));
}
