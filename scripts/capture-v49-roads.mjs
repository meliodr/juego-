import fs from 'node:fs';
import { chromium } from 'playwright-core';

// The position audited in the V48 road geometry, before changing the roadway.
const [x, y, z] = [-1344.2018593525415, 401.8350077684397, 34.29209169050544];
const length = Math.hypot(x, y, z);
const latitude = Math.asin(y / length) * 180 / Math.PI;
const longitude = Math.atan2(x, z) * 180 / Math.PI;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
fs.mkdirSync('output/v49/captures', { recursive: true });
try {
  for (const [version, port] of [['v48', 4175], ['v49', 4177]]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__IMPACT_DEMO__?.getBahiaPilot?.().status === 'ready');
    await page.evaluate(({ latitude, longitude }) => {
      const qa = window.__IMPACT_DEMO__;
      qa.startSandbox();
      qa.setWorldTimeForQa(16.9);
      qa.teleportToLatLon(latitude, longitude, 65, true);
      qa.setCameraPitchForQa(-1.05);
    }, { latitude, longitude });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `output/v49/captures/road-cumbre-canon-${version}.png` });
    console.log(version, 'road screenshot', errors);
    await page.close();
  }
} finally {
  await browser.close();
}
