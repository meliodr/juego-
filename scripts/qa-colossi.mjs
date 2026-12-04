import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const out = 'output/qa-colossi';
mkdirSync(out, {recursive:true});
const report = { url, fights: [], errors: [] };
const browser = await chromium.launch({channel:'chrome'});

async function open() {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror', err => report.errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') report.errors.push(msg.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState());
  return page;
}

async function shoot(page, part) {
  await page.keyboard.down('y');
  try {
    return await page.evaluate(part => {
      const q = window.__IMPACT_DEMO__;
      const initial = q.getColossusEncounterForQa();
      let activeShots = 0;
      for (let tick = 0; tick < 1800; tick += 3) {
        const foe = q.getColossusEncounterForQa();
        if (!foe || !foe.alive || (part !== 'body' && !foe.arms[part].attached)) break;
        q.aimAtForQa(foe.points[part]);
        q.stepDeterministicForQa(3);
        if (q.getState().laserActive) activeShots++;
      }
      const end = q.getColossusEncounterForQa();
      return { part, activeShots, initialHp:initial.hp, hp:end?.hp, alive:end?.alive,
        arms:end?.arms, remainingHp:q.getState().heroHp, optic:q.getOpticStateForQa() };
    },part);
  } finally {
    await page.keyboard.up('y');
  }
}

try {
  for (const [kind, start] of [['kaiju','#btn-kaiju-central'],['siege_mech','#btn-robot-austral']]) {
    const page = await open();
    await page.locator(start).click();
    await page.waitForFunction(() => window.__IMPACT_DEMO__.getColossusEncounterForQa()?.alive);
    const opening = await page.evaluate(() => window.__IMPACT_DEMO__.getColossusEncounterForQa());
    assert.equal(opening.kind,kind);
    const fight = {kind, id:opening.id, name:opening.name, maxHp:opening.maxHp};
    report.fights.push(fight);
    await page.screenshot({path:out+'/'+kind+'-encuentro.jpg',quality:90});
    await page.keyboard.press('g');
    const held = await page.evaluate(() => {
      const q=window.__IMPACT_DEMO__;
      q.stepDeterministicForQa(18);
      return { held: q.getState().heldLabel, rocks:q.getColossusRocksForQa() };
    });
    fight.held = held.held;
    assert.ok(held.held && /roca|bloque/i.test(held.held), JSON.stringify(held));
    await page.evaluate(() => {
      const q=window.__IMPACT_DEMO__;
      q.aimAtForQa(q.getColossusEncounterForQa().points.body);
    });
    await page.keyboard.press('l');
    await page.keyboard.down('t');
    await page.evaluate(() => {
      const q=window.__IMPACT_DEMO__;
      for (let j=0;j<14;j++) { q.aimAtForQa(q.getColossusEncounterForQa().points.body); q.stepDeterministicForQa(3); }
    });
    await page.keyboard.up('t');
    fight.rock = await page.evaluate(() => {
      const q=window.__IMPACT_DEMO__;
      for (let j=0;j<80 && q.getColossusEncounterForQa().rockHits===0;j++) q.stepDeterministicForQa(2);
      const e=q.getColossusEncounterForQa();
      return {rockHits:e.rockHits,hp:e.hp,held:q.getState().heldLabel,rocks:q.getColossusRocksForQa()};
    });
    assert.ok(fight.rock.rockHits > 0 && !fight.rock.held && fight.rock.hp < opening.hp, JSON.stringify(fight.rock));
    await page.keyboard.press('l');
    fight.amputation = await shoot(page,'leftArm');
    assert.ok(fight.amputation.activeShots > 0 && fight.amputation.alive &&
      !fight.amputation.arms.leftArm.attached && fight.amputation.arms.rightArm.attached, JSON.stringify(fight.amputation));
    await page.screenshot({path:out+'/'+kind+'-brazo.jpg',quality:90});
    fight.defeat = await shoot(page,'body');
    assert.ok(fight.defeat.activeShots > 0 && fight.defeat.alive === false && fight.defeat.hp === 0,JSON.stringify(fight.defeat));
    await page.screenshot({path:out+'/'+kind+'-derrotado.jpg',quality:90});
    await page.close();
  }

  const page = await open();
  await page.locator('#btn-cut-tower').click();
  const target = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    const building = q.getNeighborhoodsForQa().find(n=>n.regionId==='central').buildings.find(b=>b.name==='Torre del Estuario');
    const target = q.getCutTargetsForQa().find(t => t.id === building.id);
    const center = target.start.map((x,i)=>(x+target.end[i])*.5);
    const up = center.map(x=>x/Math.hypot(...center));
    target.view = center.map((x,i)=>x+3.5*(target.observer[i]-x)+up[i]*25);
    target.look = center.map((x,i)=>x+up[i]*20);
    q.aimAtForQa(target.look, target.view);
    return target;
  });
  await page.waitForTimeout(400);
  await page.screenshot({path:out+'/edificio-entero.jpg',quality:91});
  await page.evaluate(target => {
    const q=window.__IMPACT_DEMO__;
    q.aimAtForQa(target.start, target.observer);
    q.stepDeterministicForQa(15);
  },target);
  report.cut = { id:target.id };
  await page.keyboard.down('y');
  try {
    report.cut.stroke = await page.evaluate(target => {
      const q=window.__IMPACT_DEMO__;
      const ids = new Set(), fractions=[];
      for (let j=0;j<=85;j++) {
        const t=Math.max(0,(j-12)/73);
        q.aimAtForQa(target.start.map((x,i)=>x+(target.end[i]-x)*t));
        q.stepDeterministicForQa(2);
        const state = q.getCutStatusForQa();
        if (state.active) ids.add(state.active.id);
        if (state.active?.id === target.id) fractions.push(state.active.progress);
        if (state.cuts.some(c => c.id === target.id)) break;
      }
      return { contacts:[...ids], maxProgress:Math.max(0,...fractions), status:q.getCutStatusForQa() };
    },target);
  } finally {
    await page.keyboard.up('y');
  }
  report.cut.settled = await page.evaluate(id => {
    const q=window.__IMPACT_DEMO__;
    q.stepDeterministicForQa(180);
    return q.getCutStatusForQa().cuts.find(c=>c.id===id);
  },target.id);
  assert.ok(report.cut.settled && report.cut.stroke.maxProgress > .3, JSON.stringify(report.cut));
  const split = report.cut.settled;
  assert.ok(split.displacement > 2 && split.upperColliders > 0 && split.lowerColliders > 0);
  report.cut.support = await page.evaluate(split => {
    const q=window.__IMPACT_DEMO__;
    return [split.lowerProbe,split.upperProbe].map(p=>{
      const len=Math.hypot(...p);
      const support = q.getSupportForQa(p.map(v=>v+.12*v/len));
      return {id:support.id, errorM:Math.hypot(...support.position.map((v,i)=>v-p[i]))};
    });
  },split);
  assert.equal(report.cut.support[0].id,split.lowerProbeCollider);
  assert.equal(report.cut.support[1].id,split.upperProbeCollider);
  assert.ok(report.cut.support.every(p=>p.errorM < .05));
  await page.evaluate(target => window.__IMPACT_DEMO__.aimAtForQa(target.look, target.view),target);
  await page.waitForTimeout(400);
  await page.screenshot({path:out+'/edificio-cortado.jpg',quality:91});
  assert.deepEqual(report.errors,[]);
  report.passed = true;
} finally {
  writeFileSync(out+'/results.json',JSON.stringify(report,null,2));
  await browser.close();
}
