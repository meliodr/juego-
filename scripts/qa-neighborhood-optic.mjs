import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {chromium} from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const url=new URL('?prueba=derribo',args.find(arg => !arg.startsWith('--'))??'http://127.0.0.1:4256/');
const out='output/optica';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
try {
  await page.goto(url.href);
  await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getState().screen==='playing' &&
    window.__IMPACT_DEMO__.getHeroRigForQa().visible===expectRig,!publicBuild);
  const id=await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;
    return q.getNeighborhoodsForQa().find(a=>a.regionId==='costa_ambar').buildings
      .filter(b=>b.id.includes('_manzana_')&&b.height>=8).sort((a,b)=>a.x-b.x||a.z-b.z)[0].id;
  });
  const state=()=>page.evaluate(id=>{
    const q=window.__IMPACT_DEMO__,structures=q.getCityDestructionForQa().structures;
    const lot=structures.find(s=>s.id===id), laser=q.getOpticStateForQa();
    return {lot:lot.id,health:lot.health,collapsed:lot.collapsed,rubble:lot.rubbleActive,
      targets:lot.structuralColliders,collider:laser.collider,scars:laser.burns.scars,
      neighbors:structures.filter(s=>s.regionId===lot.regionId && s.collapsed && s.id!==id).map(s=>s.id),
      cuts:q.getCutStatusForQa().cuts.map(c=>c.id)};
  },id);
  const before=await state();
  await page.locator('#game-canvas').click({position:{x:720,y:450},force:true});
  await page.mouse.down({button:'right'});
  await page.evaluate(id=>{
    const q=window.__IMPACT_DEMO__,lot=q.getCityDestructionForQa().structures.find(s=>s.id===id);
    const b=q.getNeighborhoodsForQa().flatMap(a=>a.buildings).find(b=>b.id===id);
    const point=lot.base.map((component,i)=>component+lot.up[i]*Math.min(12,b.height*.64));
    q.aimAtForQa(point);
    const norm=a=>{const length=Math.hypot(...a);return a.map(x=>x/length);};
    const sub=(a,b)=>a.map((x,i)=>x-b[i]);
    const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
    const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    for(let round=0;round<24;round++){
      for(let i=0;i<12;i++)q.stepDeterministicForQa(1);
      const camera=q.getCameraState(),view=norm(sub(camera.lookAt,camera.pos)),target=norm(sub(point,camera.pos));
      const level=v=>norm(v.map((x,i)=>x-camera.up[i]*dot(v,camera.up)));
      const a=level(view),c=level(target);
      const yaw=Math.atan2(dot(cross(a,c),camera.up),dot(a,c));
      const pitch=Math.asin(dot(target,camera.up))-Math.asin(dot(view,camera.up));
      if(Math.hypot(pitch,yaw)<.002)break;
      window.dispatchEvent(new MouseEvent('mousemove',{movementX:Math.round(-yaw*.8/.0022),movementY:Math.round(-pitch*.8/.0022)}));
    }
  },id);
  await page.keyboard.down('y');
  await page.waitForFunction(id=>{
    const q=window.__IMPACT_DEMO__,lot=q.getCityDestructionForQa().structures.find(s=>s.id===id);
    return lot.structuralColliders.includes(q.getOpticStateForQa().collider);
  },id,{timeout:4500});
  const contact=await state();
  await page.screenshot({path:out+'/impacto-sostenido.jpg',quality:89});
  await page.waitForFunction(id=>window.__IMPACT_DEMO__.getCityDestructionForQa().structures.find(s=>s.id===id).collapsed,id,{timeout:4500});
  await page.keyboard.up('y');await page.mouse.up({button:'right'});
  await page.waitForFunction(id=>window.__IMPACT_DEMO__.getCityDestructionForQa().structures.find(s=>s.id===id).rubbleActive,id);
  const after=await state();
  assert(!before.collapsed && contact.targets.includes(contact.collider) && after.rubble);
  assert.deepEqual(after.cuts,[]);assert.deepEqual(after.neighbors,[]);assert.deepEqual(errors,[]);
  const loose=await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__,props=q.getPropsForQa();
    const slab=props.find(p=>p.label==='Losa fracturada');
    if(!slab)throw Error('El derribo activo no soltó la losa');
    const {up,fwd}=q.getState(), feet=slab.pos.map((x,i)=>x-up[i]*.7-fwd[i]*1.6);
    q.aimAtForQa(slab.pos,feet);q.stepDeterministicForQa(2);
    return slab.id;
  });
  await page.keyboard.press('g');
  const held=await page.evaluate(()=>window.__IMPACT_DEMO__.getState().heldLabel);
  assert.equal(held,'Losa fracturada');
  await page.waitForTimeout(450);
  await page.screenshot({path:out+'/losa-fracturada-en-manos.jpg',quality:90});
  writeFileSync(out+'/impacto-sostenido.json',JSON.stringify({url:url.href,before,contact,after,loose,held,errors},null,2));
  console.log({lot:id,firstContact:contact.collider,firstHealth:before.health,finalHealth:after.health,rubble:after.rubble});
} catch (error) {
  const debug=await page.evaluate(()=>{
    const q=window.__IMPACT_DEMO__;
    return {state:q?.getState(),beam:q?.getOpticStateForQa(),lens:q?.getCameraState(),cut:q?.getCutStatusForQa()};
  });
  writeFileSync(out+'/impacto-sostenido-error.json',JSON.stringify(debug,null,2));
  throw error;
} finally {await browser.close();}
