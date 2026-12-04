import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const base = process.argv[2] || 'http://127.0.0.1:4266/';
const out = process.argv[3] || 'output/qa-mundo-vivo/interfaz';
await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1360,height:810}});
await page.routeWebSocket(/.*/,()=>{});
const result={base,errors:[],http:[],audio:{}};
page.on('pageerror', e=>result.errors.push(e.message));
page.on('response', r=>{if(r.status()>=400)result.http.push(r.url());});
page.setDefaultTimeout(90000);

async function waitScore(scene){
  await page.waitForFunction(s=>{const q=window.__IMPACT_DEMO__?.getScoreState();
    return q?.scene===s && q.context==='running' && !q.paused && q.time>.15;},scene,{timeout:75000});
  const state=await page.evaluate(()=>window.__IMPACT_DEMO__.getScoreState());
  assert(state.ready>0 && state.streams<=2);assert.deepEqual(state.failures,[]);return state;
}
async function showMenu(){
  await page.goto(base);
  await page.locator('#btn-play').waitFor();
}
try {
  await showMenu();
  result.menu=await page.evaluate(async()=>{
    const images=[...document.querySelectorAll('.scenario-card img')];
    await Promise.all(images.map(i=>i.decode().catch(()=>{})));
    const art=new Image();art.src='./assets/mundo-vivo/portada.webp';await art.decode();
    return {bundle:document.querySelector('script[type="module"][src]')?.getAttribute('src'),
      background:getComputedStyle(document.querySelector('.opening-screen')).backgroundImage,
      width:art.naturalWidth,cards:images.map(i=>({name:i.parentElement.getAttribute('aria-label'),width:i.naturalWidth}))};
  });
  assert(result.menu.background.includes('mundo-vivo'));assert(result.menu.width>=1200);
  await page.screenshot({path:out+'/portada.jpg',quality:89});
  await page.locator('#btn-open-map').click();
  await page.locator('#btn-map-landmarks').click();
  await page.locator('[data-city=volcano]').click();
  await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getState().customMarker?.label==='Caldera de Lumbre');
  await page.waitForFunction(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/atlas.webp')));
  await page.waitForTimeout(500);
  result.marker=await page.evaluate(()=>window.__IMPACT_DEMO__.getState().customMarker);
  assert(Math.abs(result.marker.latDeg-30)<.001 && Math.abs(result.marker.lonDeg+39.375)<.001);
  await page.screenshot({path:out+'/atlas.jpg',quality:89});
  await page.locator('[data-travel=volcano]').click();
  result.audio.volcano=await waitScore('volcano');
  await page.waitForFunction(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/bisel.webp')));
  await page.locator('#minimap-canvas').screenshot({path:out+'/minimapa.png'});
  await page.keyboard.press('m');
  await page.waitForFunction(()=>window.__IMPACT_DEMO__.getScoreState()?.paused);
  result.audio.onMap=await page.evaluate(()=>window.__IMPACT_DEMO__.getScoreState());
  await page.locator('#btn-close-map').click();
  await page.waitForFunction(()=>!window.__IMPACT_DEMO__.getScoreState()?.paused);
  await showMenu();
  await page.locator('#btn-meteorito').click();
  result.audio.meteor=await waitScore('meteor');
  await showMenu();
  await page.locator('#btn-panaderia').click();
  await page.evaluate(()=>{
    const g=window.__IMPACT_DEMO__;g.pressActionForQa('moveForward',true);
    for(let i=0;i<120;i++)g.stepDeterministicForQa(1);
    g.pressActionForQa('moveForward',false);
  });
  await page.waitForFunction(()=>{const s=window.__IMPACT_DEMO__.getScoreState();
    return s && s.radioMix>.5 && !s.paused && s.time>.2 && s.ready>0 && Math.max(...s.levels)>.01;});
  result.audio.shop=await page.evaluate(()=>window.__IMPACT_DEMO__.getScoreState());
  await page.evaluate(()=>{const g=window.__IMPACT_DEMO__;g.teleportToRegion('central',12,.4,17,false);g.setWorldTimeForQa(11);});
  result.audio.streets=await waitScore('streets');
  await page.evaluate(()=>window.__IMPACT_DEMO__.teleportToRegion('central',0,240,0,true));
  result.audio.cruise=await waitScore('cruise');
  assert.equal(result.audio.cruise.radioMix,0);
  await page.keyboard.press('Escape');
  await page.locator('#btn-options').click();
  await page.locator('#opt-music').fill('0');
  await page.locator('#btn-back').click();
  await page.locator('#btn-play').click();
  await page.waitForFunction(()=>{const q=window.__IMPACT_DEMO__.getScoreState();return q && q.playing && !q.paused && Math.max(...q.levels)<.00001;});
  result.audio.muted=await page.evaluate(()=>window.__IMPACT_DEMO__.getScoreState());
  await page.setViewportSize({width:740,height:430});
  await showMenu();
  await page.locator('#btn-meteorito img').evaluate(i=>i.decode());
  result.compact=await page.locator('#btn-play').boundingBox();
  assert(result.compact && result.compact.x>=0 && result.compact.y+result.compact.height<430);
  await page.screenshot({path:out+'/menu-compacto.jpg',quality:86});
  assert.deepEqual(result.errors,[]);
  assert.deepEqual(result.http,[]);
  assert(result.menu.cards.every(c=>c.width>0));
  console.log('Portada, atlas, marcador geográfico, minimapa, cuatro situaciones musicales, pausa y volumen aprobados');
}finally{await writeFile(out+'/interfaz-musica.json',JSON.stringify(result,null,2));await browser.close();}
