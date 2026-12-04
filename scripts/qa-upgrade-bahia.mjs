import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const out=path.resolve('output/bahia-regression');fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const results=[];
async function test(name,fn){try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name,JSON.stringify(detail));}catch(e){results.push({name,pass:false,error:e.message});console.log('FAIL',name,e.message);}}
try{
await page.goto('http://127.0.0.1:4175/');await page.waitForFunction(()=>window.__IMPACT_DEMO__);await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.startSandbox();q.toggleMap(true);q.stepDeterministicForQa(5);});
await test('Charge jump cannot walk, sprint or punch',async()=>{
 const data=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.teleportToRegion('central',18,0.35,52);q.stepDeterministicForQa(8);const a=q.getState();q.pressActionForQa('jumpAscend',true);q.pressActionForQa('moveForward',true);q.pressActionForQa('sprintBoost',true);q.pressActionForQa('lightAttack',true);q.stepDeterministicForQa(60);const b=q.getState();q.pressActionForQa('moveForward',false);q.pressActionForQa('sprintBoost',false);q.pressActionForQa('lightAttack',false);q.pressActionForQa('jumpAscend',false);q.stepDeterministicForQa(8);return{distance:Math.hypot(...b.pos.map((x,i)=>x-a.pos[i])),charge:b.jumpCharge,state:b.motionState,after:q.getState().motionState};});
 assert(data.distance<0.15,`Moved ${data.distance}m while charging`);assert(data.charge>0.4);assert.equal(data.state,'supersalto_carga');return data;
});
await test('Tactical minimap contains roads and buildings',async()=>{const m=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.teleportToRegion('central',18,0.35,52);q.stepDeterministicForQa(3);return q.getTacticalMap();});assert(m.roads>0);assert(m.buildings>10);return m;});
await test('NPC collider, impulse and recovery',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.stepDeterministicForQa(3);const n=q.getNpcPhysics()[0];if(!n)throw Error('No visible NPC');q.fireImpulseAtNpcForQa(n.id);q.stepDeterministicForQa(15);const b=q.getNpcPhysics().find(x=>x.id===n.id);q.stepDeterministicForQa(180);const c=q.getNpcPhysics().find(x=>x.id===n.id);return{initial:n,displaced:b,recovered:c};});
 assert(d.displaced);assert(Math.hypot(...d.displaced.pos.map((x,i)=>x-d.initial.pos[i]))>0.4);assert(d.recovered?.pos.every(Number.isFinite));return d;
});
await test('Target lock, camera follows, laser damages enemy',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.enterTestArena();q.toggleMap(true);q.teleportToRegion('zona_pruebas',0,0.4,24);q.stepDeterministicForQa(3);const id=q.spawnCombatTargetForQa('robot_heavy',9);q.pressActionForQa('lockTarget',true);q.pressActionForQa('lockTarget',false);const locked=q.getState().lockedTargetId;const before=q.getCombatTargets().find(e=>e.id===id);q.pressActionForQa('laser',true);q.stepDeterministicForQa(35);const during=q.getState();const after=q.getCombatTargets().find(e=>e.id===id);const camera=q.getCameraState();q.pressActionForQa('laser',false);q.stepDeterministicForQa(2);return{id,locked,before,after,during,camera};});
 assert.equal(d.locked,d.id);assert(d.after.hp<d.before.hp,`HP ${d.before.hp} -> ${d.after.hp}`);assert(d.during.laserActive);return d;
});
await test('Laser overheats and cools',async()=>{const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.pressActionForQa('laser',true);q.stepDeterministicForQa(300);const hot=q.getState();q.pressActionForQa('laser',false);q.stepDeterministicForQa(180);return{hot,cool:q.getState()};});assert(d.hot.laserOverheated);assert(!d.cool.laserOverheated);return {hot:d.hot.laserHeat,cool:d.cool.laserHeat};});
await test('Car stays anchored during fast flight',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;const car=q.getVehicleList().find(v=>v.id==='arena_sedan');if(!car)throw Error('No arena car');const lifted=q.liftTrafficCarById(car.id);if(q.getHeldPhysicsForQa()?.id!==car.id)throw Error('Target sedan was not lifted');q.pressActionForQa('toggleFlight',true);q.pressActionForQa('toggleFlight',false);q.pressActionForQa('jumpAscend',true);q.stepDeterministicForQa(90);q.pressActionForQa('jumpAscend',false);q.pressActionForQa('speedUp',true);q.pressActionForQa('speedUp',false);q.pressActionForQa('moveForward',true);q.pressActionForQa('sprintBoost',true);let maxDistance=0;for(let i=0;i<90;i++){q.stepDeterministicForQa(1);const s=q.getState();if(s.heldPos)maxDistance=Math.max(maxDistance,Math.hypot(...s.heldPos.map((x,j)=>x-s.pos[j])));}const s=q.getState();q.pressActionForQa('moveForward',false);q.pressActionForQa('sprintBoost',false);q.releaseHeldForQa(false);return{lifted,maxDistance,speed:s.speedActual,held:s.heldLabel};});
 assert(d.held);assert(d.maxDistance<6,`Carry distance ${d.maxDistance}`);return d;
});
await test('Fast flight breaches real building shell and preserves hole',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.restoreAllWorld();q.toggleMap(true);const setup=q.launchAtBuildingForQa();if(!setup)throw Error('No building panel');q.pressActionForQa('moveForward',true);q.stepDeterministicForQa(70);q.pressActionForQa('moveForward',false);const s=q.getState();const broken=q.getBuildingSections().filter(x=>x.broken);const section=q.getBuildingSections().find(x=>x.id===setup.id);q.teleportToRegion('forja_sur');q.stepDeterministicForQa(2);q.teleportToRegion('central');q.stepDeterministicForQa(2);return{setup,end:s.pos,speed:s.speedActual,broken:broken.length,section,persists:q.getItemBrokenState(setup.id)};});
 assert(d.section.broken,'Entry section intact');assert(d.persists);const dot=d.end.reduce((s,x,i)=>s+(x-d.setup.pos[i])*d.setup.normal[i],0);assert(dot< -1,`Did not cross facade: ${dot}`);return{...d,dot};
});
await test('Civilian blocks walking and receives contact impulse',async()=>{
 const d = await page.evaluate(() => {
   const q = window.__IMPACT_DEMO__;
   q.enterTestArena();
   q.toggleMap(true);
   q.teleportToRegion('zona_pruebas', 0, 0.35, 30);
   const id = q.spawnCivilianForQa(2.5);
   q.stepDeterministicForQa(2);
   const findCivilian = () => q.getNpcPhysics().find(n => n.id === id);
   const before = findCivilian();
   q.pressActionForQa('moveForward', true);
   for (let step = 0; step < 45; step++) {
     q.stepDeterministicForQa(1);
     const { pos } = findCivilian();
     if (Math.hypot(...pos.map((v, i) => v - before.pos[i])) > 0.11) break;
   }
   q.pressActionForQa('moveForward', false);
   return { before, after: findCivilian(), hero: q.getState() };
 });
 assert(d.before.hasCollider);assert(d.after.hasCollider);assert(Math.hypot(...d.after.pos.map((x,i)=>x-d.before.pos[i]))>0.1,'Civilian did not react');return d;
});
await test('Punch hits a nearby enemy',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.enterTestArena();q.toggleMap(true);q.teleportToRegion('zona_pruebas',24,0.35,30);q.stepDeterministicForQa(3);const id=q.spawnCombatTargetForQa('robot_heavy',3);const before=q.getCombatTargets().find(e=>e.id===id);q.pressActionForQa('lightAttack',true);q.pressActionForQa('lightAttack',false);q.stepDeterministicForQa(13);return{before,after:q.getCombatTargets().find(e=>e.id===id)};});
 assert(d.after.hp<d.before.hp);return d;
});
await test('Controller flight toggle can be used repeatedly',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.enterTestArena();q.toggleMap(true);q.teleportToRegion('zona_pruebas',0,0.35,30);const original=navigator.getGamepads;let pressed=false;const buttons=()=>Array.from({length:16},(_,i)=>({pressed:i===14&&pressed,value:i===14&&pressed?1:0}));Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[{connected:true,axes:[0,0,0,0],buttons:buttons()}]});try{q.processGamepadForQa();pressed=true;q.processGamepadForQa();const first=q.getState().isFlying;pressed=false;q.processGamepadForQa();pressed=true;q.processGamepadForQa();const second=q.getState().isFlying;return{first,second};}finally{Object.defineProperty(navigator,'getGamepads',{configurable:true,value:original});q.processGamepadForQa();}});
 assert(d.first);assert(!d.second);return d;
});
await test('Laser is stopped by an intact wall',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.enterTestArena();q.toggleMap(true);q.teleportToRegion('zona_pruebas',-30,0.4,-85);q.stepDeterministicForQa(3);const id=q.spawnCombatTargetForQa('robot_heavy',10);q.spawnOcclusionWallForQa();const before=q.getCombatTargets().find(e=>e.id===id);q.pressActionForQa('lockTarget',true);q.pressActionForQa('lockTarget',false);const locked=q.getState().lockedTargetId;q.pressActionForQa('laser',true);q.stepDeterministicForQa(6);q.pressActionForQa('laser',false);return{before,after:q.getCombatTargets().find(e=>e.id===id),locked};});
 assert.equal(d.locked,null);assert.equal(d.before.hp,d.after.hp);return d;
});
await test('Target can be cycled and released',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.enterTestArena();q.toggleMap(true);q.teleportToRegion('zona_pruebas',0,0.4,24);q.stepDeterministicForQa(3);q.spawnCombatTargetForQa('robot_heavy',12,4);q.spawnCombatTargetForQa('support_unit',12,-4);q.pressActionForQa('lockTarget',true);q.pressActionForQa('lockTarget',false);const first=q.getState().lockedTargetId;q.pressActionForQa('cycleTarget',true);q.pressActionForQa('cycleTarget',false);const second=q.getState().lockedTargetId;q.pressActionForQa('lockTarget',true);q.pressActionForQa('lockTarget',false);return{first,second,released:q.getState().lockedTargetId};});
 assert(d.first&&d.second&&d.first!==d.second);assert.equal(d.released,null);return d;
});
await test('Ground and flight remain stable across planet poles',async()=>{
 const d=await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;const states=[];for(const [lat,lon] of [[90,0],[-90,180],[0,179.9],[45,-110]]){q.teleportToLatLon(lat,lon,25,true);q.pressActionForQa('moveForward',true);q.stepDeterministicForQa(90);q.pressActionForQa('moveForward',false);states.push({s:q.getState(),camera:q.getCameraState()});}return states;});
 assert(d.every(x=>x.s.pos.every(Number.isFinite)&&x.camera.pos.every(Number.isFinite)));return d.map(x=>({lat:x.s.latDeg,lon:x.s.lonDeg,alt:x.s.altitudeM}));
});
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.teleportToRegion('central',18,0.35,52);q.toggleMap(false);});await page.waitForTimeout(700);await page.screenshot({path:path.join(out,'after-central.png')});
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.enterTestArena();q.teleportToRegion('zona_pruebas',0,0.4,24);q.spawnCombatTargetForQa('robot_heavy',9);});await page.keyboard.press('KeyL');await page.keyboard.down('KeyY');await page.waitForTimeout(300);await page.screenshot({path:path.join(out,'after-combat.png')});await page.keyboard.up('KeyY');
console.log('Render',await page.evaluate(()=>window.__IMPACT_DEMO__.getRenderInfo()));
}finally{await browser.close();fs.writeFileSync(path.join(out,'qa-results.json'),JSON.stringify({results,errors},null,2));}
assert.equal(errors.length,0,errors.join('\n'));assert(results.every(r=>r.pass),'Some QA scenarios failed');
