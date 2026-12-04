import fs from 'node:fs';
import {dirname} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const browser = await chromium.launch({channel:'chrome'});
const [previous,current]=process.argv.slice(2,4).map(Number);
const ports=[previous||4224,current||4256];
const runs = [];
const target=process.argv[4]??'output/qa-015/rendimiento.json';
fs.mkdirSync(dirname(target),{recursive:true});
try {
  for (const port of [ports[0],ports[1],ports[1],ports[0]]) {
    const p = await browser.newPage({viewport:{width:1280,height:720}});
    const errors=[];
    p.on('pageerror',error=>{errors.push(error.message);console.error(error.message);});
    p.on('console',msg=>{if(msg.type()==='error') errors.push(msg.text());});
    // Only count callbacks in which the game actually cleared its WebGL surface.
    await p.addInitScript(()=>{
      let seed=582;
      Math.random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
      window.sceneClears=0;
      const gl=WebGL2RenderingContext.prototype, clear=gl.clear;
      gl.clear=function(...args){window.sceneClears++;return clear.apply(this,args);};
    });
    await p.goto('http://127.0.0.1:'+port);
    await p.waitForFunction(()=>window.__IMPACT_DEMO__?.getHeroRigForQa().visible);
    await p.locator('#btn-play').click();
    await p.waitForFunction(()=>window.__IMPACT_DEMO__.getState().screen==='playing');
    await p.evaluate(()=>{const g=window.__IMPACT_DEMO__;g.teleportToRegion('central',17.8,.35,37.5,false);g.setWorldTimeForQa(9.25)});
    await p.waitForTimeout(4000);
    const result = await p.evaluate(()=>new Promise(resolve=>{
      let start,last,lastClear=-1;const frames=[], calls=[], tris=[];
      function sample(t) {
        if(!start) start=t;
        if(window.sceneClears!==lastClear){
          if(last){frames.push(t-last);const r=window.__IMPACT_DEMO__.getRenderInfo();calls.push(r.calls);tris.push(r.triangles);}
          last=t;lastClear=window.sceneClears;
        }
        if(t-start<8000){requestAnimationFrame(sample);return}
        const q=(a,p)=>a.sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(a.length*p))];
        resolve({build:document.title,bundle:document.querySelector('script[type="module"][src]')?.getAttribute('src'),samples:frames.length,durationMs:t-start,
          fps:frames.length*1000/(t-start),medianMs:q(frames,.5),p95Ms:q(frames,.95),
          calls:q(calls,.5),triangles:q(tris,.5)});
      }requestAnimationFrame(sample);
    }));
    assert.deepEqual(errors,[]);assert(result.samples>30,JSON.stringify(result));runs.push({port,...result,errors}); console.log(runs.at(-1)); await p.close();
  }
  fs.writeFileSync(target,JSON.stringify(runs,null,2));
} finally {await browser.close()}
