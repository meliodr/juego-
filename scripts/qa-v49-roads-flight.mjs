import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = process.env.IMPACT_QA_URL ?? 'http://127.0.0.1:4177/';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const captureDir = 'output/v49/captures';
const results = [];
fs.mkdirSync(captureDir, { recursive: true });

try {
  for (const reverse of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => typeof window.__IMPACT_DEMO__?.getHighwaysForQa === 'function');

    const result = await page.evaluate(reverse => {
      const qa = window.__IMPACT_DEMO__;
      const road = qa.getHighwaysForQa().find(link => link.id === 'cumbre_alta_canon_oeste');
      if (!road) throw new Error('No se encontró el corredor Cumbre–Cañón');

      const axes = [0, 0, 0, 0];
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true, value: () => [{ connected: true, axes, buttons }],
      });

      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const sub = (a, b) => a.map((value, index) => value - b[index]);
      const norm = a => Math.hypot(...a);
      const scale = (a, factor) => a.map(value => value * factor);
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const lerp = (a, b, t) => a.map((value, index) => value + (b[index] - value) * t);
      const clamp01 = t => Math.min(1, Math.max(0, t));
      const atRadius = (p, radius) => scale(p, radius / norm(p));

      const targetClearanceM = 3.4;
      const stickTravel = 0.32;
      const clearanceFloorM = 1.5;
      const clearanceCeilingM = 5.5;
      const referenceRadius = norm(road.stations[0].center);

      qa.startSandbox();
      qa.toggleMap(true); // Stop only the wall-clock loop. Each QA step still runs the full fixed simulation.
      qa.teleportToRegion('cumbre_alta', 0, 0.35, -96);
      const cumbreSurface = qa.getSupportForQa(qa.getState().pos).position;
      qa.teleportToRegion('canon_oeste', 6, 0.35, 6);
      const canonSurface = qa.getSupportForQa(qa.getState().pos).position;
      const path = [
        { center: cumbreSurface, bridge: false },
        ...road.stations,
        { center: canonSurface, bridge: false },
      ];
      if (reverse) path.reverse();

      const nodes = path.map(station => ({
        flat: atRadius(station.center, referenceRadius),
        radius: norm(station.center),
        bridge: station.bridge,
      }));
      const segments = nodes.slice(0, -1).map((node, i) => {
        const delta = sub(nodes[i + 1].flat, node.flat);
        const length = norm(delta);
        return { start: node, end: nodes[i + 1], delta, length };
      });
      const arcLengthM = segments.reduce((sum, segment) => sum + segment.length, 0);
      const progressOn = (flat, segment) => dot(sub(flat, segment.start.flat), segment.delta) / (segment.length ** 2);
      const profileRadius = (segment, t) => segment.start.radius + (segment.end.radius - segment.start.radius) * clamp01(t);
      const up = atRadius(path[0].center, 1);
      const latitude = Math.asin(up[1]) * 180 / Math.PI;
      const longitude = Math.atan2(up[0], up[2]) * 180 / Math.PI;
      qa.teleportToLatLon(latitude, longitude, 0, true);
      const spawnRadius = norm(qa.getState().pos);
      qa.teleportToLatLon(latitude, longitude, nodes[0].radius + targetClearanceM - spawnRadius, true);
      qa.setCameraPitchForQa(0);

      const initial = qa.getState();
      let state = initial;
      let segmentIndex = 0;
      let completedLengthM = 0;
      let stepCount = 0;
      let transitionCount = 0;
      let minClearanceM = Infinity;
      let maxClearanceM = -Infinity;
      let maxCenterErrorM = 0;
      let maxSpeedMps = 0;
      let minCruiseSpeedMps = Infinity;
      let reached = false;
      let failure = null;
      const trace = [];

      for (let step = 0; step < 16000; step++) {
        const flat = atRadius(state.pos, referenceRadius);
        while (segmentIndex < segments.length - 1 && progressOn(flat, segments[segmentIndex]) >= 1) {
          const completed = segments[segmentIndex++];
          completedLengthM += completed.length;
          if (completed.start.bridge !== completed.end.bridge) transitionCount++;
        }

        const segment = segments[segmentIndex];
        const t = progressOn(flat, segment);
        const center = lerp(segment.start.flat, segment.end.flat, clamp01(t));
        const clearanceM = norm(state.pos) - profileRadius(segment, t);
        const centerErrorM = norm(sub(flat, center));
        const remainingM = norm(sub(flat, nodes.at(-1).flat));
        const speedRadial = dot(state.velocity, state.up);
        const speedHorizontal = Math.sqrt(Math.max(0, state.speedActual ** 2 - speedRadial ** 2));
        minClearanceM = Math.min(minClearanceM, clearanceM);
        maxClearanceM = Math.max(maxClearanceM, clearanceM);
        maxCenterErrorM = Math.max(maxCenterErrorM, centerErrorM);
        maxSpeedMps = Math.max(maxSpeedMps, state.speedActual);
        if (step > 90) minCruiseSpeedMps = Math.min(minCruiseSpeedMps, speedHorizontal);

        if (step % 120 === 0) {
          trace.push({ step, position: state.pos, centerErrorM, clearanceM, speedHorizontal,
            progressM: completedLengthM + clamp01(t) * segment.length, bridge: segment.start.bridge });
        }
        if (!state.isFlying || state.isGrounded
          || state.heroHp !== initial.heroHp || state.brokenSections !== initial.brokenSections
          || clearanceM < clearanceFloorM || clearanceM > clearanceCeilingM || centerErrorM > 3) {
          failure = { step, segmentIndex, clearanceM, centerErrorM, state };
          break;
        }
        if (segmentIndex === segments.length - 1 && remainingM < 0.85) {
          reached = true;
          break;
        }

        // Follow a short look-ahead point with the real left-stick axes.
        let ahead = clamp01(t) * segment.length + 2.0;
        let targetIndex = segmentIndex;
        while (ahead > segments[targetIndex].length && targetIndex < segments.length - 1) {
          ahead -= segments[targetIndex++].length;
        }
        const targetSegment = segments[targetIndex];
        const targetT = clamp01(ahead / targetSegment.length);
        const direction = sub(lerp(targetSegment.start.flat, targetSegment.end.flat, targetT), flat);
        const camera = qa.getCameraState();
        const forward = dot(direction, camera.forward);
        const right = dot(direction, cross(camera.forward, camera.up));
        const horizontalMagnitude = Math.max(0.0001, Math.hypot(forward, right));
        axes[0] = right * stickTravel / horizontalMagnitude;
        axes[1] = -forward * stickTravel / horizontalMagnitude;

        // Predict the radial coast over the next few frames, then tap ascend/descend.
        const requestedRadius = profileRadius(targetSegment, targetT) + targetClearanceM;
        const radiusError = requestedRadius - norm(state.pos) - speedRadial * 0.13;
        buttons[0].pressed = radiusError > 0.13;
        buttons[1].pressed = radiusError < -0.13;

        qa.stepDeterministicForQa(1);
        stepCount++;
        state = qa.getState();
      }

      axes.fill(0);
      buttons.forEach(button => { button.pressed = false; });
      qa.setCameraPitchForQa(-0.16);
      qa.toggleMap(false);
      return {
        direction: reverse ? 'Cañón Oeste → Cumbre Alta' : 'Cumbre Alta → Cañón Oeste',
        profileLengthM: road.stations.at(-1).distance,
        routeWithUrbanHandoffsM: arcLengthM,
        reached, stepCount, transitionCount, endDistanceM: norm(sub(atRadius(state.pos, referenceRadius), nodes.at(-1).flat)),
        targetClearanceM, minClearanceM, maxClearanceM, maxCenterErrorM, maxSpeedMps, minCruiseSpeedMps,
        start: initial.pos, end: state.pos, damageTaken: initial.heroHp - state.heroHp,
        newlyBrokenSections: state.brokenSections - initial.brokenSections, failure, trace,
      };
    }, reverse);

    const capturePath = captureDir + '/road-flight-' + (reverse ? 'cumbre' : 'canon') + '-arrival.png';
    await page.screenshot({ path: capturePath });
    await page.close();
    const { trace, ...summary } = result;
    results.push({ ...result, pageErrors, capturePath });
    console.log(JSON.stringify({ ...summary, pageErrors, capturePath }, null, 2));
  }
  fs.writeFileSync('output/v49/roads-flight.json', JSON.stringify(results, null, 2));
  for (const result of results) {
    assert(result.reached && !result.failure, result.direction + ' quedó incompleto');
    assert.equal(result.transitionCount, 2, result.direction + ' debe cruzar ambas juntas');
    assert(result.minCruiseSpeedMps >= 6, result.direction + ' tuvo una interrupción de vuelo');
    assert(result.maxSpeedMps < 26, result.direction + ' excedió la velocidad de impacto fuerte');
    assert.equal(result.damageTaken, 0);
    assert.equal(result.newlyBrokenSections, 0);
    assert.equal(result.pageErrors.length, 0);
  }
} finally {
  await browser.close();
}
