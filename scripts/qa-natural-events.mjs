import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {chromium} from 'playwright-core';
const origin=process.argv[2]??'http://127.0.0.1:4266/';
const out=process.argv[3]??'output/qa-eventos/juego';mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const report={origin,errors:[]};
try{
  const page=await browser.newPage({viewport:{width:1200,height:750}});
  await page.routeWebSocket(/.*/,()=>{});
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('[vite]'))report.errors.push(m.location().url+' '+m.text());});
  const open=async route=>{
    await page.goto(new URL(route,origin).href,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing',null,{timeout:90000});
    await page.evaluate(()=>window.__IMPACT_DEMO__.toggleMap(true));
    await page.waitForFunction(()=>window.__IMPACT_DEMO__.getHeroRigForQa().visible,null,{timeout:90000});
  };
  const advance=async frames=>page.evaluate(n=>{
    const q=window.__IMPACT_DEMO__;
    for(let i=0;i<n;i++){q.stepDeterministicForQa(1);}
  },frames);
  const shot=async name=>{
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const state=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;return {event:q.getNaturalEventsForQa(),render:q.getRenderInfo(),terrain:q.getTerrainDamageForQa(),camera:q.getCameraState()};});
    await page.screenshot({path:out+'/'+name+'.jpg',quality:90,style:'#ui-root,#fx-canvas{visibility:hidden!important}'});return state;
  };
  await open('?prueba=meteorito');
  const before=await page.evaluate(()=>window.__IMPACT_DEMO__.getNaturalEventsForQa());
  await page.waitForTimeout(300);
  const after=await page.evaluate(()=>window.__IMPACT_DEMO__.getNaturalEventsForQa());
  assert.equal(before.meteorAge,after.meteorAge);
  report.pausedSeconds=after.meteorAge-before.meteorAge;
  await advance(105);report.descent=await shot('meteorito-en-el-cielo');
  assert(report.descent.event.effects.fireball && report.descent.event.meteorAge<6.2);
  assert(await page.evaluate(()=>window.__IMPACT_DEMO__.saveGame()));
  await advance(Math.ceil((6.3-report.descent.event.meteorAge)*60));report.impact=await shot('impacto');
  assert.equal(report.impact.terrain.craters.length,1);
  const target=report.impact.event.meteor;
  await page.evaluate(target=>{
    const q=window.__IMPACT_DEMO__,t=target,r=Math.hypot(...t),up=t.map(x=>x/r),len=Math.hypot(up[0],up[2]);
    const side=[up[2]/len,0,-up[0]/len],observer=t.map((x,i)=>x+up[i]*47+side[i]*51);
    q.aimAtForQa(target,observer);q.aimAtForQa(target);
  },target);
  await advance(410);report.crater=await shot('crater-de-impacto');
  await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.loadSavedGame();q.toggleMap(true);});
  report.loaded=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;return {event:q.getNaturalEventsForQa(),craters:q.getTerrainDamageForQa().craters.length};});
  assert.equal(report.loaded.craters,0);assert(Math.abs(report.loaded.event.meteorAge-report.descent.event.meteorAge)<.02);
  await advance(390);
  const repeated=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;return {event:q.getNaturalEventsForQa(),scar:q.getTerrainDamageForQa().craters[0]};});
  assert.equal(repeated.event.impacts,1);assert.deepEqual(repeated.scar,report.impact.terrain.craters[0]);
  await open('?prueba=volcan');await advance(16);report.volcano=await shot('caldera');
  await advance(720);report.eruption=await shot('erupcion');
  assert(report.eruption.event.effects.puffs>=10 && report.eruption.event.effects.bombs>3 && report.eruption.event.eruption>.65);
  await page.evaluate(v=>{
    const q=window.__IMPACT_DEMO__,r=Math.hypot(...v),up=v.map(x=>x/r);
    const t=v.map((x,i)=>x+up[i]*6),n=Math.hypot(up[0],up[2]),side=[up[2]/n,0,-up[0]/n];
    const pos=v.map((x,i)=>x+up[i]*119+side[i]*58);
    q.aimAtForQa(t,pos);q.aimAtForQa(t);
  },report.eruption.event.volcano);
  await advance(55);report.vent=await shot('boca-del-volcan');
  await open('?ciudad=central');
  await page.evaluate(()=>window.__IMPACT_DEMO__.stepDeterministicForQa(60*58));
  report.natural=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;return {event:q.getNaturalEventsForQa(),damage:q.getTerrainDamageForQa()};});
  assert.equal(report.natural.event.impacts,1);assert.equal(report.natural.damage.craters.length,1);
  await page.evaluate(()=>window.__IMPACT_DEMO__.stepDeterministicForQa(22*60));
  const normal=await page.evaluate(()=>window.__IMPACT_DEMO__.getNaturalEventsForQa());
  assert(normal.eruptions>0);report.naturalEruption=normal;
  assert.deepEqual(report.errors,[]);
  console.log('Meteorito, cráter, volcán, guardado y apariciones naturales verificados');
} finally{writeFileSync(out+'/resultado.json',JSON.stringify(report,null,2));await browser.close();}
