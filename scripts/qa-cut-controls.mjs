import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const out = 'output/qa-cut-controls';
mkdirSync(out, {recursive: true});
const browser = await chromium.launch({channel:'chrome'});
const page = await browser.newPage({viewport:{width:1280,height:800}});
const report = {url, errors:[], progress:[]};
page.on('pageerror', e => report.errors.push(e.message));
const simulate = (frames) => page.evaluate(n => window.__IMPACT_DEMO__.stepDeterministicForQa(n), frames);
const state = () => page.evaluate(() => window.__IMPACT_DEMO__.getCutStatusForQa());
try {
  await page.goto(url);
  await page.locator('#btn-cut-tower').click();
  await page.mouse.click(640,400);
  await page.waitForFunction(() => !!document.pointerLockElement);
  await simulate(48);
  await page.keyboard.down('y');
  for (let i=0; i<105; i++) {
    await page.mouse.move(640 + i * 6, 400);
    await simulate(3);
    const current = await state();
    if (current.active) report.progress.push(current.active.progress);
    if (current.cuts.length) break;
  }
  await page.keyboard.up('y');
  await simulate(110);
  const cut = (await state()).cuts[0];
  assert.ok(cut?.id && cut.displacement > 2, JSON.stringify(report));
  assert.equal(await page.evaluate(() => window.__IMPACT_DEMO__.getColossusEncounterForQa()), null);
  report.cut = cut.id;
  report.height = cut.height;
  await page.keyboard.press('Escape');
  await page.locator('#btn-save').click();
  await page.goto(url);
  await page.locator('#btn-load').click();
  await simulate(4);
  const afterLoad = (await state()).cuts.find(c => c.id === cut.id);
  assert.equal(afterLoad?.height, cut.height);
  assert.equal(afterLoad?.displacement, cut.displacement);
  await page.keyboard.press('F5');
  await simulate(3);
  assert.equal((await state()).cuts.some(c => c.id === cut.id), false);
  assert.deepEqual(report.errors,[]);
  report.passed = true;
} finally {
  writeFileSync(out+'/results.json',JSON.stringify(report,null,2));
  await browser.close();
}
