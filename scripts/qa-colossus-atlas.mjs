import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4256/';
const output = 'output/qa-colossus-atlas';
mkdirSync(output,{recursive:true});
const browser = await chromium.launch({channel:'chrome'});
const report = {url, encounters:[], errors:[]};
try {
  for (const [city,kind,name] of [
    ['costa_ambar','kaiju','Nácar de la Laguna'],
    ['altos_de_lumbre','siege_mech','Centinela de Lumbre'],
  ]) {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('console', msg => { if(msg.type()==='error') report.errors.push(msg.text()); });
    await page.goto(url);
    await page.getByRole('button',{name:'Explorar las ciudades'}).click();
    const enter = page.locator('#map-destination-list [data-encounter-city="'+city+'"]');
    const button = await enter.getAttribute('aria-label');
    await enter.click();
    await page.waitForFunction(() => window.__IMPACT_DEMO__.getColossusEncounterForQa()?.alive);
    const initial = await page.evaluate(() => window.__IMPACT_DEMO__.getColossusEncounterForQa());
    assert.equal(initial.name,name);
    assert.equal(initial.kind,kind);
    assert.equal(initial.id,'titan_'+kind+'_'+city);
    await page.keyboard.down('y');
    let shot;
    try {
      shot = await page.evaluate(() => {
        const game=window.__IMPACT_DEMO__, initial=game.getColossusEncounterForQa();
        for(let n=0;n<60;n++) {
          game.aimAtForQa(game.getColossusEncounterForQa().points.body);
          game.stepDeterministicForQa(2);
          const foe=game.getColossusEncounterForQa();
          if(foe.hp<initial.hp) return {hp:foe.hp,laser:game.getState().laserActive,contact:game.getOpticStateForQa().contact};
        }
      });
      assert(shot?.hp < initial.hp && shot.laser,city+' sin daño de láser');
    } finally { await page.keyboard.up('y'); }
    await page.evaluate(() => {
      const game=window.__IMPACT_DEMO__, foe=game.getColossusEncounterForQa(), hero=game.getState();
      const delta=hero.pos.map((n,i)=>n-foe.pos[i]), length=Math.hypot(...delta);
      const back=delta.map(n=>n/length), up=hero.up, beast=foe.kind==='kaiju';
      const side=[up[1]*back[2]-up[2]*back[1],up[2]*back[0]-up[0]*back[2],up[0]*back[1]-up[1]*back[0]];
      const eye=foe.pos.map((n,i)=>n+back[i]*(beast?54:33)+side[i]*(beast?27:15)+up[i]*(beast?10:5));
      const focus=foe.points.body.map((v,i)=>v+up[i]*(beast?3:1)-side[i]*(beast?14:8));
      game.aimAtForQa(focus,eye);
      game.stepDeterministicForQa(24);
      game.aimAtForQa(focus);
    });
    await page.waitForTimeout(275);
    const image=city+'.jpg';
    await page.screenshot({path:output+'/'+image,quality:94});
    report.encounters.push({city,button,name,id:initial.id,kind,hpBefore:initial.hp,shot,image});
    await page.close();
  }
  assert.deepEqual(report.errors,[]);
  report.passed=true;
} finally {
  await browser.close();
  writeFileSync(output+'/results.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report));
