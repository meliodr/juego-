import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const v50 = process.argv[2] ?? 'http://127.0.0.1:4180/?v50=central';
const v49 = process.argv[3] ?? 'http://127.0.0.1:4177/?v49=1';
const directory = 'output/v50/map';
const viewport = { width: 1440, height: 900 };
const locations = [
  'Central', 'Forja Sur', 'Cumbre Alta', 'Puerto Delta', 'Vértice Norte',
  'Bazar del Alba', 'Estación Meridiana', 'Zona de Pruebas',
  'Paso Polar Norte', 'Paso Polar Sur', 'Pueblo Mirador del Este', 'Aldea del Cañón',
];

fs.mkdirSync(directory, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const report = { v49, v50, pass: false, errors: [] };

async function enter(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__IMPACT_DEMO__));
  await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    if (qa.getState().screen === 'menu') qa.startSandbox();
  });
  await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().screen === 'playing');
}

async function openMap(page) {
  await page.keyboard.press('m');
  await page.locator('#world-map-canvas').waitFor({ state: 'visible' });
}

try {
  const original = await browser.newPage({viewport});
  await enter(original, v49);
  await openMap(original);
  await original.screenshot({ path: directory + '/v49-atlas.png' });
  await original.close();

  const page = await browser.newPage({viewport});
  page.on('pageerror', error => report.errors.push(error.message));
  await page.addInitScript(() => {
    window.__ATLAS_LABELS_FOR_QA__ = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y, ...rest) {
      if (this.canvas.width === 960 && this.canvas.height === 560 && this.textAlign === 'left') {
        window.__ATLAS_LABELS_FOR_QA__.push({ label, x, y, width: this.measureText(label).width });
      }
      return original.call(this, label, x, y, ...rest);
    };
  });
  await enter(page, v50);
  await openMap(page);
  const canvas = page.locator('#world-map-canvas');
  const before = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  const labels = await page.evaluate(() => window.__ATLAS_LABELS_FOR_QA__);
  const cityLabels = labels.filter(label => locations.includes(label.label));
  assert.deepEqual(cityLabels.map(({label}) => label).sort(), locations.slice().sort());
  for (const a of cityLabels) {
    assert(a.x >= 0 && a.x + a.width <= 960 && a.y >= 5 && a.y <= 555,
      a.label + ' sale de los límites del mapa');
    for (const b of cityLabels) {
      if (a === b) continue;
      const collision = Math.abs(a.y - b.y) < 15 && a.x < b.x + b.width && a.x + a.width > b.x;
      assert(!collision, a.label + ' se solapa con ' + b.label);
    }
  }
  report.labels = cityLabels;
  assert.equal(await page.locator('.map-destination').count(), 8);
  const histogram = await canvas.evaluate(el => {
    const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    const colors = new Set();
    let roads = 0, bridges = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      colors.add((r << 16) + (g << 8) + b);
      if (Math.abs(r - 230) + Math.abs(g - 205) + Math.abs(b - 162) < 12) roads++;
      if (Math.abs(r - 143) + Math.abs(g - 221) + Math.abs(b - 237) < 12) bridges++;
    }
    return { distinctColors: colors.size, roads, bridges };
  });
  assert(histogram.distinctColors > 500 && histogram.roads > 100 && histogram.bridges > 10,
    'El atlas debe mostrar terreno, carreteras y puentes diferenciados');
  report.histogram = histogram;

  const cityPins = [];
  for (const [id, location, type] of [
    ['central', 'Central', 'Metrópolis'],
    ['forja_sur', 'Forja Sur', 'Industrial'],
    ['puerto_delta', 'Puerto Delta', 'Marítima'],
    ['bazar_alba', 'Bazar del Alba', 'Comercial'],
    ['cumbre_alta', 'Cumbre Alta', 'Montaña'],
  ]) {
    const target = page.locator('[data-city=' + id + ']');
    assert((await target.innerText()).includes(type));
    await target.click();
    const { customMarker, ...after } = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
    assert(customMarker.label.startsWith(location));
    assert.deepEqual(after.pos, before.pos, 'El selector debe fijar un destino sin teletransportar');
    cityPins.push({ id, label: customMarker.label, lat: customMarker.latDeg, lon: customMarker.lonDeg });
  }
  report.cityPins = cityPins;
  await page.screenshot({ path: directory + '/v50-atlas.png' });

  const bounds = await canvas.boundingBox();
  await page.mouse.click(bounds.x + bounds.width * 0.67, bounds.y + bounds.height * 0.42);
  const {customMarker} = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  assert(Math.abs(customMarker.latDeg - 14.4) < 0.75 && Math.abs(customMarker.lonDeg - 61.2) < 0.75);
  report.canvasPin = { lat: customMarker.latDeg, lon: customMarker.lonDeg };
  await page.locator('#btn-clear-marker').click();
  assert.equal(await page.evaluate(() => window.__IMPACT_DEMO__.getState().customMarker), null);
  await page.locator('#btn-map-activities').click();
  assert(await page.locator('#map-activities').isVisible());
  assert(await page.locator('#map-act-list .act-item').count() > 0);
  await page.locator('#btn-map-destinations').click();
  await page.setViewportSize({ width: 630, height: 820 });
  const fits = await page.locator('.map-card').evaluate(el => el.scrollWidth <= el.clientWidth + 2);
  assert(fits, 'El panel del mapa desborda horizontalmente');
  await page.screenshot({ path: directory + '/v50-atlas-compacto.png' });
  await page.setViewportSize(viewport);
  await page.keyboard.press('m');
  await page.locator('#minimap-canvas').waitFor({ state: 'visible' });
  await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    qa.teleportToRegion('puerto_delta', 58, 29, -26, true);
    qa.setCameraPitchForQa(-0.3);
  });
  await page.waitForTimeout(1100);
  await page.screenshot({ path: directory + '/v50-minimapa-costa.png' });
  assert.deepEqual(report.errors, []);
  report.pass = true;
} finally {
  fs.writeFileSync(directory + '/results.json', JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
