import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const base=process.argv[2] ?? 'http://127.0.0.1:4256/';
const folder=process.argv[3] ?? 'output/qa-asistencia-entorno/fachadas';
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1360,height:810}});
const report={scenes:[],errors:[]};
await page.routeWebSocket(/.*/,()=>{});
page.on('pageerror',err=>report.errors.push(err.message));
page.on('console',msg=>{if(msg.type()==='error' && !msg.text().includes('[vite]')) report.errors.push(msg.text());});
page.on('response',res=>{if(res.status()>=400) report.errors.push(res.status()+' '+res.url());});
try {
  await page.goto(new URL('?vuelo=avenida',base).href);
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing',null,{timeout:90000});
  await page.waitForFunction(()=>window.__IMPACT_DEMO__.getHeroRigForQa().visible,null,{timeout:60000});
  // Choose a street-front dwelling with a flat roof, where the kerb, shop front and rooftop are visible.
  for(const name of ['tejados','escaparate','torre','central']){
    const placement=await page.evaluate(name=>{
      const game=window.__IMPACT_DEMO__;
      const plots=game.getSuburbsForQa().find(c=>c.regionId==='central').buildings;
      const house=plots.find(p=>p.id==='ensanche_0_central_2_1') ?? plots.find(p=>p.height<7);
      if(name==='central'){
        game.teleportToRegion('central',-15,22,85,true);
        const target=game.getState().pos;
        game.teleportToRegion('central',-25,202,460,true);
        game.setWorldTimeForQa(9.67);
        return {target,id:'Central a 202 m'};
      }
      const plaza=name==='torre';
      if(plaza){
        const tower=game.getCityDistrictsForQa().find(c=>c.regionId==='central').landmarks.find(t=>t.id==='prisma');
        game.teleportToRegion('central',-43,46,-122,true);
        const target=tower.roof.map(v=>v*(1-(tower.height-39)/Math.hypot(...tower.roof)));
        game.setWorldTimeForQa(14.5);
        return {target,id:tower.id};
      }
      const outer=house.depth/2 + (name==='tejados'?18:7);
      const along=name==='tejados'?-13:-3;
      const viewX=house.x+Math.cos(house.yaw)*along+Math.sin(house.yaw)*outer;
      const viewZ=house.z-Math.sin(house.yaw)*along+Math.cos(house.yaw)*outer;
      game.teleportToRegion('central',house.x,name==='tejados'?house.height:3.1,house.z,true);
      const target=game.getState().pos;
      game.teleportToRegion('central',viewX,name==='tejados'?house.height+15:3.3,viewZ,true);
      game.setWorldTimeForQa(14.5);
      return {target,id:house.id};
    },name);
    await page.waitForTimeout(280);
    await page.evaluate(target=>window.__IMPACT_DEMO__.aimAtForQa(target),placement.target);
    await page.waitForTimeout(650);
    const draw=await page.evaluate(()=>window.__IMPACT_DEMO__.getRenderInfo());
    await page.screenshot({path:folder+'/'+name+'.jpg',quality:90});
    report.scenes.push({name,id:placement.id,draw});
    assert(draw.calls>0);
  }
  assert.deepEqual(report.errors,[]);
} finally {
  await writeFile(folder+'/escenas.json',JSON.stringify(report,null,2));
  await browser.close();
}
