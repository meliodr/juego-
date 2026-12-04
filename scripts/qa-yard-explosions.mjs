import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const folder='output/explosiones';
await fs.mkdir(folder,{recursive:true});
const source=`
import * as T from 'three';
import { DestructibleSystem } from './src/world/destructibles';
import { CollisionWorld } from './src/world/collision';
import { getRegionDef } from './src/world/planet';
import { VfxManager } from './src/character/vfx';
window.verify=()=>{
  const scene=new T.Scene(), collision=new CollisionWorld(), vfx=new VfxManager(scene), triggered=[];
  const system=new DestructibleSystem(scene,collision,vfx,{onExplosion:(_,radius,id)=>triggered.push(id)});
  const region='zona_pruebas',frame=getRegionDef(region).frame;
  system.setRegionLoaded(region,true);
  const add=(id,x,fuel=false)=>system.addSharedPropOnFrame(frame,region,{id,label:id,kind:'crate',cityId:region,
    lx:0,lyOffset:0,lz:0,mass:.05,permanent:true,size:[.5,.8,.5],collisionShape:'box',
    placement:{position:new T.Vector3(x,2130,0),quaternion:new T.Quaternion()},surface:'metal',
    breakage:{health:fuel?24:300,resistance:5,flammable:fuel,dustColor:0x999999,fragmentLabel:'Chapa',
      makeFragment:()=>new T.Group()}});
  const barrel=add('fuel',0,true),near=add('near',2),far=add('far',7),outside=add('outside',12);
  const hit=(force,id)=>system.applyImpactDamage({source:'player',pos:barrel.position,dir:new T.Vector3(1,0,0),
    radius:.5,force,speed:35,attackId:id},barrel.colliderId);
  for(let i=0;i<10;i++)hit(8,'light'+i);
  const weak=system.getExplosionState().total;
  hit(30,'optic_tick');
  const wave={total:system.getExplosionState().total, near:{hp:near.hp,speed:near.velocity.length()},far:{hp:far.hp,speed:far.velocity.length()},
    outside:{hp:outside.hp,speed:outside.velocity.length()}};
  hit(55,'again');const deduplicated=system.getExplosionState().total;
  const ids=system.getBrokenIds(); system.applySavedState(ids,[]);
  const loaded={total:system.getExplosionState().total,hidden:barrel.broken&&!collision.getBoxById(barrel.colliderId)};
  system.restoreZone(region);
  const restored=!barrel.broken&&!!collision.getBoxById(barrel.colliderId);
  for(let i=1;i<=6;i++)add('cluster'+i,.7+i*.65,true);
  hit(50,'heavy');
  const chain=system.getExplosionState().total-loaded.total;
  vfx.update(.02);
  const renderer=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
  renderer.setSize(320,200);
  const camera=new T.PerspectiveCamera(52,1.6,.1,40);camera.position.set(-4,2132,8);camera.lookAt(2,2130,0);
  renderer.render(scene,camera);const gl=renderer.getContext(), pixels=new Uint8Array(320*200*4);
  gl.readPixels(0,0,320,200,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let firePixels=0;
  for(let i=0;i<pixels.length;i+=4)if(pixels[i]>170&&pixels[i]>pixels[i+2]+35)firePixels++;
  renderer.dispose();
  return {weak,wave,deduplicated,loaded,restored,chain,firePixels,unique:new Set(triggered).size===triggered.length,vfx:vfx.frictionSnapshot()};
};`;
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,format:'iife',logLevel:'silent',write:false});
const browser=await chromium.launch({channel:'chrome',headless:true});
const output={};
try{
  const p=await browser.newPage({viewport:{width:1100,height:680}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await p.addScriptTag({content:bundle.outputFiles[0].text});
  const r=output.physics=await p.evaluate(()=>window.verify());
  assert(r.weak===0&&r.wave.total===1&&r.deduplicated===1&&r.loaded.total===1&&r.loaded.hidden&&r.restored);
  assert(r.wave.near.hp<r.wave.far.hp&&r.wave.far.hp<r.wave.outside.hp&&r.wave.outside.hp===300);
  assert(r.wave.near.speed>r.wave.far.speed&&r.wave.far.speed>r.wave.outside.speed&&r.wave.outside.speed===0);
  assert(r.chain===4&&r.unique&&r.vfx.particles<=r.vfx.limit&&r.vfx.particleDraws<=2);
  assert(r.firePixels>30&&r.vfx.activeExplosions===4);
  if(process.argv[2]){
    await p.goto(new URL('?prueba=patio',process.argv[2]).href,{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>!!window.__IMPACT_DEMO__?.getMapYardState().explosions);
    await p.waitForFunction(()=>window.__IMPACT_DEMO__.getMapYardState().ready,null,{timeout:60000});
    const state=await p.evaluate(()=>{
      const q=window.__IMPACT_DEMO__;
      q.poseMapYardForQa('yard_barrel',0,1.45,'yard');
      q.stepDeterministicForQa(4); q.pressActionForQa('chargedAttack',true);q.pressActionForQa('chargedAttack',false);
      for(let i=0;i<55&&!q.getMapYardState().explosions.total;i++)q.stepDeterministicForQa(1);
      const s=q.getMapYardState();
      return {explosions:s.explosions,gate:s.targets[0],broken:s.props.filter(p=>p.broken).map(p=>p.id),
        fragments:s.fragments.filter(p=>p.parentId==='yard_barrel').length};
    });
    output.yard=state;
    assert.equal(state.explosions.total,2);assert(state.gate.broken&&!state.gate.hasCollider);
    assert(state.broken.includes('yard_steel_drum_1')&&!state.broken.includes('yard_steel_drum_3'));
    assert.equal(state.fragments,2);
    await p.addStyleTag({content:'#ui-root,#hud-root{visibility:hidden!important}'});
    await p.screenshot({path:folder+'/cadena-patio.png'});
    const saved=await p.evaluate(()=>{
      const q=window.__IMPACT_DEMO__,total=q.getMapYardState().explosions.total;
      const ok=q.saveGame();q.restoreAllWorld();const intact=!q.getMapYardState().props.find(p=>p.id==='yard_barrel').broken;
      q.loadSavedGame();const s=q.getMapYardState();
      return {ok,intact,loaded:s.props.filter(p=>p.flammable&&p.broken).length,silent:s.explosions.total===total};
    });
    assert(saved.ok&&saved.intact&&saved.loaded===2&&saved.silent);output.saved=saved;
    await p.locator('#game-canvas').click({position:{x:34,y:35},force:true});
    const laser=await p.evaluate(()=>{
      const q=window.__IMPACT_DEMO__;
      q.restoreAllWorld();
      q.poseMapYardForQa('yard_barrel',0,6.5,'yard');
      const start=q.getMapYardState().explosions.total;
      const prop=q.getMapYardState().props.find(p=>p.id==='yard_barrel');
      const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
      const norm=a=>{const n=Math.hypot(...a);return a.map(x=>x/n);};
      const sub=(a,b)=>a.map((x,i)=>x-b[i]);
      const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
      // Aim using the same mouse input as play. Re-evaluate the actual view after shoulder-camera smoothing.
      for(let round=0;round<18;round++){
        for(let frame=0;frame<12;frame++)q.stepDeterministicForQa(1);
        const cam=q.getCameraState(), target=norm(sub(prop.position,cam.pos)), view=norm(sub(cam.lookAt,cam.pos));
        const level=v=>norm(v.map((x,i)=>x-cam.up[i]*dot(v,cam.up)));
        const a=level(view),b=level(target);
        const yaw=Math.atan2(dot(cross(a,b),cam.up),dot(a,b));
        const pitch=Math.asin(dot(target,cam.up))-Math.asin(dot(view,cam.up));
        if(Math.hypot(yaw,pitch)<.003)break;
        window.dispatchEvent(new MouseEvent('mousemove',{movementX:Math.round(-yaw*.8/.0022),movementY:Math.round(-pitch*.8/.0022)}));
      }
      q.pressActionForQa('laser',true);
      for(let frame=0;frame<35&&q.getMapYardState().explosions.total===start;frame++)q.stepDeterministicForQa(1);
      q.pressActionForQa('laser',false);
      return {bursts:q.getMapYardState().explosions.total-start, broken:q.getMapYardState().props.find(p=>p.id===prop.id).broken,
        locked:document.pointerLockElement?.id==='game-canvas'};
    });
    assert(laser.locked&&laser.broken&&laser.bursts===2,JSON.stringify(laser));
    output.laser=laser;
    await p.screenshot({path:folder+'/combustible-rayo.png'});
  }
  assert.deepEqual(errors,[]);output.errors=errors;
  await fs.writeFile(folder+'/resultados.json',JSON.stringify(output,null,2));console.log(JSON.stringify(output,null,2));
}finally{await browser.close();}
