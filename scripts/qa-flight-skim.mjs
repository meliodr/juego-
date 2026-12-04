import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const origin = args.find(arg => !arg.startsWith('--')) ?? 'http://127.0.0.1:4256/';
const dir = 'output/qa-vuelo-015';
mkdirSync(dir,{recursive:true});
const browser = await chromium.launch({channel:'chrome'});
const page = await browser.newPage({viewport:{width:1120,height:700}});
const report = {origin,rates:[],errors:[]};
page.on('pageerror',e=>report.errors.push(e.message));
page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text());});

// Compare pixels from the world framebuffer with the finished GPU draw. Reading is enabled for one frame only.
await page.addInitScript(()=>{
  const proto=WebGL2RenderingContext.prototype;
  const copy=proto.copyTexSubImage2D, draw=proto.drawArrays;
  let source;
  proto.copyTexSubImage2D=function(...args){
    if(window.sampleLensPixels && !source){
      source=new Uint8Array(this.drawingBufferWidth*this.drawingBufferHeight*4);
      this.readPixels(0,0,this.drawingBufferWidth,this.drawingBufferHeight,this.RGBA,this.UNSIGNED_BYTE,source);
    }
    return copy.apply(this,args);
  };
  proto.drawArrays=function(...args){
    const result=draw.apply(this,args);
    if(!source)return result;
    const w=this.drawingBufferWidth,h=this.drawingBufferHeight;
    const pixels=new Uint8Array(w*h*4);
    this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,pixels);
    const k=window.__IMPACT_DEMO__.getCameraState().lensStrength, aspect=w/h;
    let expected=0,unchanged=0,n=0;
    for(let y=15;y<h-15;y+=9)for(let x=15;x<w-15;x+=9){
      const u=(x+.5)/w*2-1,v=(y+.5)/h*2-1;
      const distortion=1-k*(1-(u*u*aspect*aspect+v*v)/(1+aspect*aspect));
      const sx=(u*distortion*.5+.5)*w-.5,sy=(v*distortion*.5+.5)*h-.5;
      const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy,offset=4*(y*w+x);
      for(let c=0;c<3;c++){
        const near=4*(iy*w+ix)+c, far=near+4*w;
        const sample=(source[near]*(1-fx)+source[near+4]*fx)*(1-fy)+(source[far]*(1-fx)+source[far+4]*fx)*fy;
        expected+=Math.abs(pixels[offset+c]-sample);
        unchanged+=Math.abs(pixels[offset+c]-source[offset+c]); n++;
      }
    }
    window.lensPixels={k,expectedError:expected/n,undistortedError:unchanged/n,samples:n};
    const compare=document.createElement('canvas'), frame=document.createElement('canvas');
    const pw=680,ph=Math.round(h*pw/w);
    compare.width=pw*2;compare.height=ph+35;frame.width=w;frame.height=h;
    const context=compare.getContext('2d'), ctx=frame.getContext('2d');
    context.fillStyle='#151a20';context.fillRect(0,0,compare.width,compare.height);
    context.font='18px sans-serif';context.fillStyle='white';
    for(const [i,buffer] of [source,pixels].entries()){
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer.buffer),w,h),0,0);
      context.save();context.translate(i*pw,ph);context.scale(1,-1);context.drawImage(frame,0,0,pw,ph);context.restore();
      context.fillText(i===0?'Cámara antes de la lente':'Vuelo supersónico · ojo de pez',i*pw+13,ph+23);
    }
    window.lensComparison=compare.toDataURL('image/jpeg',.92).split(',')[1];
    source=undefined;window.sampleLensPixels=false;
    return result;
  };
});
async function enter() {
  await page.goto(new URL('?vuelo=avenida',origin).href);
  await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getState().screen==='playing' &&
    window.__IMPACT_DEMO__.getHeroRigForQa().visible===expectRig,!publicBuild);
  await page.evaluate(()=>window.__IMPACT_DEMO__.toggleMap(true));
}
try {
  await enter();
  report.bars = await page.locator('#hud-speed-bars .speed-bar').count();
  assert.equal(report.bars,7);
  for(const hz of [30,60,120]){
    const result=await page.evaluate(hz=>{
      const q=window.__IMPACT_DEMO__,dt=1/hz;
      const press=(key,on)=>q.pressActionForQa(key,on), tap=key=>{press(key,true);press(key,false);};
      const step=sec=>{for(let i=0;i<Math.ceil(sec*hz);i++)q.stepDeterministicForQa(1,dt);};
      const levels=[];
      for(let level=5;level<=7;level++){
        q.teleportToRegion('central',0,235,85,true);q.setCameraPitchForQa(0);
        while(q.getState().speedLevel>level)tap('speedDown');
        while(q.getState().speedLevel<level)tap('speedUp');
        press('moveForward',true);step(2);press('moveForward',false);
        levels.push({level,speed:q.getState().speedActual,lens:q.getCameraState().lensStrength});
      }
      tap('speedUp');const max=q.getState().speedLevel;
      q.saveGame();tap('speedDown');q.loadSavedGame();const saved=q.getState().speedLevel;
      q.teleportToRegion('central',0,3,96,true);q.setCameraPitchForQa(0);
      press('descend',true);step(.9);press('descend',false);
      const atFloor=q.getState();
      const before=q.getFlightWakeForQa().impacts;
      press('moveForward',true);press('sprintBoost',true);step(.75);press('moveForward',false);press('sprintBoost',false);
      const skim=q.getState(),scars=q.getPavementScarsForQa().length;
      const impacts=q.getFlightWakeForQa().impacts-before;
      q.teleportToRegion('central',0,27,96,true);
      tap('impactSlam');const diving=q.getState().isFlying;step(1);
      const afterDive=q.getState();
      tap('toggleFlight');step(.8);const landed=q.getState();
      q.teleportToRegion('central',0,45,96,true);
      tap('impactSlam');tap('toggleFlight');step(.15);const cancelDive=q.getState().isFlying;
      return {hz,levels,max,saved,atFloor:{flying:atFloor.isFlying,grounded:atFloor.isGrounded,clearance:atFloor.altitudeM},
        skim:{flying:skim.isFlying,grounded:skim.isGrounded,speed:skim.speedActual,impacts,scars},
        diving,afterDive:{flying:afterDive.isFlying,grounded:afterDive.isGrounded,alt:afterDive.altitudeM},
        landed:{flying:landed.isFlying,grounded:landed.isGrounded},cancelDive};
    },hz);
    report.rates.push(result);
    assert.equal(result.max,7);assert.equal(result.saved,7);
    assert(result.levels[0].speed>205 && result.levels[1].speed>310 && result.levels[2].speed>445,JSON.stringify(result.levels));
    assert(result.levels[2].lens>.24 && result.levels[1].lens>result.levels[0].lens);
    assert(result.atFloor.flying && !result.atFloor.grounded && result.atFloor.clearance<1,JSON.stringify(result));
    assert(result.skim.flying && !result.skim.grounded && result.skim.impacts>0 && result.skim.scars>0,JSON.stringify(result));
    assert(result.diving && result.afterDive.flying && !result.afterDive.grounded && result.afterDive.alt<3);
    assert(!result.landed.flying && result.landed.grounded && !result.cancelDive);
  }
  async function accelerate() {
    await page.evaluate(()=>{
      const q=window.__IMPACT_DEMO__;
      q.teleportToRegion('central',0,43,-495,true);q.setCameraPitchForQa(-.06);
      while(q.getState().speedLevel<7){q.pressActionForQa('speedUp',true);q.pressActionForQa('speedUp',false);}
      q.pressActionForQa('moveForward',true);
      for(let i=0;i<58;i++)q.stepDeterministicForQa(1);
      q.pressActionForQa('moveForward',false);
    });
  }
  await accelerate();
  await page.evaluate(()=>{window.lensPixels=null;window.sampleLensPixels=true;});
  await page.waitForFunction(()=>window.lensPixels,null,{timeout:10000});
  report.pixels=await page.evaluate(()=>window.lensPixels);
  writeFileSync(dir+'/comparacion-lente.jpg',Buffer.from(await page.evaluate(()=>window.lensComparison),'base64'));
  assert(report.pixels.undistortedError>2 && report.pixels.expectedError<report.pixels.undistortedError*.18,JSON.stringify(report.pixels));
  await page.screenshot({path:dir+'/lente.png',style:'#ui-root,#fx-canvas{visibility:hidden!important}'});
  for (const setting of ['reduceCameraShake','speedEffects']){
    await page.evaluate(setting=>localStorage.setItem('impact_beyond_settings_v1',JSON.stringify({[setting]:setting==='reduceCameraShake'})),setting);
    await enter();await accelerate();
    const lens=await page.evaluate(()=>window.__IMPACT_DEMO__.getCameraState().lensStrength);
    assert.equal(lens,0,setting); report[setting]=lens;
  }
  assert.deepEqual(report.errors,[]);
  report.passed=true;
  console.log(JSON.stringify(report,null,2));
} finally {
  writeFileSync(dir+'/vuelo.json',JSON.stringify(report,null,2));
  await browser.close();
}
