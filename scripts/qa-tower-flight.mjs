import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const output = 'output/destruccion/torre';
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 750 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const results = [];
const section = 'v51_cobalto_cobalto_tier_1_front_4_1';

async function photograph(name) {
  await page.evaluate(id => {
    const game = window.__IMPACT_DEMO__;
    const setup = game.launchAtBuildingForQa({ sectionId: id, standOffM: 14, angleRad: -.15, speed: 0, allowBroken: true });
    if (!setup) throw new Error('Falta el paño de fachada');
    const [x, , z] = setup.pos;
    game.setWorldTimeForQa(8 + Math.atan2(z, x) * 12 / Math.PI);
    game.setCameraPitchForQa(.03);
    for (let i = 0; i < 16; i++) game.stepDeterministicForQa(1);
  }, section);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: `${output}/${name}.png`, style: '#ui-root, #fx-canvas, #ui, #hud-root {visibility:hidden!important}' });
}

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__IMPACT_DEMO__);
  await page.evaluate(() => {
    window.__IMPACT_DEMO__.startSandbox();
    window.__IMPACT_DEMO__.toggleMap(true);
  });
  await photograph('fachada-intacta');
  for (const hz of [30, 60, 120]) {
    const result = await page.evaluate(({ id, hz }) => {
      const game = window.__IMPACT_DEMO__;
      game.restoreAllWorld();
      const setup = game.launchAtBuildingForQa({ sectionId: id, speed: 132, standOffM: 8 });
      if (!setup) throw new Error('Falta el paño de prueba');
      const exitId = id.replace('_front_', '_back_');
      const tower = game.getCityDestructionForQa().structures.find(building => building.id === 'v51_cobalto');
      const exit = tower.members.find(member => member.id === exitId);
      while (game.getState().speedLevel < 4) {
        game.pressActionForQa('speedUp', true);
        game.pressActionForQa('speedUp', false);
      }
      game.pressActionForQa('moveForward', true);
      const order = [];
      let clearanceM = -Infinity;
      for (let tick = 0; tick < hz; tick++) {
        const { pos } = game.stepDeterministicForQa(1, 1 / hz);
        for (const panel of [id, exitId]) {
          if (!order.includes(panel) && game.getItemBrokenState(panel)) order.push(panel);
        }
        clearanceM = pos.reduce((sum, v, i) => sum - (v - exit.position[i]) * setup.normal[i], 0);
        if (clearanceM > 1.5) break;
      }
      game.pressActionForQa('moveForward', false);
      const after = game.getCityDestructionForQa().structures.find(building => building.id === tower.id);
      return { hz, expected: [id, exitId], order, clearanceM, collapsed: after.collapsed,
        lost: after.members.filter(member => member.broken).length };
    }, { id: section, hz });
    results.push(result);
    assert.deepEqual(result.order, result.expected);
    assert(result.clearanceM > 1.5 && result.lost === 2 && !result.collapsed, JSON.stringify(result));
  }
  await photograph('fachada-con-brecha');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(results));
} finally {
  await browser.close();
  writeFileSync(`${output}/vuelo.json`, JSON.stringify({ results, errors }, null, 2));
}
