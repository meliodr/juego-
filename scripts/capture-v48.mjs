import fs from 'node:fs';
import {chromium} from 'playwright-core';
const out='output/v48/captures';fs.mkdirSync(out,{recursive:true});
const green=fs.existsSync('output/v48/green-tree.json')?JSON.parse(fs.readFileSync('output/v48/green-tree.json','utf8')):{lat:26.64937161627364,lon:-8.890102527402904};
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
for(const version of ['v47','v48']){
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(`http://127.0.0.1:${version==='v47'?4176:4175}/`);await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getBahiaPilot().status==='ready');
 await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.startSandbox();q.setWorldTimeForQa(18);q.teleportToLatLon(30,-100,35,true);q.setCameraPitchForQa(-.55);});await page.waitForTimeout(900);await page.screenshot({path:`${out}/${version}-landscape.png`});await page.close();
}
const page=await browser.newPage({viewport:{width:1440,height:900}});
await page.goto('http://127.0.0.1:4175/?v48=1');await page.waitForFunction(()=>window.__IMPACT_DEMO__?.getBahiaPilot().status==='ready');await page.waitForTimeout(700);
await page.screenshot({path:`${out}/v48-site.png`});
await page.keyboard.press('Enter');await page.waitForTimeout(180);await page.keyboard.press('KeyL');await page.keyboard.down('KeyY');await page.waitForTimeout(250);await page.screenshot({path:`${out}/v48-combat.png`});await page.keyboard.up('KeyY');
await page.evaluate(green=>{const q=window.__IMPACT_DEMO__;q.restoreAllWorld();q.startSandbox();q.teleportToLatLon(green.lat,green.lon,55,true);const theta=Math.atan2(Math.cos(green.lat*Math.PI/180)*Math.cos(green.lon*Math.PI/180),Math.cos(green.lat*Math.PI/180)*Math.sin(green.lon*Math.PI/180));q.setWorldTimeForQa(6+theta*12/Math.PI);q.setCameraPitchForQa(-.65);},green);await page.waitForTimeout(600);await page.screenshot({path:`${out}/v48-forest.png`});
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.restoreAllWorld();q.startSandbox();q.teleportToLatLon(15,-75,650,true);q.setWorldTimeForQa(18);q.setCameraPitchForQa(-1.12);});await page.waitForTimeout(600);await page.screenshot({path:`${out}/v48-planet.png`});
await page.evaluate(()=>{const q=window.__IMPACT_DEMO__;q.visitWorldSiteForQa('world_site_2');q.setWorldTimeForQa(9);});await page.waitForTimeout(450);await page.screenshot({path:`${out}/v48-polar.png`});
await page.evaluate(()=>window.__IMPACT_DEMO__.toggleMap(true));await page.screenshot({path:`${out}/v48-map.png`});
}finally{await browser.close();}
