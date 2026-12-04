import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const base=process.argv[2] ?? 'http://127.0.0.1:4266/';
const folder=process.argv[3] ?? 'output/qa-asistencia-entorno/escaparates';
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1360,height:810}});
const report={angles:[],errors:[]};
await page.routeWebSocket(/.*/,()=>{});
page.on('pageerror',error=>report.errors.push(error.message));
page.on('console',m=>{if((m.type()==='error'||/WebGLProgram: Shader Error/.test(m.text()))&&!m.text().includes('[vite]')) report.errors.push(m.text());});
try {
  await page.goto(new URL('?vuelo=avenida',base).href);
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing',null,{timeout:90000});
  for(const along of [-4,6]){
    const placement=await page.evaluate(along=>{
      const game=window.__IMPACT_DEMO__;
      const houses=game.getSuburbsForQa().find(c=>c.regionId==='central').buildings;
      const p=houses.find(p=>p.id==='ensanche_0_central_2_1');
      const outer=p.depth/2+6;
      game.teleportToRegion('central',p.x,2.7,p.z,true);
      const target=game.getState().pos;
      game.teleportToRegion('central',p.x+Math.cos(p.yaw)*along+Math.sin(p.yaw)*outer,3.2,
        p.z-Math.sin(p.yaw)*along+Math.cos(p.yaw)*outer,true);
      game.setWorldTimeForQa(14.5);
      return {target,id:p.id,along};
    },along);
    await page.waitForTimeout(300);
    await page.evaluate(target=>window.__IMPACT_DEMO__.aimAtForQa(target),placement.target);
    await page.waitForTimeout(720);
    await page.screenshot({path:folder+'/'+(along<0?'izquierda':'derecha')+'.jpg',quality:91});
    report.angles.push(placement);
  }
  // Compare the same points of the real material in facade coordinates, independent of camera foreshortening.
  report.material=await page.evaluate(async()=>{
    const threeUrl=performance.getEntriesByType('resource').map(r=>r.name).find(n=>/\/deps\/three\.js/.test(n));
    const T=await import(threeUrl);
    const {makeFrontage}=await import('/src/graphics/frontage.ts');
    const material=makeFrontage('terracotta',4,0).door;
    const another=makeFrontage('terracotta',5,0).display;
    function atlas(m){
      const shader={uniforms:{},fragmentShader:'#include <map_fragment>'};
      m.onBeforeCompile(shader);
      return shader.uniforms.uStoreDisplay.value;
    }
    const renderer=new T.WebGLRenderer({antialias:false});
    const width=820,height=600;
    const rt=new T.WebGLRenderTarget(width,height);
    renderer.setRenderTarget(rt);
    const mesh=new T.Mesh(new T.PlaneGeometry(6,4.5),material);
    const scene=new T.Scene();
    scene.add(mesh,new T.AmbientLight(0xffffff,2.2));
    const plain=material.clone();
    const camera=new T.OrthographicCamera(-4.1,4.1,3,-3,.1,100);
    const areas={glass:[],sign:[],door:[]};
    for(let row=0;row<22;row++) for(let col=0;col<62;col++){
      const px=26+col*7.2,py=151+row*8;
      if((px<250||px>371)&&(px-17)%118>10&&(px-17)%118<113) areas.glass.push([px,py]);
      areas.sign.push([24+col*7.4,32+row]);
      areas.door.push([269+col*1.35,157+row*7.2]);
    }
    function sample(eyeX,mat){
      camera.position.set(eyeX,0,8);camera.lookAt(0,0,0);camera.updateMatrixWorld();
      mesh.material=mat;renderer.render(scene,camera);
      const pixels=new Uint8Array(width*height*4);
      renderer.readRenderTargetPixels(rt,0,0,width,height,pixels);
      const point=new T.Vector3();
      return Object.fromEntries(Object.entries(areas).map(([name,points])=>[name,points.flatMap(([px,py])=>{
        point.set((px/512-.5)*6,(.5-py/384)*4.5,0).project(camera);
        const offset=4*(Math.floor((1+point.y)*height*.5)*width+Math.floor((1+point.x)*width*.5));
        return Array.from(pixels.slice(offset,offset+3));
      })]));
    }
    const frontal=sample(0,material),oblique=sample(4.5,material),control=sample(0,plain),controlOblique=sample(4.5,plain);
    function difference(a,b){return a.reduce((total,n,i)=>total+Math.abs(n-b[i]),0)/a.length;}
    const results={atlasShared:atlas(material)===atlas(another),anglesDeg:[0,Math.atan2(4.5,8)*180/Math.PI]};
    for(const area of Object.keys(areas)){
      results[area]={samples:areas[area].length,changeWithShader:difference(frontal[area],oblique[area]),
        changeWithoutShader:difference(control[area],controlOblique[area]),differenceToOriginalAtFront:difference(frontal[area],control[area]),
        differenceToOriginalAtAngle:difference(oblique[area],controlOblique[area])};
    }
    rt.dispose();renderer.dispose();renderer.forceContextLoss();
    return results;
  });
  assert.equal(report.material.atlasShared,true);
  assert(report.material.glass.changeWithShader>report.material.glass.changeWithoutShader+1);
  for(const name of ['sign','door']){
    assert.equal(report.material[name].differenceToOriginalAtFront,0);
    assert.equal(report.material[name].differenceToOriginalAtAngle,0);
  }
  assert.deepEqual(report.errors,[]);
} finally {
  await writeFile(folder+'/resultado.json',JSON.stringify(report,null,2));
  await browser.close();
}
