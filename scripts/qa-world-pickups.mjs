import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const origin=args.find(arg => !arg.startsWith('--'))??'http://127.0.0.1:4256/';
const folder='output/agarres-mundo';
fs.mkdirSync(folder,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const result={origin,cases:[],errors:[]};
try {
  for (const [route,expected] of [['arbol','Árbol'],['roca','Roca'],['banco','Banco']]) {
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    page.on('pageerror',e=>result.errors.push(e.message));
    await page.goto(new URL(route==='banco'?'?v51=central':'?prueba='+route,origin).href);
    await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getState().screen==='playing' &&
      window.__IMPACT_DEMO__.getHeroRigForQa().visible===expectRig,!publicBuild);
    if(route==='banco')await page.evaluate(()=>window.__IMPACT_DEMO__.teleportToRegion('central',20.4,.3,36.1,false));
    await page.keyboard.press('g');
    await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.toggleMap(true);for(let i=0;i<45;i++)q.stepDeterministicForQa(1)});
    const first=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__,h=q.getHeldPhysicsForQa();return {h,stats:h?q.getWorldPickupForQa(h.id.slice(7)):null,level:q.getState().speedLevel};});
    assert.equal(first.stats?.body?.label,expected,JSON.stringify(first));
    const id=first.stats.source;
    assert.equal(first.stats.originalCollider,false);
    assert.equal(first.stats.body.collider,false);
    // The two projected hand points are reconstructed for the interpolated presentation in this render.
    const read=()=>page.evaluate(id=>{
      const q=window.__IMPACT_DEMO__,g=q.getHeldGripForQa(),state=q.getState(),p=q.getWorldPickupForQa(id);
      return {state:state.motionState,vel:state.speedActual,level:state.speedLevel,flying:state.isFlying,
        gap:g?g.wrists.map((v,i)=>Math.hypot(...v.map((n,k)=>n-g.contacts[i][k]))):[],...p};
    },id);
    const ground=await read();
    await page.screenshot({path:folder+'/'+route+'-manos.jpg',quality:88,style:'#ui-root,#fx-canvas{visibility:hidden!important}'});
    if(route==='banco'){
      const impact=await page.evaluate(()=>{
        const q=window.__IMPACT_DEMO__,step=n=>{for(let i=0;i<n;i++)q.stepDeterministicForQa(1)};
        const id=q.spawnCombatTargetForQa('robot_heavy',8);
        const target=()=>q.getCombatTargets().find(e=>e.id===id);
        const before=target().hp;q.setCameraPitchForQa(-.08);step(5);
        q.pressActionForQa('throwCharge',true);step(30);q.pressActionForQa('throwCharge',false);step(18);
        return {id,before,after:target()?.hp??0};
      });
      assert(impact.after<impact.before,JSON.stringify(impact));result.impact=impact;
      await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.restoreAllWorld();
        q.teleportToRegion('central',20.4,.3,36.1,false);q.pressActionForQa('grabCatch',true);q.pressActionForQa('grabCatch',false);q.stepDeterministicForQa(30)});
    }
    await page.evaluate(()=>{const q=window.__IMPACT_DEMO__,key=(action,on)=>q.pressActionForQa(action,on);
      key('toggleFlight',true);key('toggleFlight',false);key('jumpAscend',true);for(let i=0;i<145;i++)q.stepDeterministicForQa(1);key('jumpAscend',false);
      for(let i=0;i<7;i++){key('speedUp',true);key('speedUp',false)}
      key('moveForward',true);key('sprintBoost',true);for(let i=0;i<120;i++)q.stepDeterministicForQa(1);
    });
    const fast=await read();
    assert(fast.flying && fast.vel>30,JSON.stringify(fast));
    assert(fast.gap.length===2 && Math.max(...fast.gap)<.17,JSON.stringify(fast));
    await page.screenshot({path:folder+'/'+route+'-vuelo.jpg',quality:86,style:'#ui-root,#fx-canvas{visibility:hidden!important}'});
    assert(await page.evaluate(()=>window.__IMPACT_DEMO__.saveGame()));
    await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.restoreAllWorld();q.loadSavedGame();q.toggleMap(true);q.stepDeterministicForQa(2)});
    const loaded=await read();
    assert.equal(loaded.body?.held,true);
    assert.equal(loaded.originalCollider,false);
    assert.equal(loaded.body?.label,expected);
    await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.pressActionForQa('moveForward',false);q.pressActionForQa('sprintBoost',false);
      q.pressActionForQa('throwCharge',true);q.stepDeterministicForQa(52);q.pressActionForQa('throwCharge',false);q.stepDeterministicForQa(1)});
    const thrown=await read();
    assert.equal(thrown.body?.held,false);assert.equal(thrown.body?.collider,true);assert.equal(thrown.body?.thrown,true);
    await page.evaluate(()=>window.__IMPACT_DEMO__.stepDeterministicForQa(60));
    const moved=await read();
    const distance=Math.hypot(...moved.body.pos.map((v,i)=>v-thrown.body.pos[i]));
    assert(distance>1,JSON.stringify({thrown,moved,distance}));
    assert(await page.evaluate(()=>window.__IMPACT_DEMO__.saveGame()));
    await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.restoreAllWorld();q.loadSavedGame();q.toggleMap(true)});
    const restoredLoose=await read();
    assert(restoredLoose.body && !restoredLoose.body.held && restoredLoose.body.collider);
    assert(Math.hypot(...restoredLoose.body.pos.map((v,i)=>v-moved.body.pos[i]))<.02);
    await page.evaluate(()=>window.__IMPACT_DEMO__.restoreAllWorld());
    assert.equal((await read()).body,null);
    result.cases.push({route,id,ground,fast,loaded,thrownDistance:distance,restoredLoose});
    console.log(route,id,'masa',ground.body.mass,'vel',fast.vel,'manos',fast.gap,'lanzado',distance);
    await page.close();
  }
  const city=await browser.newPage();
  city.on('pageerror',e=>result.errors.push(e.message));
  await city.goto(new URL('?v51=central',origin).href);
  await city.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing');
  result.street=[];
  for(const [region,x,z,expected] of [['central',-13,115,'Árbol'],['puerto_delta',-54,18,'Árbol'],
    ['central',-10.8,-174,'Farola'],['central',12.5,63.3,'Señal'],['forja_sur',80.8,-84.2,'Valla'],
    ['villa_olivar',-24.9,-36,'Olivo'],['altos_de_lumbre',25,26,'Banco'],
    ['costa_ambar',27.6,30,'Mesa'],['costa_ambar',26,32,'Banco']]) {
    const state=await city.evaluate(({region,x,z})=>{
      const q=window.__IMPACT_DEMO__,g=()=>{q.pressActionForQa('grabCatch',true);q.pressActionForQa('grabCatch',false);};
      q.restoreAllWorld();q.toggleMap(true);q.teleportToRegion(region,x,.36,z);
      g();q.stepDeterministicForQa(50);
      const id=q.getHeldPhysicsForQa()?.id?.replace('lifted_',''),info=id?q.getWorldPickupForQa(id):null;
      if(!info)return null;
      g();q.stepDeterministicForQa(210);
      const loose=q.getWorldPickupForQa(id);
      q.teleportToRegion('zona_pruebas');q.stepDeterministicForQa(25);
      const far=q.getWorldPickupForQa(id);
      q.teleportToRegion(region,x,.36,z);q.stepDeterministicForQa(25);
      const back=q.getWorldPickupForQa(id);
      q.restoreCurrentZone();q.stepDeterministicForQa(21);
      const reset=q.getWorldPickupForQa(id);
      return {id,label:info.body?.label,held:info.body?.held,loose:loose.body?.held===false,sleep:loose.body?.asleep,
        unload:far.body?.collider===false,back:back.body?.collider===true,originalHidden:!back.originalVisible,
        reset:reset.originalCollider&&reset.originalVisible&&reset.body===null};
    },{region,x,z});
    assert.equal(state?.label,expected,JSON.stringify({region,x,z,state}));
    assert(state.held && state.loose && state.sleep && state.unload && state.back && state.originalHidden && state.reset,JSON.stringify(state));
    result.street.push(state);console.log(state.id,'suelta, streaming y restauración correctos');
  }
  await city.close();
  assert.deepEqual(result.errors,[]);
}finally{fs.writeFileSync(folder+'/pruebas.json',JSON.stringify(result,null,2));await browser.close()}
