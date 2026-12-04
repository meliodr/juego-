import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:4180';
const label = process.argv[3] ?? 'v50';
const folder = 'output/v50/suit';
fs.mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => {
  if (message.type() === 'error') errors.push(message.text());
});
const shots = [];
try {
  await page.goto(new URL('/?v49=1&hero=rig', base).href);
  await page.waitForFunction(() => window.__IMPACT_DEMO__?.getState().screen === 'playing' &&
    window.__IMPACT_DEMO__.getHeroRigForQa().visible);
  const poses = ['idle', 'walk-17', 'walk-31', 'walk-55', 'run', 'takeoff', 'carry', 'optic'];
  for (const pose of poses) {
    const sample = await page.evaluate(pose => {
      const qa = window.__IMPACT_DEMO__;
      qa.restoreAllWorld();
      qa.enterTestArena();
      qa.toggleMap(true);
      qa.setWorldTimeForQa(13.1);
      qa.teleportToRegion('zona_pruebas', 0, 0.36, 25);
      const set = (action, down) => qa.pressActionForQa(action, down);
      const tap = action => { set(action, true); set(action, false); };
      const steps = n => { for (let i = 0; i < n; i++) qa.stepDeterministicForQa(1); };
      const initialGamepads = navigator.getGamepads;
      try {
        const pad = { connected: true, axes: [0, 0, 1, 0], buttons: [] };
        Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
        for (let i = 0; i < 102; i++) qa.processGamepadForQa(1 / 60);
      } finally {
        Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: initialGamepads });
      }
      qa.setCameraPitchForQa(-0.50);
      steps(24);
      if (pose.startsWith('walk') || pose === 'run') {
        if (pose.startsWith('walk')) set('walkSlow', true);
        set('moveBack', true);
        steps(pose === 'run' ? 26 : Number(pose.split('-')[1]));
      } else if (pose === 'takeoff') {
        tap('toggleFlight');
        set('jumpAscend', true);
        steps(16);
      } else if (pose === 'carry') {
        const car = qa.getVehicleList().find(v => v.cityId === 'zona_pruebas');
        qa.liftTrafficCarById(car.id);
        steps(16);
      }
      if (pose === 'optic') {
        qa.spawnCombatTargetForQa('robot_heavy', 12);
        tap('lockTarget');
        set('laser', true);
        steps(45);
      }
      return {
        pose, state: qa.getState(), suit: qa.getHeroRigForQa().rig, camera: qa.getCameraState(),
        grip: qa.getHeldGripForQa(), optic: qa.getOpticStateForQa(),
      };
    }, pose);
    assert(sample.suit.eyes.flat().every(Number.isFinite));
    assert(sample.suit.hands.flat().every(Number.isFinite));
    assert(sample.suit.soles.flat().every(Number.isFinite));
    if (label === 'v50') {
      assert(sample.suit.suitFit.coveredVertices > 200);
      assert(sample.suit.suitFit.tuckedVertices > 40);
      assert(sample.suit.suitFit.seamErrorM < 0.001, 'La base del cuello debe seguir al torso');
    }
    if (pose.startsWith('walk')) assert.equal(sample.state.motionState, 'caminar');
    if (pose === 'takeoff') assert(sample.state.isFlying);
    if (pose === 'carry') {
      assert(sample.state.heldLabel);
      assert(sample.grip?.wrists.length === 2);
      for (const [i, palm] of sample.grip.wrists.entries()) {
        const error = Math.hypot(...palm.map((coordinate, j) => coordinate - sample.grip.contacts[i][j]));
        assert(error < 0.08, 'El ajuste del traje no puede separar las manos del vehículo');
      }
    }
    if (pose === 'optic') {
      assert(sample.state.laserActive);
      const error = Math.hypot(...sample.optic.origin.map((coordinate, i) => coordinate - sample.optic.visualOrigin[i]));
      assert(error < 0.45, 'El emisor visual debe seguir el rayo');
    }
    if (pose !== 'carry' && pose !== 'optic') {
      const frontal = sample.state.fwd.reduce((acc, component, i) => acc - component * sample.camera.forward[i], 0);
      assert(frontal > 0.85, 'La cámara debe mostrar el traje de frente');
    }
    shots.push(sample);
    await page.screenshot({ path: folder + '/' + label + '-' + pose + '.png',
      style: '#ui-root, #fx-canvas, #ui, #hud-root { visibility:hidden!important; }' });
  }
  assert.deepEqual(errors, []);
} finally {
  fs.writeFileSync(folder + '/' + label + '-results.json', JSON.stringify({ shots, errors }, null, 2));
  await browser.close();
}
console.log(shots.length + ' poses H01 de frente: ' + label);
