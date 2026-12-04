import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {chromium} from 'playwright-core';

const args = process.argv.slice(2);
const publicBuild = args.includes('--public');
const url=args.find(arg => !arg.startsWith('--'))??'http://127.0.0.1:4256/';
const out='output/qa-015';mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1360,height:800}});
const report={url,errors:[]};
page.on('pageerror',e=>report.errors.push(e.message));
page.on('console',e=>{if(e.type()==='error')report.errors.push(e.text());});
try {
  await page.goto(new URL('?vuelo=nubes',url).href);
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().screen==='playing');
  await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getHeroRigForQa().visible===expectRig,!publicBuild);
  await page.waitForFunction(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('cumulus.webp')&&r.responseEnd));
  const shot=async name=>{await page.waitForTimeout(300);await page.screenshot({path:out+'/'+name+'.jpg',quality:88});};
  report.street=await page.evaluate(()=>{const g=window.__IMPACT_DEMO__;return {lighting:g.getLightingForQa(),render:g.getRenderInfo()};});
  assert(report.street.lighting.cloudBanks>60&&report.street.lighting.visibleClouds>0);
  await shot('cumulus-central');
  await page.evaluate(()=>window.__IMPACT_DEMO__.setCameraPitchForQa(0));
  await page.keyboard.down('w');await page.keyboard.down('Shift');
  report.passage=await page.evaluate(()=>new Promise(resolve=>{
    const game=window.__IMPACT_DEMO__,start=performance.now();let peak=0,high=0,low=100;
    function frame(){
      const r=game.getLightingForQa();peak=Math.max(peak,r.cloudDensity); high=Math.max(high,r.fog);low=Math.min(low,r.fog);
      if(performance.now()-start<8500 && !(peak>.85 && r.cloudDensity<.05))requestAnimationFrame(frame);
      else resolve({peak,high,low,flying:game.getState().isFlying});
    }frame();
  }));
  await page.keyboard.up('Shift');await page.keyboard.up('w');
  assert(report.passage.flying&&report.passage.peak>.75&&report.passage.high>report.passage.low+.004,JSON.stringify(report.passage));
  await page.goto(new URL('?vuelo=orbita',url).href);
  await page.waitForFunction(expectRig=>window.__IMPACT_DEMO__?.getState().screen==='playing' &&
    window.__IMPACT_DEMO__.getState().altitudeM>480 && window.__IMPACT_DEMO__.getHeroRigForQa().visible===expectRig,!publicBuild);
  await page.waitForTimeout(500);
  await shot('orbita-central');
  assert.deepEqual(report.errors,[]);
} finally {writeFileSync(out+'/atmosfera.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report));
