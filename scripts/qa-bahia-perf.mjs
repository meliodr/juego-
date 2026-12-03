import fs from 'node:fs';
import {chromium} from 'playwright-core';
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const results=[];
try {
await page.goto('http://127.0.0.1:4175/?bahia=1');await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getBahiaPilot().status==='ready');
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitBahiaPilot(.8,.03,7);q.setWorldTimeForQa(10);});
await page.waitForTimeout(1000);
for(const visible of [false,true,true,false]) {
 await page.evaluate(v=>window.__IMPACT_DEMO__.setBahiaVisibleForQa(v),visible);await page.waitForTimeout(300);
 const d=await page.evaluate(async()=>{const samples=[];let last=performance.now();await new Promise(resolve=>{function tick(now){samples.push(now-last);last=now;if(samples.length<151)requestAnimationFrame(tick);else resolve();}requestAnimationFrame(tick);});samples.shift();const sorted=samples.slice().sort((a,b)=>a-b);const gl=document.querySelector('#game-canvas').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');return {meanMs:samples.reduce((a,b)=>a+b,0)/samples.length,p95Ms:sorted[Math.floor(sorted.length*.95)],p99Ms:sorted[Math.floor(sorted.length*.99)],maxMs:sorted.at(-1),frames:samples.length,renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown',render:window.__IMPACT_DEMO__.getRenderInfo()};});
 results.push({assetVisible:visible,...d});console.log(JSON.stringify(results.at(-1)));
}
} finally {await browser.close();fs.writeFileSync('output/bahia-qa/performance.json',JSON.stringify({scenario:'Puerto Delta pavement, 1440x900, same camera; only GLB visibility toggled; collisions remain enabled',results},null,2));}
