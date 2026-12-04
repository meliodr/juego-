import fs from 'node:fs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const out='output/bahia-qa';fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[],requests=[],results=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('response',r=>{if(r.url().includes('.glb'))requests.push({url:r.url(),status:r.status()});});
async function test(name,fn){try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name,JSON.stringify(detail));}catch(e){results.push({name,pass:false,error:e.message});console.log('FAIL',name,e.message);}}
try {
await page.goto('http://127.0.0.1:4175/?bahia=1');
await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getBahiaPilot().status==='ready');
await page.evaluate(()=>window.__IMPACT_DEMO__.toggleMap(true));
await test('Actual GLB loads, 18 meshes and 16 compound colliders, meter scale',async()=>{const d=await page.evaluate(()=>window.__IMPACT_DEMO__.getBahiaPilot());assert.equal(d.meshes,18);assert.equal(d.triangles,69444);assert.equal(d.loadedColliders,16);assert.deepEqual(d.scale,[1,1,1]);assert(requests.some(r=>r.status===200));return d;});
await test('Walk pavement to deck, through pergola and back without a gap or blocking',async()=>{
 const d = await page.evaluate(() => {
   const q = window.__IMPACT_DEMO__;
   q.visitBahiaPilot(.8, .03, 6);
   q.toggleMap(true);
   q.stepDeterministicForQa(5);
   q.pressActionForQa('walkSlow', true);
   const path = [];
   function walkTo(action, reached) {
     q.pressActionForQa(action, true);
     for (let tick = 0; tick < 600; tick++) {
       q.stepDeterministicForQa(1);
       const local = q.getBahiaPilot().playerLocal;
       path.push(local);
       if (reached(local[2])) break;
     }
     q.pressActionForQa(action, false);
   }
   walkTo('moveForward', z => z < -2);
   walkTo('moveBack', z => z > 5.8);
   q.pressActionForQa('walkSlow', false);
   return { path, state: q.getState() };
 });
 const inside=d.path.filter(p=>Math.abs(p[2])<2.8);assert(inside.length>50);let worst=0,jump=0;for(const p of inside){const expected=.003+.05*Math.min(2,3-Math.abs(p[2]));worst=Math.max(worst,Math.abs(p[1]-expected));}for(let i=1;i<d.path.length;i++)jump=Math.max(jump,Math.abs(d.path[i][1]-d.path[i-1][1]));assert(Math.min(...d.path.map(p=>p[2]))< -1.8);assert(d.path.at(-1)[2]>5);assert(worst<.055,`Deck height mismatch ${worst}`);assert(jump<.06,`Seam jump ${jump}`);return {start:d.path[0],end:d.path.at(-1),minimumZ:Math.min(...d.path.map(p=>p[2])),worstHeightError:worst,maxVerticalStep:jump};
});
await test('Walk both lengthwise edges across the 16m deck',async()=>{
 const d = await page.evaluate(() => {
   const q = window.__IMPACT_DEMO__;
   q.visitBahiaPilot(-9, .03, 1.1);
   q.toggleMap(true);
   q.stepDeterministicForQa(4);
   q.pressActionForQa('walkSlow', true);
   q.pressActionForQa('moveRight', true);
   const path = [];
   for (let tick = 0; tick < 780; tick++) {
     q.stepDeterministicForQa(1);
     const local = q.getBahiaPilot().playerLocal;
     path.push(local);
     if (local[0] > 8.1) break;
   }
   q.pressActionForQa('moveRight', false);
   q.pressActionForQa('walkSlow', false);
   return path;
 });
 assert(d.at(-1)[0]>8);assert(d.every(p=>p[1]>-.06&&p[1]<.2));return {start:d[0],end:d.at(-1),maxY:Math.max(...d.map(p=>p[1]))};
});
await test('Columns and bench backs block; gap under pergola stays open',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitBahiaPilot();q.toggleMap(true);return {column:q.probeBahiaPilot([0,.105,1],[0,.105,3]),gap:q.probeBahiaPilot([.8,.105,1],[.8,.105,3]),bench:q.probeBahiaPilot([-3.4,.105,1.5],[-3.4,.105,-1]),roof:q.probeBahiaPilot([.8,1.3,1],[.8,6,1])};});assert(d.column.hit);assert(d.column.collider.includes('column'));assert(!d.gap.hit);assert(d.bench.hit);assert(d.bench.collider.includes('back'));assert(d.roof.hit);assert(d.roof.collider.includes('roof'));return d;
});
await test('Camera trace respects columns and roof',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;return {column:q.probeBahiaCameraForQa([0,1.5,1],[0,1.5,4]),roof:q.probeBahiaCameraForQa([.8,2,1],[.8,5,1]),clear:q.probeBahiaCameraForQa([.8,6,6],[.8,6,-6])};});assert(d.column<.6);assert(d.roof<.6);assert.equal(d.clear,1);return d;
});
await test('Takeoff, clear overflight, descent and walking return',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitBahiaPilot(.8,.03,6);q.toggleMap(true);q.pressActionForQa('toggleFlight',true);q.pressActionForQa('toggleFlight',false);q.pressActionForQa('jumpAscend',true);q.stepDeterministicForQa(35);q.pressActionForQa('jumpAscend',false);const takeoff=q.getState();q.pressActionForQa('moveForward',true);q.stepDeterministicForQa(45);q.pressActionForQa('moveForward',false);const air=q.getBahiaPilot().playerLocal;const clear=q.probeBahiaPilot([.8,6,6],[.8,6,-6]);q.visitBahiaPilot(.8,5,1,true);q.toggleMap(true);q.pressActionForQa('toggleFlight',true);q.pressActionForQa('toggleFlight',false);q.stepDeterministicForQa(120);const roof=q.getBahiaPilot().playerLocal;q.visitBahiaPilot(7.3,5,1,true);q.toggleMap(true);q.pressActionForQa('toggleFlight',true);q.pressActionForQa('toggleFlight',false);q.stepDeterministicForQa(120);return {takeoffFlying:takeoff.isFlying,air,clear,roof,landed:q.getState(),local:q.getBahiaPilot().playerLocal};});assert(d.takeoffFlying);assert(d.air[1]>4);assert(d.air[2]<0);assert(!d.clear.hit);assert(d.landed.isGrounded&&!d.landed.isFlying);assert(d.roof[1]>3.4&&d.roof[1]<3.55);assert(d.local[1]>.05&&d.local[1]<.16);return {roof:d.roof,takeoff:d.takeoffFlying,air:d.air,clear:d.clear,landing:d.local};
});
await test('Region unload/reload and world reset preserve one pilot instance',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.teleportToLatLon(80,170,25,true);const away=q.getBahiaPilot().loadedColliders;q.visitBahiaPilot();q.toggleMap(true);const back=q.getBahiaPilot();q.restoreAllWorld();q.visitBahiaPilot();q.toggleMap(true);return {away,back:back.loadedColliders,reset:q.getBahiaPilot().loadedColliders,meshes:q.getBahiaPilot().meshes,marker:q.getState().customMarker};});assert.equal(d.away,0);assert.equal(d.back,16);assert.equal(d.reset,16);assert.equal(d.meshes,18);assert.equal(d.marker.label,'Malecón Bahía V47R');return d;
});
// Camera and input driven by the game; screenshots are actual WebGL renders.
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitBahiaPilot(.8,.03,7);q.setWorldTimeForQa(10);});await page.waitForTimeout(500);await page.screenshot({path:`${out}/street.png`});
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitBahiaPilot(.8,.105,1);});await page.waitForTimeout(300);await page.screenshot({path:`${out}/under-pergola.png`});
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitBahiaPilot(.8,8,10,true);q.setCameraPitchForQa(-.70);});await page.waitForTimeout(450);await page.screenshot({path:`${out}/air.png`});
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitBahiaPilot();q.toggleMap(true);});await page.screenshot({path:`${out}/map.png`});
} finally {await browser.close();fs.writeFileSync(`${out}/results.json`,JSON.stringify({results,errors,requests},null,2));}
assert.equal(errors.length,0,errors.join('\n'));assert(results.every(r=>r.pass),'Bahia pilot QA failed');
