import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const output = 'output/v49';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
const results = [];
page.on('pageerror', error => errors.push(error.message));

try {
  await page.goto(process.argv[2] ?? 'http://127.0.0.1:4256/');
  await page.waitForFunction(() => window.__IMPACT_DEMO__);
  await page.evaluate(() => {
    window.__IMPACT_DEMO__.startSandbox();
    window.__IMPACT_DEMO__.toggleMap(true);
  });

  for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
    for (const kind of ['front', 'graze', 'intact', 'two-panels']) {
      const result = await page.evaluate(({ kind, dt }) => {
        const qa = window.__IMPACT_DEMO__;
        const intact = kind === 'intact';
        const graze = kind === 'graze';
        qa.restoreAllWorld();
        qa.stepDeterministicForQa(Math.ceil(0.7 / dt), dt);
        const setup = qa.launchAtBuildingForQa(intact
          ? { speed: 22, standOffM: 1.8, sectionId: 'arena_wall_steel' }
          : graze
            ? { speed: 84, standOffM: 9, angleRad: 78 * Math.PI / 180 }
            : { speed: 136, standOffM: 10 });
        if (!setup) throw new Error('Missing test wall');

        const level = graze ? 3 : 4;
        while (qa.getState().speedLevel < level) {
          qa.pressActionForQa('speedUp', true);
          qa.pressActionForQa('speedUp', false);
        }
        while (qa.getState().speedLevel > level) {
          qa.pressActionForQa('speedDown', true);
          qa.pressActionForQa('speedDown', false);
        }
        if (!intact) qa.pressActionForQa('moveForward', true);

        const dot = (p, c, n) => p.reduce((sum, x, i) => sum + (x - c[i]) * n[i], 0);
        const entry = setup.id;
        const exit = setup.id.replace('_front_', '_back_');
        const exitPos = qa.getBuildingSections().find(section => section.id === exit)?.pos;
        let minEntryDistance = Number.POSITIVE_INFINITY;
        let clearanceStep = 0;
        let maxSpeed = 0;
        let lateralTravel = 0;
        let crossedExit = false;
        let counter = 0;
        let end;
        const impactOrder = [];
        const trialSeconds = graze ? 0.21 : 0.65;
        for (let i = 0; i < Math.ceil(trialSeconds / dt); i++) {
          qa.stepDeterministicForQa(1, dt);
          end = qa.getState().pos;
          const distance = dot(end, setup.pos, setup.normal);
          if (distance < minEntryDistance) {
            minEntryDistance = distance;
            clearanceStep = i + 1;
          }
          maxSpeed = Math.max(maxSpeed, qa.getState().speedActual);
          const travel = end.map((x, j) => x - setup.initial[j]);
          lateralTravel = Math.max(lateralTravel, Math.sqrt(Math.max(0,
            travel.reduce((sum, x) => sum + x * x, 0) - dot(end, setup.initial, setup.normal) ** 2,
          )));
          for (const id of [entry, exit]) {
            if (!impactOrder.includes(id) && qa.getItemBrokenState(id)) impactOrder.push(id);
          }
          counter = i + 1;
          if (kind === 'front' && distance < -1.3) break;
          if (kind === 'two-panels' && exitPos && dot(end, exitPos, setup.normal) < -1.3) {
            crossedExit = true;
            break;
          }
        }
        qa.pressActionForQa('moveForward', false);

        const broken = qa.getBuildingSections().filter(section => section.broken).map(section => section.id);
        const entryBroken = qa.getItemBrokenState(entry) === true;
        const exitBroken = qa.getItemBrokenState(exit) === true;
        qa.teleportToRegion('forja_sur');
        qa.stepDeterministicForQa(2, dt);
        qa.teleportToRegion('central');
        qa.stepDeterministicForQa(2, dt);
        return {
          kind, dt, entry, exit, minEntryDistance, clearanceStep, maxSpeed, lateralTravel, crossedExit,
          entryBroken, exitBroken, impactOrder, broken, steps: counter,
          persists: qa.getItemBrokenState(entry) === entryBroken,
        };
      }, { kind, dt });
      results.push(result);
      console.log(JSON.stringify(result));
    }
  }

  assert.deepEqual(errors, []);
  for (const r of results) {
    assert(r.persists, JSON.stringify(r));
    if (r.kind === 'front') {
      assert(r.entryBroken && !r.exitBroken && r.minEntryDistance < -1.3, JSON.stringify(r));
      assert.deepEqual(r.broken, [r.entry]);
    } else if (r.kind === 'two-panels') {
      assert(r.entryBroken && r.exitBroken && r.crossedExit, JSON.stringify(r));
      assert.deepEqual(r.impactOrder, [r.entry, r.exit]);
      assert.equal(r.broken.length, 2);
    } else {
      assert(!r.entryBroken && r.broken.length === 0, JSON.stringify(r));
      assert(r.minEntryDistance > 0.55 && r.minEntryDistance < 0.95, JSON.stringify(r));
      if (r.kind === 'graze') assert(r.maxSpeed > 42 && r.lateralTravel > 10, JSON.stringify(r));
      else assert(r.maxSpeed < 42, JSON.stringify(r));
    }
  }
} finally {
  await browser.close();
  mkdirSync(output, { recursive: true });
  writeFileSync(`${output}/breaches.json`, JSON.stringify({ results, errors }, null, 2) + '\n');
}
