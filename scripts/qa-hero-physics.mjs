import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const out = resolve(process.argv[3] ?? 'output/qa-fisicas-heroe');
mkdirSync(out,{recursive:true});
const errors = [];
const report = {};
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  const page = await browser.newPage({viewport:{width:1000,height:650}});
  await page.routeWebSocket(/.*/,()=>{});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(new URL('?coloso=kaiju', process.argv[2] ?? 'http://127.0.0.1:4256/').href);
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing',null,{timeout:90000});
  await page.waitForFunction(()=>window.__IMPACT_DEMO__.getHeroRigForQa().visible,null,{timeout:60000});
  await page.evaluate(()=>window.__IMPACT_DEMO__.toggleMap(true));
  report.coloso = await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__, step=n=>q.stepDeterministicForQa(n), get=()=>q.getColossusEncounterForQa();
    const press=(a,down)=>q.pressActionForQa(a,down), tap=a=>{press(a,true);press(a,false)};
    const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
    const positionNear=()=>{
      const e=get(), hero=q.getState(), n=hero.pos.map((x,i)=>x-e.pos[i]);
      const length=Math.hypot(...n);
      const observer=e.pos.map((x,i)=>x+ n[i]*6/length + hero.up[i]*1.1);
      q.aimAtForQa(e.pos,observer);
      step(2);
    };
    positionNear();
    const start=get().pos;
    tap('pushProp');step(24);
    const pushed=get().pos, pushedM=dist(start,pushed);
    positionNear();tap('grabCatch');step(6);
    const held=q.getState().heldLabel, initialHeight=Math.hypot(...get().pos);
    press('jumpAscend',true);step(70);press('jumpAscend',false);
    const riseM=Math.hypot(...get().pos)-initialHeight;
    const grip=q.getHeldGripForQa();
    return {held,pushedM,riseM,heldPos:get().pos,heroPos:q.getState().pos,
      gripErrorsM:grip?.contacts.map((v,i)=>dist(v,grip.wrists[i]))};
  });
  await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;q.setCameraPitchForQa(-.12);
    for(let i=0;i<85;i++) q.stepDeterministicForQa(1);
  });
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.screenshot({path:resolve(out,'agarre.png'),style:'#ui-root,#fx-canvas{visibility:hidden!important}'});
  report.lanzamiento = await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__, get=()=>q.getColossusEncounterForQa(), before=get().pos;
    q.pressActionForQa('throwCharge',true);q.stepDeterministicForQa(42);q.pressActionForQa('throwCharge',false);
    const first=q.getCombatTargets().find(e=>e.kind==='kaiju');
    q.stepDeterministicForQa(60);
    const after=get().pos;
    q.stepDeterministicForQa(420);
    const final=get();
    return {thrown:first.thrown,releaseSpeed:Math.hypot(...first.velocity), travelM:Math.hypot(...after.map((x,i)=>x-before[i])),finalState:final.state,support:q.getSupportForQa(final.pos),finalPos:final.pos};
  });
  report.punoGigante = await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__, e=q.getColossusEncounterForQa(), body=e.points.body, axis=e.pos.map(x=>x/Math.hypot(...e.pos));
    const radial=body.map((x,i)=>x-e.pos[i]), y=radial.reduce((sum,x,i)=>sum+x*axis[i],0);
    const fwd=radial.map((x,i)=>x-axis[i]*y), len=Math.hypot(...fwd);
    const observer=body.map((x,i)=>x+fwd[i]*3.4/len-axis[i]*1.15);
    q.aimAtForQa(body,observer);q.stepDeterministicForQa(1);
    q.pressActionForQa('lightAttack',true);q.pressActionForQa('lightAttack',false);
    q.stepDeterministicForQa(24);return {before:e.hp,after:q.getColossusEncounterForQa()?.hp};
  });
  report.enemigos = await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;q.enterTestArena();q.toggleMap(true);
    const results=[];
    for(const kind of ['robot_heavy','support_unit','rival_flyer']){
      q.teleportToRegion('zona_pruebas',-10,.06,6,false);
      const id=q.spawnCombatTargetForQa(kind,2.4);
      const initial=q.getCombatTargets().find(e=>e.id===id);
      q.pressActionForQa('lightAttack',true);q.pressActionForQa('lightAttack',false);q.stepDeterministicForQa(20);
      const final=q.getCombatTargets().find(e=>e.id===id);
      results.push({kind,hp:initial.hp,after:final?.hp});
    }return results;
  });
  report.movimiento=await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__, s=()=>q.getState(), step=n=>q.stepDeterministicForQa(n), press=(a,down)=>q.pressActionForQa(a,down);
    const tap=a=>{press(a,true);press(a,false)};
    q.teleportToLatLon(-35,-110,170,true);q.setCameraPitchForQa(0);
    press('sprintBoost',true);step(95);const boost=s().speedActual;
    tap('rush');const rush=s().speedActual;press('sprintBoost',false);step(24);
    tap('toggleFlight');const initial=s();step(30);const coast=s();
    const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
    const radial=dot(coast.velocity,coast.up), tangent=Math.sqrt(coast.speedActual**2-radial**2);
    q.teleportToLatLon(-35,-110,12,true);tap('toggleFlight');step(240);
    const floating=s();
    press('descend',true);press('moveForward',true);step(130);press('descend',false);const submerged=s();
    press('moveForward',false);press('jumpAscend',true);step(170);press('jumpAscend',false);
    const surfaced=s();tap('toggleFlight');press('jumpAscend',true);step(60);press('jumpAscend',false);
    return {boost,rush,airborneSpeed:initial.speedActual,coastTangent:tangent,fallRadial:radial,radialDelta:radial-dot(initial.velocity,initial.up),
      floating:{depth:floating.waterDepthM,state:floating.motionState,flying:floating.isFlying,grounded:floating.isGrounded},
      submerged:{depth:submerged.waterDepthM,speed:submerged.speedActual,state:submerged.motionState},
      surfaced:surfaced.waterDepthM,exitFlying:s().isFlying};
  });
  report.npc=await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;
    q.teleportToRegion('zona_pruebas',-10,.06,6,false);
    const id=q.spawnCivilianForQa(4);q.stepDeterministicForQa(3);
    const get=()=>q.getNpcPhysics().find(n=>n.id===id), before=get().pos;
    q.fireImpulseAtNpcForQa(id);q.stepDeterministicForQa(15);const air=get().pos;
    q.stepDeterministicForQa(120);const final=get().pos;
    return {rise:Math.hypot(...air)-Math.hypot(...before), displacement:Math.hypot(...final.map((x,i)=>x-before[i])),hasCollider:get().hasCollider};
  });
  report.nadoGuardado=await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;
    q.teleportToLatLon(-35,-110,-7,false);
    q.pressActionForQa('moveForward',true);
    for(let i=0;i<45;i++)q.stepDeterministicForQa(1);
    const a=q.getHeroRigForQa().rig.hands[0];
    for(let i=0;i<20;i++)q.stepDeterministicForQa(1);
    const b=q.getHeroRigForQa().rig.hands[0];
    q.pressActionForQa('moveForward',false);
    const before=q.getState(),saved=q.saveGame();
    q.restoreAllWorld();const loaded=q.loadSavedGame();q.toggleMap(true);q.stepDeterministicForQa(1);
    const after=q.getState();
    return {saved,loaded,state:after.motionState,flying:after.isFlying,
      positionDelta:Math.hypot(...after.pos.map((v,i)=>v-before.pos[i])),strokeDelta:Math.hypot(...a.map((v,i)=>v-b[i]))};
  });
  report.suelo=await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__, s=()=>q.getState();
    q.teleportToRegion('zona_pruebas',-30,.05,6,false);q.stepDeterministicForQa(10);
    q.pressActionForQa('walkSlow',true);q.pressActionForQa('moveForward',true);q.stepDeterministicForQa(45);const walk=s();
    q.pressActionForQa('walkSlow',false);q.pressActionForQa('sprintBoost',true);q.stepDeterministicForQa(25);const sprint=s();
    q.pressActionForQa('sprintBoost',false);q.pressActionForQa('rush',true);const rush=s();
    return {walk:walk.motionState,walkSpeed:walk.speedActual,sprint:sprint.motionState,sprintSpeed:sprint.speedActual,rushSpeed:rush.speedActual};
  });
  assert(report.coloso.pushedM>2 && report.coloso.riseM>4 && report.coloso.held?.includes('Kaiju'));
  assert(report.coloso.gripErrorsM?.every(distance=>distance<.15));
  assert(report.lanzamiento.thrown && report.lanzamiento.travelM>10);
  assert.equal(report.punoGigante.after,0);
  assert(report.enemigos.every(e=>e.after===0));
  assert(report.movimiento.rush>report.movimiento.boost && report.movimiento.coastTangent>report.movimiento.airborneSpeed*.88 && report.movimiento.radialDelta<-5.5);
  assert(report.movimiento.floating.state==='natacion' && !report.movimiento.floating.flying && !report.movimiento.floating.grounded);
  assert(report.movimiento.submerged.depth>3 && report.movimiento.surfaced<1.8 && report.movimiento.exitFlying);
  assert(report.npc.rise>.1 && report.npc.displacement>1 && report.npc.hasCollider);
  assert(report.nadoGuardado.saved && report.nadoGuardado.loaded && !report.nadoGuardado.flying && report.nadoGuardado.state==='natacion');
  assert(report.nadoGuardado.positionDelta<.1 && report.nadoGuardado.strokeDelta>.06);
  assert(report.suelo.walk==='caminar' && report.suelo.sprintSpeed>12 && report.suelo.rushSpeed>report.suelo.sprintSpeed);
  assert.deepEqual(errors,[]);
} finally {
  writeFileSync(resolve(out,'resultados.json'),JSON.stringify({report,errors},null,2));
  await browser.close();
}
