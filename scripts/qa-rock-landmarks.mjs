import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const origin=args.find(arg => !arg.startsWith('--')) ?? 'http://127.0.0.1:4256/';
const dir='output/qa-relieve-015';
mkdirSync(dir,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1180,height:730}});
const report={origin,sites:[],errors:[]};
page.on('pageerror',e=>report.errors.push(e.message));
try {
  for (const [route,count,target,cap] of [['canon',9,'farallon_0',null],['archipielago',6,'colada_6','aguja_6']]) {
    await page.goto(new URL('?relieve='+route,origin).href);
    await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getState().screen==='playing' &&
      window.__IMPACT_DEMO__.getHeroRigForQa().visible===expectRig,!publicBuild);
    await page.evaluate(()=>window.__IMPACT_DEMO__.stepDeterministicForQa(36,1/60));
    await page.screenshot({path:dir+'/'+route+'.jpg',quality:90});
    const result=await page.evaluate(({route,count,target,cap})=>{
      const q=window.__IMPACT_DEMO__,prefix='piedra_'+route+'_';
      q.toggleMap(true);
      const begin=q.getState(),walked=new Set();
      const distances=[];
      const roads=q.getHighwaysForQa().flatMap(r=>r.stations.map(s=>s.center));
      const support=(p,offset)=>q.getSupportForQa(p.map(v=>v+v/Math.hypot(...p)*offset));
      const walkPrefix=route==='canon'?'grada_':'banco_';
      for(let i=0;i<count;i++) {
        const p=q.getFractureForQa(prefix+walkPrefix+i).position;
        const topOffset=(.65+(route==='canon'?.22+i*.28:.2+i*.27))/2;
        const ledge=support(p,topOffset+.13);
        const shoulder=Math.min(...roads.map(v=>Math.hypot(...v.map((n,j)=>n-p[j]))))-7.5;
        distances.push({id:ledge.id,shoulder});
      }
      q.pressActionForQa('moveForward',true);
      for(let i=0;i<360;i++){
        q.stepDeterministicForQa(1,1/60);
        const state=q.getState(),hit=support(state.pos,.06);
        if(state.isGrounded && hit.id?.startsWith('col_'+prefix+walkPrefix))walked.add(hit.id);
      }
      q.pressActionForQa('moveForward',false);
      const id=prefix+target;
      const launched=q.launchAtBuildingForQa({sectionId:id,speed:165,standOffM:7});
      q.pressActionForQa('moveForward',true);q.stepDeterministicForQa(12,1/60);q.pressActionForQa('moveForward',false);
      const after=q.getFractureForQa(id),afterCap=cap?q.getFractureForQa(prefix+cap):null,flying=q.getState().isFlying;
      q.restoreAllWorld();
      if(route==='canon')q.teleportToRegion('canon_oeste',-100,.2,87);
      else q.teleportToRegion('archipielago_este',-80,.2,-133);
      const restored=q.getFractureForQa(id);
      return {route,grounded:begin.isGrounded,distances,walked:[...walked],launched:!!launched,after,afterCap,flying,restored};
    },{route,count,target,cap});
    report.sites.push(result);writeFileSync(dir+'/resultado.json',JSON.stringify(report,null,2));
    assert(result.grounded && result.distances.every(s=>s.id?.includes('piedra_'+route) && s.shoulder>45),JSON.stringify(result.distances));
    assert.equal(result.walked.length,count,JSON.stringify(result));
    assert(result.launched && result.after.broken && !result.after.solid && result.flying,JSON.stringify(result));
    assert.equal(result.after.visibleInRockBatch,false);
    if(cap)assert(result.afterCap.broken && !result.afterCap.solid && !result.afterCap.visibleInRockBatch);
    assert(!result.restored.broken && result.restored.solid && result.restored.visibleInRockBatch);
  }
  assert.deepEqual(report.errors,[]);
  console.log('Recorrido a pie, distancia de carreteras, rotura en vuelo, apoyo y restauración correctos.');
} finally {
  writeFileSync(dir+'/resultado.json', JSON.stringify(report,null,2));
  await browser.close();
}
