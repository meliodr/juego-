import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright-core';
const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const base=args.find(arg => !arg.startsWith('--'))??'http://127.0.0.1:4256/';
const out='output/optica';await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1440,height:900}});
// Keep a deterministic run on one revision even while the dev server is receiving other changes.
await page.routeWebSocket('**/*',()=>{});
const report={url:base,errors:[]};
page.on('pageerror',e=>report.errors.push(String(e)));
page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text())});
try{
 await page.goto(new URL('?prueba=patio',base).href);
 await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getState().screen==='playing' &&
   window.__IMPACT_DEMO__.getHeroRigForQa().visible===expectRig,!publicBuild);
 await page.locator('#game-canvas').click({position:{x:37,y:37},force:true});
 await page.addStyleTag({content:'#hud-root, #ui-root {visibility:hidden!important}'});
 await page.evaluate(()=>{
   window.aimThermalTarget=(pt)=>{
     const q=window.__IMPACT_DEMO__;
     const dot=(a,b)=>a.reduce((x,k,i)=>x+k*b[i],0);
     const norm=a=>{const n=Math.hypot(...a);return a.map(x=>x/n);};
     const sub=(a,b)=>a.map((x,i)=>x-b[i]);
     const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
     for(let round=0;round<22;round++){
       for(let i=0;i<12;i++)q.stepDeterministicForQa(1);
       const cam=q.getCameraState(), target=norm(sub(pt,cam.pos)), view=norm(sub(cam.lookAt,cam.pos));
       const level=v=>norm(v.map((x,i)=>x-cam.up[i]*dot(v,cam.up)));
       const a=level(view),b=level(target);
       const yaw=Math.atan2(dot(cross(a,b),cam.up),dot(a,b));
       const pitch=Math.asin(dot(target,cam.up))-Math.asin(dot(view,cam.up));
       if(Math.hypot(yaw,pitch)<.003)break;
       window.dispatchEvent(new MouseEvent('mousemove',{movementX:Math.round(-yaw*.8/.0022),movementY:Math.round(-pitch*.8/.0022)}));
     }
   };
 });
 report.tree=await page.evaluate(()=>{
   const q=window.__IMPACT_DEMO__;q.restoreAllWorld();
   const tree=q.visitNatureForQa('tree');
   q.setWorldTimeForQa(11);q.pressActionForQa('laser',false);
   window.dispatchEvent(new MouseEvent('mousedown',{button:2}));
   window.aimThermalTarget(tree.pos.map((x,i)=>x+tree.up[i]*Math.min(1.55,tree.height*.4)));
   q.pressActionForQa('laser',true);
   let step=0,beam;
   for(;step<100;step++){
     q.stepDeterministicForQa(1);beam=q.getOpticStateForQa();if(beam.burns.burning)break;
   }
   return {id:tree.id,step,beam,screen:q.getState().screen};
 });
 await page.screenshot({path:out+'/arbol-encendido.jpg',quality:90});
 assert(report.tree.beam.burns.burning>0 && report.tree.beam.collider===report.tree.id,JSON.stringify(report.tree));
 report.nature=await page.evaluate(()=>{
   const q=window.__IMPACT_DEMO__;q.pressActionForQa('laser',false);
   for(let i=0;i<180;i++)q.stepDeterministicForQa(1);
   const burned=q.getWorldLifeForQa().broken, after=q.getOpticStateForQa().burns;
   q.saveGame();q.restoreAllWorld();const clean=q.getOpticStateForQa().burns.scars;
   q.loadSavedGame();q.stepDeterministicForQa(8);
   return {burned,after,clean,reloaded:q.getOpticStateForQa().burns};
 });
 assert(report.nature.burned>=1);assert.equal(report.nature.clean,0);
 assert(report.nature.reloaded.scars>=1,JSON.stringify(report.nature));
 report.cold=await page.evaluate(()=>{
   const q=window.__IMPACT_DEMO__;
   for(let i=0;i<320;i++)q.stepDeterministicForQa(1);
   return q.getOpticStateForQa().burns;
 });
 assert.equal(report.cold.burning,0);assert(report.cold.scars>=1);
 await page.screenshot({path:out+'/suelo-quemado.jpg',quality:88});
 report.long=await page.evaluate(()=>{
   const q=window.__IMPACT_DEMO__;
   q.teleportToRegion('central',0,240,25,true);
   q.setCameraPitchForQa(.15);
   for(let i=0;i<70;i++)q.stepDeterministicForQa(1);
   q.pressActionForQa('laser',true);
   for(let i=0;i<12;i++)q.stepDeterministicForQa(1);
   const state=q.getOpticStateForQa();
   return {...state,distance:Math.hypot(...state.end.map((x,i)=>x-state.origin[i]))};
 });
 assert(report.long.distance>400,JSON.stringify(report.long));
 await page.screenshot({path:out+'/rayo-desde-el-aire.jpg',quality:90});
 await page.evaluate(()=>window.__IMPACT_DEMO__.pressActionForQa('laser',false));
 assert.deepEqual(report.errors,[]);
}finally{await browser.close();await fs.writeFile(out+'/partida.json',JSON.stringify(report,null,2));}
console.log(JSON.stringify({distance:report.long.distance,tree:report.tree.id,ignitionStep:report.tree.step,after:report.nature,errors:report.errors}));
