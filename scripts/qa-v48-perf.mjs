import fs from 'node:fs';
import {chromium} from 'playwright-core';
const browser=await chromium.launch({channel:'chrome',headless:true}),results=[];
try{
for(const scenario of ['central','countryside'])for(const version of ['v47','v48','v48','v47']){
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(`http://127.0.0.1:${version==='v47'?4176:4175}/`);await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getBahiaPilot().status==='ready');
 await page.evaluate(scenario=>{const q=window.__IMPACT_DEMO__;q.startSandbox();q.setWorldTimeForQa(scenario==='central'?9.3:18);if(scenario==='central')q.teleportToRegion('central',18,.35,52);else {q.teleportToLatLon(30,-100,35,true);q.setCameraPitchForQa(-.55);}},scenario);
 await page.waitForTimeout(1000);
 const data=await page.evaluate(async()=>{const samples=[];let last=performance.now();await new Promise(resolve=>{function tick(t){samples.push(t-last);last=t;if(samples.length<151)requestAnimationFrame(tick);else resolve();}requestAnimationFrame(tick);});samples.shift();const sorted=samples.slice().sort((a,b)=>a-b),gl=document.querySelector('#game-canvas').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');return{meanMs:samples.reduce((a,b)=>a+b,0)/samples.length,p95Ms:sorted[Math.floor(sorted.length*.95)],p99Ms:sorted[Math.floor(sorted.length*.99)],maxMs:sorted.at(-1),frames:150,render:window.__IMPACT_DEMO__.getRenderInfo(),renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'};});
 results.push({scenario,version,...data});console.log(JSON.stringify(results.at(-1)));await page.close();
}
}finally{await browser.close();fs.writeFileSync('output/v48/performance.json',JSON.stringify({viewport:'1440x900',settings:'default shadows enabled; no dynamic input',baseline:'f7345744fbf0',scenarios:'Same geographic camera location, altitude and world time for each pair. New terrain, vegetation, population and physics are the tested change.',results},null,2));}
