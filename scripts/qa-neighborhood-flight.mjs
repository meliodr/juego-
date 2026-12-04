import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright-core';

const base = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const url = new URL('?prueba=derribo',base ?? 'http://127.0.0.1:4256/');
const out = 'output/qa-destruccion-fisica';
fs.mkdirSync(out,{recursive:true});
const browser = await chromium.launch({channel:'chrome'});
const page = await browser.newPage({viewport:{width:1152,height:720}});
const errors = [], report = {errors};
page.on('pageerror', e => errors.push(e.message));
try {
  await page.goto(url.href,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing',null,{timeout:90000});
  await page.waitForTimeout(200);
  report.impact = await page.evaluate(() => {
    const game = window.__IMPACT_DEMO__;
    const lot = game.getNeighborhoodsForQa().find(a=>a.regionId==='costa_ambar').buildings
      .filter(b=>b.id.includes('_manzana_') && b.height>=8).sort((a,b)=>a.x-b.x || a.z-b.z)[0];
    const structure = () => game.getCityDestructionForQa().structures.find(s=>s.id===lot.id);
    game.toggleMap(true);
    const s = structure(), start = game.getState().pos, up = s.up;
    const dot = (a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
    const subtract = (a,b)=>a.map((x,i)=>x-b[i]);
    const add = (a,b,k)=>a.map((x,i)=>x+b[i]*k);
    const norm = a=>a.map(x=>x/Math.hypot(...a));
    const heading = norm(add(subtract(s.base,start),up,-dot(subtract(s.base,start),up)));
    const distance = p=>dot(subtract(p,s.base),heading);
    game.pressActionForQa('moveForward',true); game.pressActionForQa('sprintBoost',true);
    let last = start, entry, exit, peak = 0;
    for(let i=0;i<220;i++) {
      game.stepDeterministicForQa(1);
      const state = game.getState();
      peak = Math.max(peak,state.speedActual);
      if(!entry && distance(state.pos)>-lot.width/2-2) entry=last;
      if(distance(state.pos)>lot.width/2+2){exit=state.pos;break;}
      last=state.pos;
    }
    game.pressActionForQa('sprintBoost',false); game.pressActionForQa('moveForward',false);
    const breached = structure();
    const records=game.getBuildingBreachesForQa().filter(r=>r.id===s.id);
    const sweep=entry && exit ? game.sweepPassageForQa(entry,exit) : null;
    const roof=game.getSupportForQa(add(lot.roof.position,up,.16));
    const saved=game.saveGame();
    game.restoreCurrentZone();
    const repaired=entry && exit ? game.sweepPassageForQa(entry,exit) : null;
    const loaded=game.loadSavedGame();
    const restored=entry && exit ? game.sweepPassageForQa(entry,exit) : null;
    return {lot:lot.id,width:lot.width,peak,entry,exit,records,collapsed:breached.collapsed,rubble:breached.rubbleActive,
      sweep,roof,repaired,restored,saved,loaded,otherCollapsed:game.getCityDestructionForQa().structures.filter(s=>s.collapsed).length};
  });
  const r=report.impact;
  assert(r.records.length>0 && !r.collapsed && !r.rubble && !r.otherCollapsed,JSON.stringify(r));
  assert(r.sweep && !r.sweep.blocked && r.sweep.remaining<.15,JSON.stringify(r));
  assert(r.roof.id && r.saved && r.loaded && r.repaired.blocked && !r.restored.blocked,JSON.stringify(r));
  await page.evaluate(({entry,exit})=>{
    const back=entry.map((v,i)=>v+.5*(v-exit[i]));
    window.__IMPACT_DEMO__.aimAtForQa(exit,back);
    window.__IMPACT_DEMO__.stepDeterministicForQa(20);
  },r);
  await page.screenshot({path:out+'/costa-brecha.jpg',quality:88});
  assert.deepEqual(errors,[]);
} finally {
  fs.writeFileSync(out+'/brecha.json',JSON.stringify(report,null,2));
  await browser.close();
}
console.log(report.impact);
