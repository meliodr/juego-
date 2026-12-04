import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const out = 'output/qa-colossi-save';
mkdirSync(out, {recursive:true});
const browser = await chromium.launch({channel:'chrome'});
const page = await browser.newPage({viewport:{width:1280,height:800}});
const errors = [];
page.on('pageerror', problem => errors.push(problem.message));
const foe = () => page.evaluate(() => window.__IMPACT_DEMO__.getColossusEncounterForQa());
const step = n => page.evaluate(n => window.__IMPACT_DEMO__.stepDeterministicForQa(n), n);
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('impact_beyond_sandbox_save_v3')));
const report = {url, errors};

async function saveAndReload() {
  await page.keyboard.press('Escape');
  await page.locator('#btn-save').click();
  const data = await saved();
  await page.goto(url);
  await page.locator('#btn-load').click();
  await step(2);
  return data.colossi.find(record => record.kind === 'kaiju');
}

try {
  await page.goto(url);
  await page.locator('#btn-kaiju-central').click();
  await step(2);
  await page.keyboard.press('l');
  assert.equal(await page.evaluate(() => window.__IMPACT_DEMO__.getState().lockedTargetId), (await foe()).id);
  await page.keyboard.press('Tab');
  await page.keyboard.down('y');
  await step(38);
  await page.keyboard.up('y');
  const wounded = await foe();
  assert.ok(wounded.alive && !wounded.arms.leftArm.attached && wounded.arms.rightArm.attached, JSON.stringify(wounded));
  report.injuredSave = await saveAndReload();
  const restored = await foe();
  assert.ok(restored.alive && !restored.arms.leftArm.attached && restored.arms.rightArm.attached);
  assert.equal(restored.hp, report.injuredSave.hp);
  await page.keyboard.press('l');
  await page.keyboard.down('y');
  for (let i=0; i<14 && (await foe())?.alive; i++) await step(45);
  await page.keyboard.up('y');
  assert.equal((await foe())?.alive, false);
  report.defeatedSave = await saveAndReload();
  assert.equal(report.defeatedSave.hp, 0);
  assert.equal(await foe(), null);
  await page.keyboard.press('F5');
  await step(3);
  const reset = await foe();
  assert.ok(reset.alive && reset.hp === reset.maxHp && reset.arms.leftArm.attached && reset.arms.rightArm.attached);
  const stone = await page.evaluate(() => window.__IMPACT_DEMO__.visitNatureForQa('rock'));
  assert.ok(stone);
  await page.keyboard.press('g');
  await step(5);
  report.harvestedStone = await page.evaluate(() => window.__IMPACT_DEMO__.getState().heldLabel);
  assert.match(report.harvestedStone ?? '', /Roca suelta/i);
  await page.keyboard.down('t');
  await step(20);
  await page.keyboard.up('t');
  await step(3);
  assert.equal(await page.evaluate(() => window.__IMPACT_DEMO__.getState().heldLabel), null);
  assert.deepEqual(errors, []);
  report.passed = true;
} finally {
  writeFileSync(out+'/results.json', JSON.stringify(report, null, 2));
  await browser.close();
}
