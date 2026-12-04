import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright-core';

const out = process.env.IMPACT_BENCH_OUTPUT ?? 'output/v49/performance.json';
const results = [];
fs.mkdirSync(path.dirname(out),{recursive:true});
const phaseSeconds = Number(process.env.IMPACT_PHASE_SECONDS ?? 20);
const sequences = Number(process.env.IMPACT_BENCH_REPETITIONS ?? 3);
const versions = process.env.IMPACT_BENCH_VERSIONS?.split(',') ?? ['v48','v49'];
const previewPorts = {v48:4175, v49:4177, v50:4180, v52:4183, v53:4184};
if (versions.some(version => !Object.hasOwn(previewPorts,version))) throw new Error('Versión de prueba desconocida');
const routes = versions.includes('v53') ? ['central-combat','bruma-flight','puerto-flight']
  : ['central-combat','cumbre-canon-road','puerto-flight'];
const desktop = await chromium.launch({channel:'chrome',headless:true});
try {
  for (let rep = 0; rep < sequences; rep++) for (const version of (rep % 2 === 0 ? versions : versions.slice().reverse())) {
    const page = await desktop.newPage({viewport:{width:1920,height:1080}});
    await page.addInitScript(() => {
      let seed = 49;
      Math.random = () => {seed = (Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
    });
    const first = Date.now();
    await page.goto(`http://127.0.0.1:${previewPorts[version]}/`);
    await page.waitForFunction(() => window.__IMPACT_DEMO__?.getBahiaPilot().status==='ready');
    const coldReadyMs = Date.now() - first;
    await page.evaluate(() => window.__IMPACT_DEMO__.startSandbox());
    await page.waitForTimeout(3000);
    for (const route of routes) {
      const data = await page.evaluate(async ({route,phaseSeconds}) => {
        const q=window.__IMPACT_DEMO__;
        q.setWorldTimeForQa(10.2);
        if(route==='central-combat'){
          q.teleportToRegion('central',18,0.35,52);
          q.spawnCombatTargetForQa('robot_heavy',12);
        }else if(route==='cumbre-canon-road'){
          const [x,y,z]=[-1344.201859,401.835008,34.292092];
          q.teleportToLatLon(Math.asin(y/Math.hypot(x,y,z))*180/Math.PI,Math.atan2(x,z)*180/Math.PI,7,true);
          q.setCameraPitchForQa(-0.41);
        }else if(route==='bruma-flight'){
          q.teleportToLatLon(5.74,20.97,78,true);
          q.setCameraPitchForQa(-0.26);
        }else{
          q.teleportToRegion('puerto_delta',61,45,20,true);
          q.setCameraPitchForQa(-0.26);
        }
        const set=(action,down)=>q.pressActionForQa(action,down);
        const taps=(action)=>{set(action,true);set(action,false);};
        const start=performance.now(),samples=[],renderSamples=[];
        let last=0,second=-1;
        await new Promise(resolve=>{
          function frame(now){
            if(last)samples.push(now-last);last=now;
            const s=Math.floor((performance.now()-start)/1000);
            if(s!==second){
              second=s;
              renderSamples.push(q.getRenderInfo());
              set('moveForward',s%5<2);
              set('moveRight',s%5===2);
              set('moveBack',s%5===3);
              set('sprintBoost',route!=='central-combat'&&s%5===1);
              if(route==='central-combat'){
                if(s%5===0)taps('lockTarget');
                if(s%5===3)taps('chargedAttack');
                set('laser',s%5===1);
              }
              if(route==='puerto-flight'&&s===Math.floor(phaseSeconds/2))taps('toggleFlight');
            }
            if(performance.now()-start>=phaseSeconds*1000)resolve();else requestAnimationFrame(frame);
          }
          requestAnimationFrame(frame);
        });
        for(const action of ['moveForward','moveRight','moveBack','sprintBoost','laser'])set(action,false);
        const sorted=samples.sort((a,b)=>a-b),p=(n)=>sorted[Math.min(sorted.length-1,Math.floor(sorted.length*n))];
        const gl=document.querySelector('#game-canvas').getContext('webgl2'),ext=gl?.getExtension('WEBGL_debug_renderer_info');
        return {samples:sorted.length,p50:p(.50),p95:p(.95),p99:p(.99),max:sorted.at(-1),
          over50ms:sorted.filter(ms=>ms>50).length,renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown',render:q.getRenderInfo(), peakCalls:Math.max(...renderSamples.map(v=>v.calls)),
          peakTriangles:Math.max(...renderSamples.map(v=>v.triangles))};
      },{route,phaseSeconds});
      const entry={version,rep:rep+1,route,phaseSeconds,coldReadyMs,...data};
      results.push(entry);
      fs.writeFileSync(out,JSON.stringify({viewport:'1920x1080',rendererMode:'Chrome headless',results},null,2));
      console.log(JSON.stringify(entry));
    }
    const afterReset=await page.evaluate(async () => {
      const q=window.__IMPACT_DEMO__, before=q.getRenderInfo();
      for(let i=0;i<3;i++){
        q.restoreAllWorld();
        await new Promise(resolve=>requestAnimationFrame(resolve));
        await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      return {before,after:q.getRenderInfo()};
    });
    results.at(-1).afterReset=afterReset;
    fs.writeFileSync(out,JSON.stringify({viewport:'1920x1080',rendererMode:'Chrome headless',results},null,2));
    await page.close();
  }
}finally{await desktop.close();}
