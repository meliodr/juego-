import fs from 'node:fs';
import {chromium} from 'playwright-core';
const browser=await chromium.launch({channel:'chrome',headless:true});const results=[];
try{for(const label of ['before','after','after','before']){
const page=await browser.newPage({viewport:{width:1440,height:900}});
await page.goto(`http://127.0.0.1:${label==='before'?4174:4173}/`);await page.waitForFunction(()=>window.__IMPACT_DEMO__);
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.startSandbox();q.setWorldTimeForQa(9.3);q.teleportToRegion('central',18,0.35,52);});
await page.waitForTimeout(1300);
const data=await page.evaluate(async()=>{
const values=[];let last=performance.now();await new Promise(resolve=>{function tick(now){values.push(now-last);last=now;if(values.length<151)requestAnimationFrame(tick);else resolve();}requestAnimationFrame(tick);});
values.shift();const sorted=values.slice().sort((a,b)=>a-b);const canvas=document.querySelector('#game-canvas'),gl=canvas.getContext('webgl2');const ext=gl?.getExtension('WEBGL_debug_renderer_info');
return{frames:values.length,meanMs:values.reduce((a,b)=>a+b,0)/values.length,p95Ms:sorted[Math.floor(sorted.length*.95)],p99Ms:sorted[Math.floor(sorted.length*.99)],renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unavailable',render:window.__IMPACT_DEMO__.getRenderInfo?.()};});
results.push({label,...data});console.log(JSON.stringify({label,...data}));await page.close();}
}finally{await browser.close();fs.writeFileSync('output/qa-upgrade-20261203/performance.json',JSON.stringify(results,null,2));}
