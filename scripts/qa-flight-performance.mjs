import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { PerspectiveCamera, Vector3 } from 'three';

// The map pauses the real-time clock. Each rendered pose below comes from normal
// action inputs to the controller, advanced one physics and animation frame at a time.
const [url = 'http://127.0.0.1:4256/', tag = 'actual'] = process.argv.slice(2);
const directory = path.join('output', 'vuelo-h01', tag);
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [], samples = [];
let walk = null;
let build = null;
page.on('pageerror', error => errors.push(error.stack ?? error.message));

try {
  await page.goto(url);
  await page.locator('#btn-play').click();
  await page.waitForFunction(() => window.__IMPACT_DEMO__.getHeroRigForQa().visible);
  build = await page.evaluate(() => ({ title:document.title, planetRadiusM:window.__IMPACT_DEMO__.getState().planetRadiusM }));
  await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.toggleMap(true);
    q.setWorldTimeForQa(11);
    q.teleportToRegion('central', 1.5, .38, -76);
    q.setCameraPitchForQa(.02);
  });
  const frame = async (name, steps, down = [], up = []) => {
    const data = await page.evaluate(({ steps, down, up }) => {
      const q = window.__IMPACT_DEMO__;
      for (const key of up) q.pressActionForQa(key, false);
      for (const key of down) q.pressActionForQa(key, true);
      for (let i = 0; i < steps; i++) q.stepDeterministicForQa(1);
      const state = q.getState(), rig = q.getHeroRigForQa();
      const mean = pair => pair[0].map((v,i) => (v + pair[1][i]) / 2);
      const eyes = mean(rig.rig.eyes), soles = mean(rig.rig.soles);
      const height = eyes[1] - soles[1];
      const pitch = Math.atan2(eyes[2] - soles[2], height) * 180 / Math.PI;
      return { state:state.motionState, speed:state.speedActual, grounded:state.isGrounded,
        position:state.pos, up:state.up, forward:state.fwd, velocity:state.velocity,
        camera:q.getCameraState(), pitch, height, rig:rig.rig };
    }, { steps, down, up });
    await page.screenshot({ path:path.join(directory, name + '.jpg'), quality:91,
      style:'#ui-root,#fx-canvas{visibility:hidden!important}' });
    samples.push({ name, ...data });
    return data;
  };
  await frame('01-andar', 30, ['walkSlow', 'moveForward']);
  await frame('02-despegue', 9, ['toggleFlight','jumpAscend'], ['walkSlow','moveForward']);
  await frame('03-ascenso', 145, [], ['toggleFlight']);
  const hover = await frame('04-suspension', 49, [], ['jumpAscend']);
  await frame('05-aceleracion', 23, ['moveForward']);
  const cruise = await frame('06-crucero', 34);
  const fast = await frame('07-impulso', 84, ['sprintBoost']);
  const turn = await frame('08-viraje', 16, ['moveRight'], ['moveForward']);
  const coast = await frame('09-inercia', 12, [], ['sprintBoost','moveRight']);
  const braked = await frame('10-freno', 12, ['airBrake']);
  await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.teleportToRegion('central', 2, 4.4, -70, true);
    q.pressActionForQa('toggleFlight', true);
    q.pressActionForQa('toggleFlight', false);
    for (let i = 0; i < 100 && !q.getState().isGrounded; i++) q.stepDeterministicForQa(1);
  });
  const land = await frame('11-apoyo', 3);
  assert.ok(hover.speed < 1);
  assert.ok(fast.speed > 50, 'La secuencia debe alcanzar vuelo rápido');
  if (turn.rig.shoulders) {
    assert.ok(cruise.pitch - hover.pitch > 48, 'El vuelo urbano debe inclinar el cuerpo');
    assert.ok(coast.speed > .6 * turn.speed, 'Al soltar la dirección debe conservar inercia');
    const [left, right] = turn.rig.shoulders;
    assert.ok(Math.abs(left[1] - right[1]) > .075, 'El giro debe inclinar los hombros de la malla visible');
  }
  assert.ok(braked.speed < coast.speed * .3, 'El freno debe disipar el impulso pendiente');
  assert.ok(land.grounded, 'El aterrizaje necesita un soporte físico');
  walk = await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.teleportToRegion('central', 2, .38, -76);
    q.pressActionForQa('walkSlow', true);
    q.pressActionForQa('moveForward', true);
    const slip = [];
    let last = null;
    for (let step = 0; step < 200; step++) {
      q.stepDeterministicForQa(1);
      const state = q.getState(), soles = q.getHeroRigForQa().rig.soles;
      const side = soles[0][1] < soles[1][1] ? 0 : 1;
      const foot = soles[side], previous = last?.soles[side];
      if (step > 45 && previous && foot[1] < .055 && previous[1] < .055 && Math.abs(foot[1] - previous[1]) < .018) {
        const travel = state.pos.reduce((sum,value,i) => sum + (value - last.pos[i]) * state.fwd[i], 0);
        slip.push(Math.abs((foot[2] - previous[2] + travel) * 60));
      }
      last = { pos:state.pos, soles };
    }
    slip.sort((a,b) => a-b);
    return { samples:slip.length, medianSlipMps:slip[Math.floor(slip.length*.5)] };
  });
  assert.ok(walk.samples > 90);
  if (turn.rig.shoulders) assert.ok(walk.medianSlipMps < .45, 'El pie en apoyo se desliza');
  for (const sample of samples) {
    assert.ok(sample.rig.suitFit.seamErrorM < .005, 'Los dos esqueletos de H01 deben coincidir');
    assert.ok(sample.rig.hands.flat().every(Number.isFinite));
  }
  assert.deepEqual(errors, []);

  const captions = { '04-suspension':'Suspensión', '05-aceleracion':'Aceleración', '07-impulso':'Impulso',
    '08-viraje':'Viraje', '10-freno':'Frenada', '11-apoyo':'Apoyo' };
  const panels = [];
  for (const sample of samples.filter(f => captions[f.name])) {
    const camera = new PerspectiveCamera(sample.camera.fov, 1280/800, .1, 5000);
    camera.position.fromArray(sample.camera.pos);
    camera.quaternion.fromArray(sample.camera.quaternion);
    camera.updateMatrixWorld();
    const up = new Vector3().fromArray(sample.up), forward = new Vector3().fromArray(sample.forward);
    const right = new Vector3().crossVectors(up, forward).normalize();
    const points = [...sample.rig.eyes, ...sample.rig.hands, ...sample.rig.soles].map(([x,y,z]) => {
      const p = new Vector3().fromArray(sample.position).addScaledVector(right,x).addScaledVector(up,y)
        .addScaledVector(forward,z).project(camera);
      return [(1+p.x)*640, (1-p.y)*400];
    });
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const jpeg = await readFile(path.join(directory, sample.name + '.jpg'));
    panels.push({ x:(x0+x1)/2, y:(y0+y1)/2, height:Math.max(192, (y1-y0)*1.32, (x1-x0)*.83),
      name:captions[sample.name],
      image:'data:image/jpeg;base64,' + jpeg.toString('base64') });
  }
  const sheet = await browser.newPage({ viewport:{ width:1200, height:576 } });
  await sheet.setContent('<style>*{margin:0}canvas{display:block}</style><canvas width="1200" height="576"></canvas>');
  await sheet.evaluate(async panels => {
    const ctx = document.querySelector('canvas').getContext('2d');
    ctx.fillStyle = '#121820'; ctx.fillRect(0,0,1200,576);
    for (const [i, panel] of panels.entries()) {
      const img = new Image();
      img.src = panel.image;
      await img.decode();
      const x = i % 3 * 400, y = Math.floor(i/3)*288;
      const height = panel.height, width = height * 400/252;
      ctx.drawImage(img, Math.max(0,Math.min(1280-width,panel.x-width/2)), Math.max(0,Math.min(800-height,panel.y-height/2)),
        width,height,x,y,400,252);
      ctx.font = '16px Segoe UI'; ctx.fillStyle = '#f4f5f6';
      ctx.fillText(panel.name,x+12,y+276);
    }
  }, panels);
  await sheet.screenshot({ path:path.join(directory, 'secuencia.jpg'), quality:95 });
  await sheet.close();
} finally {
  await writeFile(path.join(directory, 'secuencia.json'), JSON.stringify({url, build, samples, walk, errors}, null, 2));
  await browser.close();
}
console.table(samples.map(s=>({name:s.name, state:s.state, speed:s.speed.toFixed(1), pitch:s.pitch.toFixed(1)})));
