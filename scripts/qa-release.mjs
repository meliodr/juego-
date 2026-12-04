import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const publicBuild = process.argv.includes('--public');
const saveKey = 'impact_beyond_sandbox_save_v3';
const out = 'output/qa-release';
const report = { url, publicBuild, checks: {}, errors: [], privateModelRequests: [] };
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on('pageerror', error => report.errors.push(error.message));
page.on('console', message => {
  if (message.type() === 'error') report.errors.push(message.text());
});
page.on('request', request => {
  if (/(H01-muscular|Bahia_Vector_V47R_Malecon_18_piezas)\.glb$/.test(request.url())) {
    report.privateModelRequests.push(request.url());
  }
});
mkdirSync(out, { recursive: true });

async function open(query = '') {
  const address = new URL(url);
  address.search = query;
  await page.goto(address.href);
  await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState());
}

const getState = () => page.evaluate(() => window.__IMPACT_DEMO__.getState());
const waitForPlaying = () => page.waitForFunction(() => window.__IMPACT_DEMO__.getState().screen === 'playing');

try {
  await open();
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(await page.title(), 'IMPACT: BEYOND ' + version);
  await page.locator('#btn-play').click();
  await waitForPlaying();
  assert.equal((await getState()).isFlying, false);
  if (!publicBuild) await page.waitForFunction(() => window.__IMPACT_DEMO__.getHeroRigForQa().visible);
  assert.equal(await page.evaluate(() => window.__IMPACT_DEMO__.getHeroRigForQa().visible), !publicBuild);
  await page.keyboard.press('KeyM');
  const destinations = await page.locator('#map-destination-list .map-travel')
    .evaluateAll(buttons => buttons.map(button => button.dataset.travel).sort());
  assert.deepEqual(destinations, [
    'central', 'forja_sur', 'cumbre_alta', 'puerto_delta', 'vertice_norte', 'bazar_alba',
    'estacion_meridiana', 'zona_pruebas', 'paso_polar_norte', 'paso_polar_sur',
    'archipielago_este', 'canon_oeste', 'costa_ambar', 'altos_de_lumbre', 'villa_olivar', 'nova_austral',
  ].sort());
  await page.locator('#btn-map-landmarks').click();
  const landmarks = await page.locator('#map-landmark-list .map-travel')
    .evaluateAll(buttons => buttons.map(button => button.dataset.travel).sort());
  assert.deepEqual(landmarks, ['volcano', ...Array.from({length:9}, (_, i) => `world_site_${i}`)].sort());
  await page.locator('#btn-map-activities').click();
  assert.ok(await page.locator('#map-act-list .act-item').count() > 0);
  assert.equal(await page.locator('#map-landmarks').isVisible(), false);
  await page.screenshot({ path: `${out}/${publicBuild ? 'github' : 'completa'}-atlas.png` });
  await page.locator('#btn-map-destinations').click();
  await page.getByRole('button', { name: 'Viajar a Forja Sur', exact: true }).click();
  await waitForPlaying();
  assert.ok((await getState()).isFlying);
  report.checks.atlas = { destinations, landmarks, travel: 'Forja Sur' };

  await page.keyboard.press('Escape');
  await page.locator('#btn-save').click();
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), saveKey);
  assert.equal(saved.version, 3);
  await open();
  await page.locator('#btn-load').click();
  await waitForPlaying();
  const loaded = await getState();
  assert.ok(Math.hypot(...loaded.pos.map((axis, i) => axis - saved.position[i])) < 1);
  await page.evaluate(key => localStorage.setItem(key, '{"version":3}'), saveKey);
  await open();
  assert.equal(await page.locator('#btn-load').count(), 0);
  report.checks.save = 'guardar, recargar al mismo punto y recuperar el menú con datos incompletos';

  await page.locator('#btn-start-flight').click();
  await waitForPlaying();
  const flight = await getState();
  assert.ok(flight.isFlying && flight.altitudeM > 70);
  await page.keyboard.press('KeyM');
  await page.getByRole('button', { name: 'Actividades', exact: true }).click();
  assert.ok(await page.locator('#map-act-list .act-item').count() > 0);
  report.checks.flight = 'inicio sobre Central con actividades accesibles';

  await open('v49=1');
  await waitForPlaying();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__IMPACT_DEMO__.getState().activeActivityId === 'act_puerto_alert');
  report.checks.alert = 'activación de la alerta de Puerto Delta con Enter';

  await open('bahia=1');
  await waitForPlaying();
  assert.equal(await page.evaluate(() => window.__IMPACT_DEMO__.getBahiaPilot().status), publicBuild ? 'unavailable' : 'ready');
  if (publicBuild) assert.deepEqual(report.privateModelRequests, []);
  report.checks.assets = publicBuild ? 'fallback procedural sin solicitudes de modelos locales' : 'H01 y Bahía cargados';
  assert.deepEqual(report.errors, []);
  report.passed = true;
} finally {
  writeFileSync(`${out}/${publicBuild ? 'github' : 'completa'}.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
