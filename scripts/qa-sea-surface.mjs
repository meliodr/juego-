import { chromium } from 'playwright-core';
import {mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const url=process.argv[2]??'http://127.0.0.1:4256/', label=process.argv[3]??'actual';
const out='output/qa-mar/'+label;mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const report={url,scenes:{},errors:[]};
try {
  const page=await browser.newPage({viewport:{width:1200,height:750}});
  await page.addInitScript(()=>{
    // A/B the exact camera, water time, scene, and post-processing chain. Only the
    // water disturbance uniform is zeroed for one screenshot.
    const gl=WebGL2RenderingContext.prototype, old=gl.drawElements, locations=new WeakMap();
    gl.drawElements=function(...args){
      if(!window.__quietSea)return old.apply(this,args);
      const program=this.getParameter(this.CURRENT_PROGRAM);
      if(!locations.has(program))locations.set(program,this.getUniformLocation(program,'uWakeActive'));
      const where=locations.get(program);
      if(where===null)return old.apply(this,args);
      const before=this.getUniform(program,where);
      this.uniform1f(where,0);
      try{return old.apply(this,args);}finally{this.uniform1f(where,before);}
    };
  });
  await page.routeWebSocket(/.*/,()=>{});
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' && !m.text().includes('[vite]'))report.errors.push(m.text());});
  await page.goto(new URL('?prueba=inmersion',url).href,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getHeroRigForQa().visible,null,{timeout:90000});
  await page.evaluate(()=>window.__IMPACT_DEMO__.toggleMap(true));
  const record=async name=>{
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    report.scenes[name]=await page.evaluate(()=>{
      const q=window.__IMPACT_DEMO__,s=q.getState(),c=q.getCameraState(),light=q.getLightingForQa();
      const rig=q.getHeroRigForQa().rig;
      const eyeHeight=rig.eyes.reduce((sum,e)=>sum+e[1]/2,0);
      return {eyeHeight,eyeRelativeToWater:eyeHeight-s.waterDepthM,mode:s.motionState,feetDepth:s.waterDepthM,speed:s.speedActual,feet:s.pos,camera:c.pos,
        cameraDepth:light.cameraDepth,fog:light.fog,wakes:light.wakeContacts,water:light.water,
        marine:light.marine,wake:q.getFlightWakeForQa(),render:q.getRenderInfo()};
    });
    const active=await page.screenshot({path:out+'/'+name+'.jpg',quality:90,style:'#ui-root,#fx-canvas{visibility:hidden!important}'});
    if(label!=='base' && (name==='rasante' || name==='nado' || name==='altura')) {
      await page.evaluate(()=>{window.__quietSea=true;});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const quiet=await page.screenshot({path:out+'/'+name+'-sin-estela.jpg',quality:90,style:'#ui-root,#fx-canvas{visibility:hidden!important}'});
      await page.evaluate(()=>{window.__quietSea=false;});
      report.scenes[name].pixelDifference=await page.evaluate(async ([on,off])=>{
        const pixels=async encoded=>{
          const blob=await (await fetch('data:image/jpeg;base64,'+encoded)).blob(),image=await createImageBitmap(blob);
          const c=new OffscreenCanvas(image.width,image.height),ctx=c.getContext('2d');
          ctx.drawImage(image,0,0);image.close();return ctx.getImageData(0,0,c.width,c.height).data;
        };
        const [a,b]=await Promise.all([pixels(on),pixels(off)]);let different=0;
        for(let i=0;i<a.length;i+=4)if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>15)different++;
        return {different,total:a.length/4,thresholdPerChannel:15};
      },[active.toString('base64'),quiet.toString('base64')]);
    }
    console.log(name,JSON.stringify(report.scenes[name]));
  };
  await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;q.pressActionForQa('toggleFlight',true);q.pressActionForQa('toggleFlight',false);
    for(let i=0;i<80;i++){q.stepDeterministicForQa(1);if(q.getState().waterDepthM>2.85)break;}
  });
  await record('entrada');
  await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;q.pressActionForQa('moveForward',true);
    for(let i=0;i<300;i++)q.stepDeterministicForQa(1);
  });
  await record('nado');
  await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;q.pressActionForQa('descend',true);
    for(let i=0;i<240;i++){q.stepDeterministicForQa(1);if(q.getState().waterDepthM>5.8)break;}
    q.pressActionForQa('moveForward',false);q.pressActionForQa('descend',false);
  });
  await record('inmersion');
  for (const [name,height] of [['rasante',3.4],['altura',30]]) {
    await page.evaluate(async height=>{
      const q=window.__IMPACT_DEMO__;
      q.teleportToLatLon(-35,-110,height,true);q.setCameraPitchForQa(-.08);
      if(height>10){q.stepDeterministicForQa(200);}
      const [x,,z]=q.getState().pos;
      q.setWorldTimeForQa(6+Math.atan2(z,x)*12/Math.PI+2);
      while(q.getState().speedLevel<3){q.pressActionForQa('speedUp',true);q.pressActionForQa('speedUp',false);}
      q.pressActionForQa('moveForward',true);
      for(let i=0;i<150;i++)q.stepDeterministicForQa(1);
      q.pressActionForQa('moveForward',false);
    },height);
    await record(name);
  }
  assert.equal(report.scenes.nado.mode,'natacion');assert(report.scenes.inmersion.feetDepth>3);
  if(label!=='base'){
    const {entrada,nado,inmersion,rasante,altura}=report.scenes;
    assert(entrada.cameraDepth>.25 && nado.cameraDepth===0 && inmersion.cameraDepth>2);
    assert(nado.eyeRelativeToWater>-.08 && nado.eyeRelativeToWater<.8);
    assert(nado.wakes>3 && nado.wakes<=12 && nado.water.activeSkims===0);
    assert(rasante.water.activeSkims>4 && rasante.water.maxStrength>.5);
    assert.equal(altura.water.skimSamples,rasante.water.skimSamples);
    assert.equal(altura.water.activeSkims,0);
    assert(nado.pixelDifference.different>250 && rasante.pixelDifference.different>500 && altura.pixelDifference.different<50);
    assert(nado.water.localTriangles>0 && nado.water.localTriangles<=7200);
    assert(inmersion.marine.fish>0 && inmersion.marine.vegetation>0);
  }
  assert.deepEqual(report.errors,[]);
} finally { writeFileSync(out+'/mediciones.json',JSON.stringify(report,null,2));await browser.close(); }
