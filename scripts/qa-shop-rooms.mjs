import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const base=process.argv[2]??'http://127.0.0.1:4266/';
const folder=process.argv[3]??'output/qa-mundo-vivo/comercios';
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({channel:'chrome'}),p=await browser.newPage({viewport:{width:1360,height:810}});
const report={errors:[]};
await p.routeWebSocket(/.*/,()=>{});
p.on('pageerror',err=>report.errors.push(err.message));
p.on('console',m=>{if(m.type()==='error' && !m.text().includes('[vite]'))report.errors.push(m.text());});
try{
  await p.goto(new URL('?prueba=panaderia',base).href);
  await p.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing',null,{timeout:90000});
  report.walk=await p.evaluate(()=>{
    const q=window.__IMPACT_DEMO__,shops=q.getInteriorsForQa().comercios,room=shops.find(s=>s.id==='local_ensanche_0_central_2_1');
    const houses=q.getSuburbsForQa().find(c=>c.regionId==='central').buildings;
    const {width:w,depth:d}=houses.find(h=>'local_'+h.id===room.id);
    const norm=a=>Math.hypot(...a),unit=a=>a.map(v=>v/norm(a)),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
    const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const out=room.normal,up=unit(room.entry),right=unit(cross(up,out));
    const P=(x,y,z)=>room.entry.map((v,i)=>v+right[i]*x+up[i]*y+out[i]*z);
    const view=(from,to)=>q.aimAtForQa(P(...to),P(...from));
    const local=()=>{const v=sub(q.getState().pos,room.entry);return [dot(v,right),dot(v,up),dot(v,out)];};
    const draw=()=>q.getDrawGroupsForQa().filter(g=>g.name.includes(room.id)||g.name.includes('Cristal '+room.id.slice(6)));
    const sweep=(x,z1,z2)=>q.sweepPassageForQa(P(x,.20,z1),P(x,.20,z2));
    const state=()=>q.getInteriorsForQa().comercios.find(s=>s.id===room.id);
    window.shopQA={q,P,view,local,draw,sweep,state,room,w,d};
    const start=local();q.pressActionForQa('moveForward',true);
    for(let i=0;i<120;i++)q.stepDeterministicForQa(1);
    q.pressActionForQa('moveForward',false);
    return {start,after:local(),grounded:q.getState().isGrounded,width:w,depth:d,accessible:state(),count:shops.length,types:[...new Set(shops.map(s=>s.nombre))]};
  });
  await p.screenshot({path:folder+'/recorrido.jpg',quality:92});
  // Editorial views use the game's actual WebGL scene, rigid camera poses and normal lighting.
  const shots=[['calle-izquierda',[-3.2,1.8,5.6],[0,1.30,-3.7]],['calle-derecha',[4.5,1.68,5.8],[0,.95,-3.9]],
    ['horno',[-.2,1.65,-1.1],[2.65,1.2,-7.1]],['mostrador',[.55,1.68,-.8],[-2.7,1.02,-3.8]]];
  for(const [name,from,to] of shots){
    const image=await p.evaluate(async({from,to})=>{
      const {q,P,view}=window.shopQA;view(from,to);q.stepDeterministicForQa(1);
      for(let i=0;i<3;i++)await new Promise(requestAnimationFrame);
      return q.captureShopViewForQa(P(...from),P(...to));
    },{from,to});
    await writeFile(folder+'/'+name+'.jpg',Buffer.from(image.split(',')[1],'base64'));
  }
  report.physics=await p.evaluate(async()=>{
    const {q,P,view,sweep,state,draw,w,d,room}=window.shopQA;
    const side=(w+2.05)/4,windowX=side+(w-2.05)/8;
    view([windowX,.30,2.6],[windowX,1.3,-3]);q.stepDeterministicForQa(4);
    const closed=sweep(windowX,1.4,-.9),door=sweep(0,2.8,-2);
    const counter=q.sweepPassageForQa(P(w*.255,.16,-d*.12),P(w*.255,.16,-d*.48));
    q.pressActionForQa('lightAttack',true);q.pressActionForQa('lightAttack',false);
    q.stepDeterministicForQa(23);
    const broken=sweep(windowX,1.4,-.9);q.restoreAllWorld();q.stepDeterministicForQa(2);
    view([0,.45,4.8],[0,1.2,-3]);q.stepDeterministicForQa(2);
    for(let i=0;i<3;i++)await new Promise(requestAnimationFrame);
    q.captureShopViewForQa(P(0,1.65,5.4),P(0,1,-3));
    const repaired=sweep(windowX,1.4,-.9);
    return {pane:closed,door,counter,broken,repaired,near:state(),groups:draw(),clerk:q.getNpcPhysics().some(n=>n.id==='dependiente_ensanche_0_central_2_1')};
  });
  report.middle=await p.evaluate(async()=>{
    const {q,state,view,draw,P}=window.shopQA;
    view([0,.45,48],[0,1.2,-3]);q.stepDeterministicForQa(4);
    for(let i=0;i<3;i++)await new Promise(requestAnimationFrame);
    q.captureShopViewForQa(P(0,1.65,48),P(0,1,-3));
    return {room:state(),groups:draw()};
  });
  report.far=await p.evaluate(async()=>{
    const {q,state,view,draw}=window.shopQA;
    view([0,125,0],[0,0,-3]);q.stepDeterministicForQa(4);
    for(let i=0;i<4;i++)await new Promise(requestAnimationFrame);
    return {room:state(),groups:draw(),all:q.getRenderInfo()};
  });
  report.variants=[];
  for(const [name,file] of [['LIBRERÍA TINTA','libreria'],['CASA NÍSPERO','ceramica'],['GALERÍA SUR','galeria']]){
    const {data,...other}=await p.evaluate(async name=>{
      const q=window.__IMPACT_DEMO__,rooms=()=>q.getInteriorsForQa().comercios;
      const r=rooms().find(r=>r.region==='central'&&r.nombre===name);
      const up=r.entry.map(v=>v/Math.hypot(...r.entry)),normal=r.normal;
      const point=(y,z)=>r.entry.map((v,i)=>v+up[i]*y+normal[i]*z);
      const pos=point(1.6,4.1),aim=point(1.08,-3.5);
      q.aimAtForQa(aim,pos);q.stepDeterministicForQa(4);
      for(let i=0;i<4;i++)await new Promise(requestAnimationFrame);
      const data=q.captureShopViewForQa(pos,aim);
      return {id:r.id,name,active:rooms().find(s=>s.id===r.id).visible,parts:q.getDrawGroupsForQa().filter(g=>g.name.includes(r.id)),data};
    },name);
    await writeFile(folder+'/'+file+'.jpg',Buffer.from(data.split(',')[1],'base64'));
    report.variants.push(other);
  }
  assert.equal(report.walk.types.length,4);assert(report.walk.start[2]>4 && report.walk.after[2]<-1,'caminar desde la calle al interior');
  assert(!report.physics.door.blocked && report.physics.pane.blocked && !report.physics.broken.blocked && report.physics.repaired.blocked,'entrada y vidrio rompible');
  assert(report.physics.counter.blocked && report.physics.counter.id==='local_ensanche_0_central_2_1_0','mostrador sólido');
  assert(report.physics.near.visible && report.physics.near.colliders>0 && report.physics.clerk,'muebles y comerciante al restaurar');
  assert(report.middle.groups.find(g=>g.name.startsWith('local_')).triangles<report.physics.groups.find(g=>g.name.startsWith('local_')).triangles*.60,'detalle de la mercancía a distancia');
  assert(report.far.groups.length===0 && !report.far.room.visible && report.far.room.colliders===0,'descarga a distancia');
  assert(report.variants.every(v=>v.active&&v.parts.length===1),'tres variantes físicas del ensanche');
  assert.deepEqual(report.errors,[]);
}finally{
  await writeFile(folder+'/prueba.json',JSON.stringify(report,null,2));await browser.close();
}
