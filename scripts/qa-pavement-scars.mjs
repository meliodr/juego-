import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const source = `
  import * as T from 'three';
  import { CollisionWorld } from './src/world/collision';
  import { PLANET_RADIUS } from './src/world/planet';
  import { PavementScars } from './src/world/pavementScars';
  window.check = () => {
    const scene = new T.Scene(), collision = new CollisionWorld(), scars = new PavementScars(scene,collision);
    const v=(x,y,z)=>new T.Vector3(x,y,z);
    const ground = PLANET_RADIUS + 300;
    const box = CollisionWorld.makeOrientedBox({id:'pavimento', center:v(0,ground,0), quat:new T.Quaternion(),
      hx:5,hy:.5,hz:3, surface:'asphalt',isSolid:true,tag:'road'});
    collision.addOBB(box);
    const point=v(4.96,ground+.5,2.96);
    const original = collision.getSupportBelow(point);
    const soft=scars.land(point,21), airborne=scars.land(point.clone().add(v(0,3,0)),95);
    const strong=scars.land(point,87);
    const item=scene.getObjectByName('Pavimento fracturado');
    const bounds = new T.Box3().setFromObject(item);
    const supportUnchanged=original.radius===collision.getSupportBelow(point).radius;
    const saved=JSON.stringify(scars.capture());
    scars.land(point,60);
    const duplicateCount=scars.capture().length;
    collision.removeBoxById(box.id);scars.sync();
    const hiddenOnRemoval=!item.visible;
    scars.clear();scars.restore(JSON.parse(saved));
    const deferred=scene.children.length === 0;
    collision.addOBB(box);scars.sync();
    const restored=JSON.stringify(scars.capture())===saved && scene.children.some(m=>m.visible);
    scars.clear(v(1500,0,0));const retained=scars.capture().length;
    scars.clear(point);const cleared=scars.capture().length;
    for(const b of [ {...box, id:'vehicle',tag:'vehicle'}, {...box, id:'wood',surface:'wood'} ]) {
      collision.removeBoxById(box.id);collision.addOBB(b);
      if(scars.land(point,94)) throw Error('Unsupported material or vehicle accepted');
      collision.removeBoxById(b.id);
    }
    const ribbon=[v(-4,ground,-4),v(4,ground+1,-4),v(-2,ground+1,4),v(3,ground+2.1,4)];
    const bank={...box,id:'curva',roadTop:ribbon};
    collision.addOBB(bank);
    const bankPoint=collision.getSupportBelow(v(0,ground+2.2,0),undefined,0,.1).point;
    const bankStamped=scars.land(bankPoint,80);
    const ramp=scene.getObjectByName('Pavimento fracturado');
    ramp.updateWorldMatrix(true,false);
    const vertex=v(0,0,0), maxError=[];
    const verts=ramp.geometry.attributes.position;
    for(let i=0;i<verts.count;i++){
      vertex.fromBufferAttribute(verts,i).applyMatrix4(ramp.matrixWorld);
      vertex.y -= .006;
      const nearest=Math.min(...[[0,1,2],[1,3,2]].map(ix=>{
        const tri=new T.Triangle(...ix.map(n=>ribbon[n]));
        return tri.closestPointToPoint(vertex,v(0,0,0)).distanceTo(vertex);
      }));
      maxError.push(nearest);
    }
    scars.clear(); collision.clear();
    const wide={...box,id:'wide',minX:-45,maxX:45,boundRadius:46};
    collision.addOBB(wide);
    for(let i=0;i<28;i++)scars.land(v(-38+i*2.7,ground+.5,0),73);
    const capped=scars.capture().length;
    scars.restore([null,{colliderId:'bad'}, {colliderId:'wide',point:[0,ground+.5,0],radius:Infinity}]);
    return {soft,airborne,strong,ground,bounds:{min:bounds.min.toArray(),max:bounds.max.toArray()},supportUnchanged,
      duplicateCount,hiddenOnRemoval,deferred,restored,retained,cleared,bankStamped,bankError:Math.max(...maxError),
      capped,malformed:scars.capture().length};
  }`;
const {outputFiles}=await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,write:false,format:'iife',logLevel:'silent'});
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  const page=await browser.newPage();
  await page.addScriptTag({content:outputFiles[0].text});
  const r=await page.evaluate(()=>window.check());
  assert(!r.soft && !r.airborne && r.strong && r.supportUnchanged && r.hiddenOnRemoval && r.deferred && r.restored);
  assert(r.bounds.max[0] <= 5.0001 && r.bounds.max[2] <= 3.0001 && r.bounds.min[1] >= r.ground+.5);
  assert.equal(r.duplicateCount,1);assert.equal(r.cleared,0);assert.equal(r.retained,1);
  assert(r.bankStamped && r.bankError < .0001);
  assert.equal(r.capped,20);assert.equal(r.malformed,0);
  await fs.mkdir('output/destruccion-qa',{recursive:true});
  if (process.argv[2]) {
    await page.setViewportSize({width:1160,height:700});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',msg=>{if(msg.type()==='error') errors.push(msg.text());});
    await page.goto(process.argv[2],{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!!window.__IMPACT_DEMO__?.getPavementScarsForQa);
    r.avenue=await page.evaluate(()=>{
      const game=window.__IMPACT_DEMO__;
      game.startSandbox();game.setWorldTimeForQa(13);game.teleportToRegion('central',0,52,-81,true);
      game.stepDeterministicForQa(2);
      game.pressActionForQa('impactSlam',true);game.pressActionForQa('impactSlam',false);
      game.stepDeterministicForQa(130);
      game.setCameraPitchForQa(-.62);game.stepDeterministicForQa(4);
      return game.getPavementScarsForQa();
    });
    assert.equal(r.avenue.length,1);
    await page.addStyleTag({content:'#ui-root,#hud-root,#ui,#fx-canvas{visibility:hidden!important}'});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.screenshot({path:'output/destruccion-qa/avenida-impacto.png'});
    assert.deepEqual(errors,[]);
  }
  await fs.writeFile('output/destruccion-qa/pavimento.json',JSON.stringify(r,null,2));
  console.log(r);
} finally {await browser.close();}
