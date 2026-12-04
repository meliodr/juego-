import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const out='output/bahia-optic-regression';
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[],results=[];
page.on('pageerror',e=>errors.push(e.message));
const test=async(name,fn)=>{try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name,JSON.stringify(detail));}catch(e){results.push({name,pass:false,error:e.message});console.log('FAIL',name,e.message);}};
const arena=async(z=24,x=0)=>page.evaluate(({x,z})=>{const q=window.__IMPACT_DEMO__;q.enterTestArena();q.toggleMap(true);q.teleportToRegion('zona_pruebas',x,0.4,z);q.stepDeterministicForQa(4);},{x,z});
try {
await page.goto('http://127.0.0.1:4175/');await page.waitForFunction(()=>window.__IMPACT_DEMO__);
await page.evaluate(()=>{window.__IMPACT_DEMO__.startSandbox();window.__IMPACT_DEMO__.toggleMap(true);});
for(const kind of ['prop','crate','vehicle']) await test(`Swept ${kind} damages robot once per throw`,async()=>{
 // Entering the arena clears enemies, but a crate thrown in another case can
 // still be moving. Start each launch in a fresh physical world.
 await page.reload();
 await page.waitForFunction(()=>window.__IMPACT_DEMO__);
 await arena();
 const d=await page.evaluate(kind=>{
   const q=window.__IMPACT_DEMO__;
   const id=q.spawnCombatTargetForQa('robot_heavy',14);
   const target=()=>q.getCombatTargets().find(e=>e.id===id);
   const before=target(), attack=q.launchProjectileForQa(kind,70), hits=[];
   let health=before.hp;
   for(let step=1;step<=15;step++){
     q.stepDeterministicForQa(1);
     const next=target().hp;
     if(next<health)hits.push({step,damage:health-next});
     health=next;
   }
   return {before,after:target(),attack,hits};
 },kind);
 assert(d.attack);assert(d.after.hp<d.before.hp,'Projectile did not damage robot');
 assert(d.after.hp>=d.before.hp-82,'Same projectile applied repeated damage');
 assert.equal(d.hits.length,1,`Expected one damaging contact: ${JSON.stringify(d.hits)}`);
 return d;
});
await test('Thrown prop damages building section',async()=>{const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.restoreAllWorld();const id=q.launchPropAtBuildingForQa();q.stepDeterministicForQa(35);return {id,section:q.getBuildingSections().find(s=>s.id===id)};});assert(d.id);assert(d.section.broken);return d;});
await test('Wall blocks thrown crate damage',async()=>{
 await arena(-90,-30);const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;const id=q.spawnCombatTargetForQa('robot_heavy',16);q.spawnOcclusionWallForQa();const before=q.getCombatTargets().find(e=>e.id===id);q.launchProjectileForQa('crate',70);q.stepDeterministicForQa(10);return {before,after:q.getCombatTargets().find(e=>e.id===id)};});assert.equal(d.after.hp,d.before.hp);return d;
});
await test('Controller look has equal displacement at 30 and 120 FPS; aim clears on disconnect',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__,original=navigator.getGamepads;let connected=true;const samples=[];Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>connected?[{connected:true,axes:[0,0,0.5,0],buttons:Array.from({length:16},(_,i)=>({pressed:i===6,value:i===6?1:0}))}]:[]});try{for(const fps of [30,120]){q.teleportToRegion('zona_pruebas',0,0.4,24);for(let i=0;i<fps;i++)q.processGamepadForQa(1/fps);samples.push(q.getCameraState().forward);}const aiming=q.getState().isAiming;connected=false;q.processGamepadForQa();return {samples,aiming,after:q.getState().isAiming};}finally{Object.defineProperty(navigator,'getGamepads',{configurable:true,value:original});q.processGamepadForQa();}});
 assert(Math.hypot(...d.samples[0].map((x,i)=>x-d.samples[1][i]))<1e-5);assert(d.aiming);assert.equal(d.after,false);assert(Math.hypot(...d.samples[0].map((x,i)=>x-[0.07391428947335843,-0.9902245825822977,0.11828758963375095][i]))>0.3,'Stick was inside deadzone');return d;
});
await test('Optic beam shares endpoint and follows eye socket on ground and in flight',async()=>{
 const d=[];for(const flying of [false,true]){await arena();const value=await page.evaluate(flying=>{const q=window.__IMPACT_DEMO__;q.teleportToRegion('zona_pruebas',0,flying?12:0.4,24,flying);q.spawnCombatTargetForQa('robot_heavy',15);q.pressActionForQa('lockTarget',true);q.pressActionForQa('lockTarget',false);q.pressActionForQa('laser',true);for(let i=0;i<20;i++)q.stepDeterministicForQa(1);const state=q.getState(),beam=q.getOpticStateForQa();q.pressActionForQa('laser',false);return {flying,state,beam};},flying);assert(value.state.laserActive);assert.deepEqual(value.beam.visualEnd,value.beam.end);const offset=Math.hypot(...value.beam.origin.map((x,i)=>x-value.beam.visualOrigin[i]));assert(offset<0.15,`Emitter mismatch ${offset}`);d.push({flying,offset,beam:value.beam});}return d;
});
await test('Firing after turning camera backward turns hero first',async()=>{
 await arena();const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__,original=navigator.getGamepads;Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[{connected:true,axes:[0,0,1,0],buttons:Array.from({length:16},()=>({pressed:false,value:0}))}]});try{for(let i=0;i<102;i++)q.processGamepadForQa();}finally{Object.defineProperty(navigator,'getGamepads',{configurable:true,value:original});q.processGamepadForQa();}for(let i=0;i<30;i++)q.stepDeterministicForQa(1);q.pressActionForQa('laser',true);const samples=[];let inhibited=0;for(let i=0;i<40;i++){q.stepDeterministicForQa(1);const s=q.getState(),b=q.getOpticStateForQa();if(s.laserActive){const dir=b.end.map((x,j)=>x-b.origin[j]);const length=Math.hypot(...dir);samples.push(s.fwd.reduce((sum,x,j)=>sum+x*dir[j]/length,0));}else inhibited++;}q.pressActionForQa('laser',false);return {samples,inhibited};});assert(d.samples.length);assert(d.inhibited>0,'Did not inhibit a backward shot');assert(d.samples.every(x=>x>0.05),'Beam emitted into rear hemisphere');return {samples:d.samples.length,inhibited:d.inhibited,minFacing:Math.min(...d.samples)};
});
await arena();await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.toggleMap(false);q.spawnCombatTargetForQa('robot_heavy',12);});await page.keyboard.press('KeyL');await page.keyboard.down('KeyY');await page.waitForTimeout(350);await page.screenshot({path:`${out}/optic-ground.png`});await page.keyboard.up('KeyY');
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.teleportToRegion('zona_pruebas',0,12,24,true);});await page.keyboard.down('KeyY');await page.waitForTimeout(300);await page.screenshot({path:`${out}/optic-flight.png`});await page.keyboard.up('KeyY');
} finally {await browser.close();fs.writeFileSync(`${out}/optic-results.json`,JSON.stringify({results,errors},null,2));}
assert.equal(errors.length,0,errors.join('\n'));assert(results.every(x=>x.pass),'Optic QA failed');
