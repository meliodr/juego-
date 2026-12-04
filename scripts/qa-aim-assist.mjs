import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const base=process.argv[2] ?? 'http://127.0.0.1:4256/';
const out=resolve(process.argv[3] ?? 'output/qa-asistencia');
mkdirSync(out,{recursive:true});
const errors=[];
const browser=await chromium.launch({channel:'chrome'});
let result={};
try {
  const p=await browser.newPage({viewport:{width:1100,height:660}});
  await p.routeWebSocket(/.*/,()=>{});
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);
  await p.waitForFunction(()=>window.__IMPACT_DEMO__?.getState(),null,{timeout:90000});
  result=await p.evaluate(()=>{
    const q=window.__IMPACT_DEMO__, get=()=>q.getState(), optic=()=>q.getOpticStateForQa();
    const step=n=>q.stepDeterministicForQa(n), press=(k,d)=>q.pressActionForQa(k,d);
    const tap=k=>{press(k,true);press(k,false);};
    const norm=a=>Math.hypot(...a), sub=(a,b)=>a.map((v,i)=>v-b[i]),add=(a,b,k=1)=>a.map((v,i)=>v+k*b[i]);
    const unit=a=>a.map(v=>v/norm(a)),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
    const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const enemy=id=>q.getCombatTargets().find(e=>e.id===id);
    function reticle(){
      q.toggleDiagnostics(false);
      const el=document.querySelector('#hud-aim-reticle');
      return {tracking:el.classList.contains('tracking'),visible:getComputedStyle(el).display!=='none'};
    }
    function reset(x=-30,z=-105){
      q.restoreAllWorld();q.enterTestArena();q.teleportToRegion('zona_pruebas',x,.18,z,false);
      q.setCameraPitchForQa(0);for(let i=0;i<5;i++)step(1);
    }
    function aim(id,degrees=0){
      const e=enemy(id), center=add(e.pos,unit(e.pos),e.kind==='robot_heavy'?1.25:.65);
      const origin=q.getCameraState().pos, to=sub(center,origin), side=unit(cross(unit(to),unit(e.pos)));
      q.aimAtForQa(add(center,side,Math.tan(degrees*Math.PI/180)*norm(to)));
    }
    function punch(dist,side,wall=false){
      reset(-30,wall?-82:-105);
      const id=q.spawnCombatTargetForQa('robot_heavy',dist,side);
      if(wall)q.spawnOcclusionWallForQa();
      const hp=enemy(id).hp;
      tap('lightAttack');const info=optic();step(19);
      return {selected:info.meleeTarget===id,correction:info.meleeCorrectionDeg,hp,after:enemy(id).hp};
    }
    const near=punch(3.25,1.66),outside=punch(11,1.4),rear=punch(-3,.3);
    function punchCrate(distance){
      reset(12,12-distance);
      const id='arena_wt_light',crate=()=>q.getPropsForQa().find(p=>p.id===id);
      const before=crate(),feet=get().pos,up=unit(feet),origin=add(feet,up,1.15);
      const to=sub(before.pos,origin),onGround=add(to,up,-dot(to,up)),straight=unit(onGround);
      const side=unit(cross(straight,up));
      // A 1.30 m crate can cover at most sqrt(2)*.65 m sideways even if rotated 45 degrees.
      const manual=unit(add(straight,side,Math.tan(Math.asin(1.02/norm(onGround)))));
      q.aimAtForQa(add(q.getCameraState().pos,manual,24));
      const actual=q.getCameraState().forward;
      const lateralMiss=Math.abs(dot(to,unit(cross(actual,up))));
      tap('lightAttack');const selection=optic();
      let peakSpeed=0;
      for(let i=0;i<20;i++){step(1);peakSpeed=Math.max(peakSpeed,norm(crate().velocity));}
      return {id:selection.meleeObject,target:selection.meleeTarget,distance:norm(to),manualMiss:lateralMiss,
        visualHalfDiagonal:Math.SQRT2*.65,correction:selection.meleeCorrectionDeg,peakSpeed,travel:norm(sub(crate().pos,before.pos))};
    }
    const crateNear=punchCrate(3.35),crateFar=punchCrate(9);
    reset(-30,-125);
    const moving=q.spawnCombatTargetForQa('rival_flyer',32,-.2);
    const other=q.spawnCombatTargetForQa('robot_heavy',37,6.3);
    const otherHp=enemy(other).hp;
    // Enter the normal over-shoulder stance before setting the initial mouse direction.
    window.dispatchEvent(new MouseEvent('mousedown',{button:2,bubbles:true}));
    for(let i=0;i<20;i++)step(1);
    aim(moving,3.0);step(1);
    const preview=optic(),preAimReticle=reticle();
    const start=enemy(moving).pos,path=[];
    press('laser',true);
    for(let i=0;i<24;i++){
      // The normal camera update runs on every fixed step; no aiming calls during pursuit.
      step(1);const s=optic();path.push({id:s.assistedTarget,hit:s.collider,correction:s.correctionDeg});
    }
    const delta=norm(sub(enemy(moving).pos,start)),beforeSwitch=enemy(other).hp;
    aim(other);step(1);const switched=optic();
    aim(other,18);step(1);const departed=optic();
    press('laser',false);
    aim(other);step(1);
    const beforeRelease=optic().assistedTarget===other,heldReticle=reticle();
    window.dispatchEvent(new MouseEvent('mouseup',{button:2,bubbles:true}));step(1);
    const release=optic(),releasedReticle=reticle();
    reset(-30,-155);
    const distant=q.spawnCombatTargetForQa('robot_heavy',96,0);
    aim(distant,2.9);press('laser',true);step(1);const limited=optic();press('laser',false);
    const blockedMelee=punch(4.6,0,true);
    reset(-30,-85);
    const hidden=q.spawnCombatTargetForQa('robot_heavy',10,0);
    q.spawnOcclusionWallForQa();aim(hidden);const before=enemy(hidden).hp;
    press('laser',true);step(3);const occlusion=optic();press('laser',false);
    return {near,outside,rear,crateNear,crateFar,reticle:{preAimReticle,beforeRelease,heldReticle,releasedReticle},preview:{active:preview.assistedTarget===moving,correction:preview.correctionDeg},
      tracking:{ticks:path.length,tracked:path.filter(t=>t.id===moving).length,hits:path.filter(t=>t.hit===moving).length,
        correctionMax:Math.max(...path.map(t=>t.correction)),movement:delta,otherUntouched:beforeSwitch===otherHp},
      switched:switched.assistedTarget===other,departed:departed.assistedTarget===null,released:release.assistedTarget===null,
      range:{assisted:limited.assistedTarget!==null,hit:limited.collider===distant},blockedMelee,
      occlusion:{assisted:occlusion.assistedTarget,hit:occlusion.collider,hpBefore:before,hpAfter:enemy(hidden).hp}};
  });
  assert(result.near.selected && result.near.correction>1 && result.near.correction<=16.1 && result.near.after===0,'golpe asistido cercano');
  assert(!result.outside.selected && result.outside.hp===result.outside.after && !result.rear.selected && result.rear.hp===result.rear.after,'alcance y cono del golpe');
  assert(result.crateNear.manualMiss>result.crateNear.visualHalfDiagonal && result.crateNear.id==='col_prop_arena_wt_light' && !result.crateNear.target,'seleccionar una caja cerca del borde');
  assert(result.crateNear.correction>0 && result.crateNear.correction<=12.01 && result.crateNear.peakSpeed>1 && result.crateNear.travel>.1,'la caja recibe el golpe');
  assert(result.crateFar.distance>4.7 && result.crateFar.id===null && result.crateFar.peakSpeed<.01 && result.crateFar.travel<.01,'caja fuera de alcance');
  const hud=result.reticle;
  assert(hud.preAimReticle.visible && hud.preAimReticle.tracking && hud.beforeRelease && hud.heldReticle.tracking && !hud.releasedReticle.tracking && !hud.releasedReticle.visible,'testigo de preapuntar y soltar');
  assert(result.preview.active && result.preview.correction>1,'preapuntar sin disparar');
  assert(result.tracking.tracked>=12 && result.tracking.hits>=8 && result.tracking.movement>1 && result.tracking.otherUntouched,'seguimiento móvil');
  assert(result.tracking.correctionMax<=3.41 && result.switched && result.departed && result.released,'corrección limitada y liberación');
  assert(!result.range.assisted && !result.range.hit,'fuera del alcance de la ayuda');
  assert(!result.blockedMelee.selected && result.blockedMelee.hp===result.blockedMelee.after,'puño detrás de pared');
  assert(!result.occlusion.assisted && result.occlusion.hpBefore===result.occlusion.hpAfter && result.occlusion.hit?.includes('qa_wall'),'rayo bloqueado');
  assert.deepEqual(errors,[]);
} finally {
  writeFileSync(resolve(out,'asistencia.json'),JSON.stringify({result,errors},null,2));
  await browser.close();
}
