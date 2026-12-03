import fs from 'node:fs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const out = 'output/v49/hero';
fs.mkdirSync(out,{recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true});
const page = await browser.newPage({viewport:{width:1440,height:900}});
const errors=[], samples=[];
page.on('pageerror',error=>errors.push(error.message));
try {
  await page.goto('http://127.0.0.1:4177/?v49=1&hero=rig');
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing');
  await page.waitForFunction(()=>!window.__IMPACT_DEMO__.getHeroRigForQa().loading);
  const initial=await page.evaluate(()=>window.__IMPACT_DEMO__.getHeroRigForQa());
  assert(initial.visible,initial.error??'Candidate rig invisible');
  for (const pose of ['idle','walk','run','flight','land','punch','dodge','carry','optic']) {
    const state=await page.evaluate(pose=>{
      const q=window.__IMPACT_DEMO__;
      q.restoreAllWorld();q.enterTestArena();q.toggleMap(true);q.setWorldTimeForQa(10.5);
      q.teleportToRegion('zona_pruebas',0,0.36,25);
      const set=(action,down)=>q.pressActionForQa(action,down);
      const tap=(action)=>{set(action,true);set(action,false);};
      const steps=(n)=>{for(let i=0;i<n;i++)q.stepDeterministicForQa(1);};
      steps(8);
      if(pose==='walk'||pose==='run') {
        if(pose==='walk')set('walkSlow',true);
        set('moveForward',true);steps(17);
      }else if(pose==='flight'){
        tap('toggleFlight');set('jumpAscend',true);steps(55);
        set('jumpAscend',false);set('moveForward',true);steps(42);
      }else if(pose==='land'){
        q.teleportToRegion('zona_pruebas',0,3.4,25,true);tap('toggleFlight');
        for(let i=0;i<75;i++){
          steps(1);
          if(q.getState().motionState.includes('aterrizaje')){steps(3);break;}
        }
      }else if(pose==='punch'){
        tap('chargedAttack');steps(13);
      }else if(pose==='dodge'){
        tap('dodge');steps(8);
      }else if(pose==='carry'){
        const car=q.getVehicleList().find(v=>v.cityId==='zona_pruebas');
        q.liftTrafficCarById(car.id);steps(12);
      }else if(pose==='optic'){
        q.spawnCombatTargetForQa('robot_heavy',12);tap('lockTarget');set('laser',true);steps(15);
      }
      return {pose, state:q.getState(), rig:q.getHeroRigForQa(), optic:q.getOpticStateForQa()};
    },pose);
    const {rig,state:hero}=state;
    assert(rig.visible);
    assert(rig.rig.eyes.flat().every(Number.isFinite));
    assert(rig.rig.hands.flat().every(Number.isFinite));
    assert(rig.rig.soles.flat().every(Number.isFinite));
    if(['idle','walk','run','land'].includes(pose))assert(Math.min(...rig.rig.soles.map(p=>p[1]))>-.32,`Foot below support in ${pose}`);
    if(pose==='carry')assert(hero.heldLabel,'No vehicle held');
    if(pose==='optic'){
      assert(hero.laserActive);
      assert(Math.hypot(...state.optic.origin.map((x,i)=>x-state.optic.visualOrigin[i]))<.45,'Optic origin and visual emitter diverged');
    }
    samples.push(state);
    await page.screenshot({path:`${out}/${pose}.png`,style:'#ui-root, #fx-canvas, #ui, #hud-root {visibility:hidden!important}'});
  }
  assert.deepEqual(errors,[]);
} finally {
  fs.writeFileSync(`${out}/results.json`,JSON.stringify({samples,errors},null,2));
  await browser.close();
}
console.log(`${samples.length} poses with a loaded H01. Inspect screenshots for deformation and contact defects.`);
