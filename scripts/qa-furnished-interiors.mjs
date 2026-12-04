import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const out = 'output/interiores-oceano/interiores';
mkdirSync(out, { recursive: true });
const errors = [], results = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// Keep the tested scene loaded while other developers edit the Vite workspace.
await page.routeWebSocket(address => address.host === new URL(url).host, () => {});
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && m.text().includes('Shader Error')) errors.push(m.text()); });
const photo = async filename => {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: `${out}/${filename}.png`, style: '#ui, #hud-root, #ui-root, #fx-canvas {visibility:hidden!important}' });
};

try {
  await page.goto(new URL('?prueba=interiores', url).href);
  await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState().screen === 'playing');
  await page.evaluate(() => {
    const game = window.__IMPACT_DEMO__;
    game.toggleMap(true);
    const [x, , z] = game.getState().pos;
    game.setWorldTimeForQa(7 + Math.atan2(z, x) * 12 / Math.PI);
  });
  await photo('acceso-cobalto');
  for (const [name, panel] of [['recepcion', 'v51_cobalto_panel'], ['almacen', 'v52_almacen_oeste_panel']]) {
    const result = await page.evaluate(({ name, panel }) => {
      const q = window.__IMPACT_DEMO__;
      if (name === 'almacen' && !q.poseCityMemberForQa(panel, 2.7, 1)) throw new Error(panel);
      const b = q.getCityDestructionForQa().structures.find(s => s.members.some(m => m.id === panel));
      const gate = b.members.find(m => m.id === panel);
      const side = () => q.getState().pos.reduce((s, n, i) => s + (n - gate.position[i]) * gate.front[i], 0);
      const start = side();
      q.pressActionForQa('moveForward', true);
      for (let i = 0; i < 100 && side() > 1.3; i++) q.stepDeterministicForQa(1);
      q.pressActionForQa('moveForward', false);
      const before = side();
      q.pressActionForQa('chargedAttack', true); q.pressActionForQa('chargedAttack', false);
      q.stepDeterministicForQa(55);
      const broken = q.getItemBrokenState(panel);
      q.pressActionForQa('moveForward', true);
      for (let i = 0; i < 220 && side() > -9.4; i++) q.stepDeterministicForQa(1);
      q.pressActionForQa('moveForward', false);
      q.stepDeterministicForQa(10);
      return { name, panel, start, before, broken, inside: side(), grounded: q.getState().isGrounded,
        interior: q.getInteriorsForQa?.(), saved: q.saveGame() };
    }, { name, panel });
    results.push(result);
    console.log(JSON.stringify(result));
    assert(result.broken && result.inside < -8 && result.saved && result.grounded, JSON.stringify(result));
    await photo(name);
    const exit = await page.evaluate(panel => {
      const q = window.__IMPACT_DEMO__;
      q.loadSavedGame();
      q.toggleMap(true);
      const intact = !q.getItemBrokenState(panel);
      const b = q.getCityDestructionForQa().structures.find(s => s.members.some(m => m.id === panel));
      const gate = b.members.find(m => m.id === panel);
      const side = () => q.getState().pos.reduce((s, n, i) => s + (n - gate.position[i]) * gate.front[i], 0);
      const original = navigator.getGamepads;
      try {
        const pad = { connected: true, axes: [0, 0, 1, 0], buttons: [] };
        Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
        for (let i = 0; i < 280; i++) {
          const facing = q.getCameraState().forward.reduce((s, n, j) => s + n * gate.front[j], 0);
          if (facing > .9994) break;
          q.processGamepadForQa(1 / 60);
        }
      } finally {
        Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: original });
      }
      q.pressActionForQa('moveForward', true);
      for (let i = 0; i < 240 && side() < 3; i++) q.stepDeterministicForQa(1);
      q.pressActionForQa('moveForward', false);
      return { intact, side: side() };
    }, panel);
    Object.assign(result, { exit });
    assert(!exit.intact && exit.side > 2, JSON.stringify(result));
  }
  const office = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    const id = 'v51_cobalto_cobalto_tier_1_back_4_1';
    q.launchAtBuildingForQa({ sectionId: id, speed: 130, standOffM: 6 });
    q.stepDeterministicForQa(14);
    if (!q.getItemBrokenState(id)) throw new Error('No se abrió la oficina');
    q.launchAtBuildingForQa({ sectionId: id, speed: 0, standOffM: -3.8, angleRad: -.46, allowBroken: true });
    q.pressActionForQa('toggleFlight', true); q.pressActionForQa('toggleFlight', false);
    q.setCameraPitchForQa(.01);
    for (let i = 0; i < 100; i++) q.stepDeterministicForQa(1);
    const state = q.getState();
    return { name: 'oficina', grounded: state.isGrounded, support: q.getSupportForQa(state.pos).id,
      interior: q.getInteriorsForQa() };
  });
  results.push(office);
  assert(office.grounded && office.support?.includes('cobalto_tier_1_slab_3'), JSON.stringify(office));
  assert(office.interior.visible.includes('interior_cobalto_tier_1_4'));
  await photo('oficina-atravesada');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  writeFileSync(`${out}/recorridos.json`, JSON.stringify({ results, errors }, null, 2));
}
