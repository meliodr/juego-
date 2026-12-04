import { chromium } from 'playwright-core';
import { mkdirSync,writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const url=process.argv[2]??'http://127.0.0.1:4256/';
const directory=process.argv[3]??'output/qa-realismo';
mkdirSync(directory,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const report={errors:[],url};
try {
  const page=await browser.newPage({viewport:{width:1200,height:750}});
  await page.routeWebSocket(/.*/,()=>{});
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400)report.errors.push(r.status()+' '+r.url());});
  page.on('console',m=>{if(m.type()==='error' && !m.text().includes('[vite]')) report.errors.push(m.text());});
  const open=async query=>{
    await page.goto(new URL(query,url).href);
    await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing',null,{timeout:90000});
  };
  const capture=async name=>page.screenshot({path:directory+'/'+name+'.jpg',quality:85});
  await open('?vuelo=nubes');
  report.cloud=await page.evaluate(()=>window.__IMPACT_DEMO__.getLightingForQa());
  assert(report.cloud.cloudBanks>=130 && report.cloud.visibleClouds>0);
  await capture('nubes');
  report.flight=await page.evaluate(()=>{
    const g=window.__IMPACT_DEMO__, button=(a,on)=>g.pressActionForQa(a,on);
    g.teleportToLatLon(0,0,270,true);g.setCameraPitchForQa(.02);
    for(let i=0;i<7;i++){button('speedUp',true);button('speedUp',false);}
    button('moveForward',true);button('sprintBoost',true);
    let speed=0,lens=0,cone=false,heat=0;
    for(let i=0;i<180;i++){
      g.stepDeterministicForQa(1);speed=Math.max(speed,g.getState().speedActual);
      const f=g.getFrictionForQa();heat=Math.max(heat,f.heat);cone||=f.cone;
      lens=Math.max(lens,g.getCameraState().lensStrength);
    }
    const crossings=g.getFrictionForQa().sonicCrossings;
    button('moveForward',false);button('sprintBoost',false);button('airBrake',true);
    for(let i=0;i<120;i++)g.stepDeterministicForQa(1);
    button('airBrake',false);
    return {speed,lens,heat,cone,crossings,afterBrake:g.getCameraState().lensStrength};
  });
  assert(report.flight.cone && report.flight.crossings===1 && report.flight.speed>=343 && report.flight.lens>.1 && report.flight.heat>.8 && report.flight.afterBrake<.01,JSON.stringify(report.flight));
  await page.evaluate(()=>{const g=window.__IMPACT_DEMO__;g.teleportToRegion('central',17,230,37,true);g.setCustomMarkerForQa(19,-29);});
  await page.waitForFunction(()=>document.querySelector('.minimap-caption')?.textContent.includes('Pin QA'));
  report.navigation=await page.evaluate(()=>window.__IMPACT_DEMO__.getTacticalMap());
  assert(report.navigation.buildings>0 && report.navigation.roads>0 && report.navigation.objective.distance>500);
  await capture('minimapa-en-altura');
  report.corridor=await page.evaluate(()=>{
    const g=window.__IMPACT_DEMO__,course=g.getPolishCourse();
    const center=Object.values(course.corridorCenter),right=course.corridorRight,front=course.corridorForward;
    const up=center.map(v=>v/Math.hypot(...center));
    const place=(offset,heading)=>{
      const observer=center.map((v,i)=>v+up[i]*2+right[i]*offset);
      g.aimAtForQa(observer.map((v,i)=>v+heading[i]*90+up[i]),observer);
      for(let i=0;i<80;i++)g.stepDeterministicForQa(1);
      const camera=g.getCameraState();
      const side=camera.pos.reduce((sum,v,i)=>sum+(v-center[i])*right[i],0);
      return {side,distance:camera.collDist,near:camera.near,close:camera.closeView,blocked:camera.clippedWall};
    };
    return {againstWall:place(-1.58,right),downHall:place(0,front)};
  });
  assert(Math.abs(report.corridor.againstWall.side)<2.2 && report.corridor.againstWall.blocked &&
    report.corridor.againstWall.near<.1 && report.corridor.downHall.distance>3,JSON.stringify(report.corridor));
  await open('?prueba=abisal');
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getLightingForQa().marine.fish>0,null,{timeout:15000});
  report.deep=await page.evaluate(()=>window.__IMPACT_DEMO__.getLightingForQa());
  await page.evaluate(()=>{const g=window.__IMPACT_DEMO__;g.aimAtForQa(g.getLightingForQa().marine.nearestSchool);});
  await page.waitForTimeout(650);
  await capture('vida-marina');
  await open('?prueba=inmersion');
  await page.keyboard.press('f');
  await page.waitForFunction(()=>window.__IMPACT_DEMO__.getState().motionState==='natacion',null,{timeout:40000});
  await page.keyboard.down('w');
  await page.waitForFunction(()=>window.__IMPACT_DEMO__.getLightingForQa().wakeContacts>=3,null,{timeout:16000});
  await page.waitForFunction(()=>{const rig=window.__IMPACT_DEMO__.getHeroRigForQa();return rig.visible || Boolean(rig.error);});
  await page.waitForFunction(()=>{
    const s=window.__IMPACT_DEMO__.getState();
    const radial=s.velocity.reduce((sum,v,i)=>sum+v*s.up[i],0);
    return s.motionState==='natacion' && s.waterDepthM<1.7 && Math.abs(radial)<.55 && s.speedActual>2.8;
  },null,{timeout:20000});
  report.surface=await page.evaluate(()=>({state:window.__IMPACT_DEMO__.getState(),light:window.__IMPACT_DEMO__.getLightingForQa()}));
  assert(report.surface.state.motionState==='natacion' && !report.surface.state.isFlying);
  await capture('estela-en-el-agua');await page.keyboard.up('w');
  assert.deepEqual(report.errors,[]);report.pass=true;
} finally {
  writeFileSync(directory+'/navegacion-agua-vuelo.json',JSON.stringify(report,null,2));await browser.close();
}
