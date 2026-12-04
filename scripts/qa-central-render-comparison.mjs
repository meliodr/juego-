import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [baseline = 'http://127.0.0.1:4207/', candidate = 'http://127.0.0.1:4256/'] = process.argv.slice(2);
const output = 'output/destruccion';
mkdirSync(output, { recursive: true });
const results = [];
const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const viewport = { width: 1280, height: 800 };
const scenes = [
  { name: 'Avenida Central', x: 3.5, y: .4, z: -181, flying: false, pitch: .22 },
  { name: 'Vista de las torres', x: 8, y: 91, z: -322, flying: true, pitch: .015 },
];
try {
  for (const version of ['base', 'candidate', 'candidate', 'base']) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      let state = 582;
      Math.random = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
    });
    await page.goto(version === 'base' ? baseline : candidate);
    await page.waitForFunction(() => window.__IMPACT_DEMO__);
    await page.evaluate(() => {
      const game = window.__IMPACT_DEMO__;
      game.startSandbox();
      game.toggleMap(true);
    });
    await page.waitForFunction(() => {
      const game = window.__IMPACT_DEMO__;
      return game.getHeroRigForQa().visible && game.getBahiaPilot().status === 'ready';
    });
    for (const scene of scenes) {
      const data = await page.evaluate(async ({ x, y, z, flying, pitch }) => {
        const game = window.__IMPACT_DEMO__;
        game.teleportToRegion('central', x, y, z, flying);
        const [px, , pz] = game.getState().pos;
        game.setWorldTimeForQa(7.6 + Math.atan2(pz, px) * 12 / Math.PI);
        game.setCameraPitchForQa(pitch);
        for (let i = 0; i < 12; i++) game.stepDeterministicForQa(1);
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
        for (let i = 0; i < 8; i++) await nextFrame();
        const samples = [];
        for (let i = 0; i < 16; i++) {
          await nextFrame();
          samples.push(game.getRenderInfo());
        }
        const canvas = document.querySelector('#game-canvas');
        return { samples, camera: game.getCameraState(), size: [canvas.width, canvas.height],
          region: game.getRegionStatus(), friction: game.getFrictionForQa?.().heat ?? 0 };
      }, scene);
      assert.equal(data.friction, 0);
      const ref = results.find(row => row.scene === scene.name);
      if (ref) {
        const dist = Math.hypot(...data.camera.pos.map((v, i) => v - ref.camera.pos[i]));
        assert(dist < .02, `Cámara distinta por ${dist} m`);
        assert.deepEqual(data.size, ref.size);
        assert.deepEqual(data.region.loaded, ref.region.loaded);
      }
      const median = key => data.samples.map(sample => sample[key]).sort((a, b) => a - b)[8];
      results.push({ version, scene: scene.name, calls: median('calls'), triangles: median('triangles'), ...data });
      console.log(JSON.stringify({ version, scene: scene.name, calls: median('calls'), triangles: median('triangles') }));
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  writeFileSync(`${output}/central-render.json`, JSON.stringify({ baseline, candidate, viewport, results, errors }, null, 2));
}
