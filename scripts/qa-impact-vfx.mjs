import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

// Render the same seeded dust and shockwaves at the same camera pose in both worktrees.
const candidate = process.cwd();
const baseline = process.argv[2] ? path.resolve(process.argv[2]) : null;
const captures = {};
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [label, root] of Object.entries({ baseline, candidate })) {
    if (!root) continue;
    const source = `
      import * as THREE from 'three';
      import { VfxManager } from './src/character/vfx';
      ${label === 'candidate' ? "import { applyFrictionLighting } from './src/graphics/frictionSheath';" : ''}
      window.run = () => {
        let seed = 127;
        Math.random = () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296);
        const renderer = new THREE.WebGLRenderer({antialias:false, preserveDrawingBuffer:true});
        renderer.setSize(640, 360);
        document.body.appendChild(renderer.domElement);
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(54, 16/9, .1, 120);
        scene.background = new THREE.Color(0x101820);
        scene.fog = new THREE.FogExp2(0x9daabb,.001);
        camera.position.set(9, 1405, -15);
        camera.lookAt(0, 1401.5, 0);
        const origin = new THREE.Vector3(0,1400,0), vel = new THREE.Vector3(0,0,176);
        const vfx = new VfxManager(scene);
        vfx.emitImpactLanding(origin, 'concrete', 'H01');
        vfx.emitDustBurst(origin, 58);
        for (let i=0;i<7;i++) vfx.update(1/60);
        renderer.render(scene,camera);
        const draws = renderer.info.render.calls, triangles = renderer.info.render.triangles;
        const result = { draws, triangles };
        if (vfx.frictionSnapshot) {
          result.burst = vfx.frictionSnapshot();
          for(let i=0; i<140; i++) vfx.update(1/60);
          function tick(speed,seconds) {
            vel.set(0,0,speed);
            for (let i=0;i<seconds*60;i++) { vfx.updateFriction(1/60,origin,vel,true); vfx.update(1/60); }
            return vfx.frictionSnapshot();
          }
          result.cruise = tick(33,2);
          result.hot = tick(175,3);
          const pixels = (targetScene = scene) => {
            renderer.render(targetScene,camera);
            const gl = renderer.getContext(), data = new Uint8Array(640*360*4);
            gl.readPixels(0,0,640,360,gl.RGBA,gl.UNSIGNED_BYTE,data);
            return data;
          };
          const hot = pixels();
          const sheath = scene.getObjectByName('Calor por fricción');
          sheath.visible = false;
          const cold = pixels();
          let visiblePixels = 0;
          for (let i=0; i<hot.length;i+=4) if (hot[i] > cold[i] + 10) visiblePixels++;
          result.hotPixels = visiblePixels;
          const rock = new THREE.MeshStandardMaterial({color:0x706251});
          applyFrictionLighting(rock);
          const patch = new THREE.Mesh(new THREE.PlaneGeometry(19,19),rock);
          patch.rotation.x = -Math.PI/2;
          patch.position.copy(origin);
          const quarry = new THREE.Scene();
          quarry.add(patch, new THREE.AmbientLight(0xffffff,.1));
          const rockHot = pixels(quarry);
          result.cooled = tick(0,4);
          const rockCold = pixels(quarry);
          let litPixels = 0;
          for (let i=0; i<rockHot.length;i+=4) if (rockHot[i] > rockCold[i] + 16) litPixels++;
          result.litRockPixels = litPixels;
          vfx.recordFrictionContact(92);
          result.contact = tick(45,.1);
          vfx.applySettings({ particles:'baja' });
          vfx.emitDustBurst(origin,260);
          vfx.update(1/60);
          result.lowBudget = vfx.frictionSnapshot();
        }
        renderer.dispose();
        return result;
      };
    `;
    const { outputFiles } = await build({ stdin:{contents:source,resolveDir:root}, bundle:true, write:false,
      format:'iife', target:'chrome110', logLevel:'silent' });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', err => errors.push(err.message));
    await page.addScriptTag({content:outputFiles[0].text});
    captures[label] = await page.evaluate(() => window.run());
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }

const sample = captures.candidate;
assert.equal(sample.burst.particles, 86);
assert.equal(sample.burst.particleDraws, 1);
if (baseline) {
  assert.equal(captures.baseline.triangles, sample.triangles);
  assert(captures.baseline.draws > sample.draws);
}
assert.equal(sample.cruise.visible, false);
assert(sample.hot.heat > .9 && sample.hot.visible && sample.hotPixels > 32);
assert(sample.litRockPixels > 32);
assert(sample.cooled.heat < .02 && !sample.cooled.visible);
assert(sample.contact.heat > .4 && sample.contact.visible);
assert.equal(sample.lowBudget.particles, 70);
assert(sample.lowBudget.particleDraws <= 2);
await fs.mkdir('output/destruccion-qa', {recursive:true});
await fs.writeFile('output/destruccion-qa/efectos.json', JSON.stringify(captures,null,2));
console.log(JSON.stringify(captures,null,2));
