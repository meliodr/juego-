import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const url = process.env.IMPACT_QA_URL ?? 'http://127.0.0.1:4177/';
fs.mkdirSync('output/v49/captures', { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.__IMPACT_DEMO__?.getHighwaysForQa === 'function');
  const result = await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    const road = qa.getHighwaysForQa().find(link => link.id === 'cumbre_alta_canon_oeste');
    if (!road) throw new Error('No se encontró el corredor piloto');
    const moveAxes = [0, 0, 0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{ connected: true, axes: moveAxes, buttons }] });

    const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
    const minus = (a, b) => a.map((v, i) => v - b[i]);
    const magnitude = a => Math.hypot(...a);
    const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
    const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v)*t);
    const distance = (a, b) => magnitude(minus(a, b));

    qa.startSandbox();
    qa.toggleMap(true);
    qa.teleportToRegion('canon_oeste', 6, 0.35, 6);
    const plazaTarget = qa.getState().pos;
    qa.teleportToRegion('cumbre_alta', 0, 0.35, -96);
    qa.stepDeterministicForQa(20);
    const start = qa.getState();
    const points = [start.pos, ...road.stations.map(station => station.center), plazaTarget];

    let segment = 0;
    let steps = 0;
    let maxCenterError = 0;
    let unsupportedFrames = 0;
    let minSpeed = Infinity;
    let minProgressFrames = 0;
    let transitionsCrossed = 0;
    let previousBridgeFlag = road.stations[0].bridge;
    let stoppedAt = null;
    let state = start;
    const supports = { entry: qa.getSupportForQa(state.pos).id, exit: null };
    qa.pressActionForQa('walkSlow', true);
    for (let i = 0; i < 8000; i++) {
      const tangent = minus(points[segment+1], points[segment]);
      const progress = dot(minus(state.pos, points[segment]), tangent) / dot(tangent, tangent);
      if (progress > .94 && segment < points.length - 2) {
        segment++;
        const bridgeFlag = road.stations[Math.max(0, segment-1)]?.bridge;
        if (bridgeFlag !== previousBridgeFlag) transitionsCrossed++;
        previousBridgeFlag = bridgeFlag;
      }

      const centerError = distance(state.pos, lerp(points[segment], points[segment+1], Math.max(0, Math.min(1,
        dot(minus(state.pos, points[segment]), minus(points[segment+1], points[segment])) /
        distance(points[segment+1], points[segment])**2))));
      maxCenterError = Math.max(maxCenterError, centerError);
      if (segment === points.length - 2 && distance(plazaTarget, state.pos) < 1.1) break;
      if (centerError > 7 || minProgressFrames > 35) {
        stoppedAt = { segment, progress, centerError, state, support: qa.getSupportForQa(state.pos) };
        break;
      }

      const currentTangent = minus(points[segment + 1], points[segment]);
      const stepT = dot(minus(state.pos, points[segment]), currentTangent) / dot(currentTangent, currentTangent);
      const target = lerp(points[segment], points[segment+1], Math.min(1, Math.max(.05, stepT + 2.0/magnitude(currentTangent))));
      const direction = minus(target, state.pos);
      const camera = qa.getCameraState();
      const forward = dot(direction, camera.forward);
      const right = dot(direction, cross(camera.forward, camera.up));
      const strength = Math.hypot(forward, right);
      if (strength < .001) break;
      moveAxes[0] = right / strength;
      moveAxes[1] = -forward / strength;

      const last = state;
      qa.stepDeterministicForQa(4);
      steps += 4;
      state = qa.getState();
      if (!state.isGrounded) unsupportedFrames++;
      if (steps > 60) minSpeed = Math.min(minSpeed, state.speedActual);
      if (distance(last.pos, state.pos) < 0.025) minProgressFrames++;
      else minProgressFrames = 0;
    }
    qa.pressActionForQa('walkSlow', false);
    moveAxes.fill(0);
    supports.exit = qa.getSupportForQa(state.pos).id;
    qa.toggleMap(false);
    return { reachedPlaza: distance(plazaTarget, state.pos) < 1.1, steps,
      endDistanceM: distance(plazaTarget, state.pos), profileLengthM: road.stations.at(-1).distance,
      start: start.pos, end: state.pos, maxCenterErrorM: maxCenterError, unsupportedSamples: unsupportedFrames,
      minimumSpeedMps: minSpeed, transitionsCrossed, supports, stoppedAt };
  });
  await page.screenshot({ path: 'output/v49/captures/road-canon-plaza-arrival.png' });
  fs.writeFileSync('output/v49/roads-browser.json', JSON.stringify({ ...result, pageErrors }, null, 2));
  console.log(JSON.stringify({ ...result, pageErrors }, null, 2));
  assert(result.reachedPlaza, 'No se alcanzó la plaza desde Cumbre Alta');
  assert(result.transitionsCrossed === 2 && result.unsupportedSamples === 0, 'La caminata perdió apoyo o no cruzó ambas juntas');
  assert.equal(pageErrors.length, 0);
} finally {
  await browser.close();
}
