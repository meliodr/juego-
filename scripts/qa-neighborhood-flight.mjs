import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const url=new URL('?prueba=derribo',args.find(arg => !arg.startsWith('--'))??'http://127.0.0.1:4256/');
const out='output/qa-015';
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[];
page.on('pageerror',e=>errors.push(e.message));
try{
  await page.goto(url.href);
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing');
  await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getHeroRigForQa().visible===expectRig,!publicBuild);
  const snapshot=()=>page.evaluate(()=>{
    const g=window.__IMPACT_DEMO__, id=g.getNeighborhoodsForQa().find(area=>area.regionId==='costa_ambar').buildings.filter(b=>b.id.includes('_manzana_')&&b.height>=8).sort((a,b)=>a.x-b.x||a.z-b.z)[0].id;
    const structures=g.getCityDestructionForQa().structures,building=structures.find(s=>s.id===id);
    return {id,pos:g.getState().pos,base:building.base,health:building.health,collapsed:building.collapsed,rubble:building.rubbleActive,nearby:structures.filter(s=>s.regionId==='costa_ambar'&&s.id!==id&&s.collapsed).map(s=>s.id),flying:g.getState().isFlying};
  });
  const before=await snapshot();
  await page.screenshot({path:out+'/costa-antes.jpg',quality:87});
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  // Stop accelerating as soon as the structure starts moving, so further blocks survive the test.
  try {await page.waitForFunction(id=>window.__IMPACT_DEMO__.getCityDestructionForQa().structures.find(s=>s.id===id).collapsed,before.id,{timeout:7500});}
  finally{await page.keyboard.up('Shift');await page.keyboard.up('w');}
  await page.keyboard.down('x'); await page.waitForTimeout(1400); await page.keyboard.up('x');
  let after=await snapshot();
  assert(after.collapsed&&after.flying,JSON.stringify(after));
  await page.evaluate(({base,pos})=>window.__IMPACT_DEMO__.aimAtForQa(base,pos),before);
  await page.waitForFunction(id=>window.__IMPACT_DEMO__.getCityDestructionForQa().structures.find(s=>s.id===id)?.rubbleActive,before.id,{timeout:15000});
  await page.waitForTimeout(200);
  await page.screenshot({path:out+'/costa-despues.jpg',quality:88});
  after=await snapshot();assert(after.rubble,JSON.stringify(after));
  assert.deepEqual(errors,[]);const report={before,after,errors};fs.writeFileSync(out+'/derribo.json',JSON.stringify(report,null,2));console.log(report);
} finally {await browser.close();}
