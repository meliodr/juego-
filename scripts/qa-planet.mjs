import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ARTIFACT_DIR = path.resolve('output', 'qa-legacy', 'planet');
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
const URL = process.env.IMPACT_QA_URL ?? 'http://127.0.0.1:4256/';

async function launchBrowser() {
  const attempts = [
    ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist'],
    ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  ];
  let lastErr = null;
  for (const args of attempts) {
    try {
      return await chromium.launch({
        channel: 'chrome',
        headless: true,
        args,
      });
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

const results = [];
function assertTest(name, passed, details) {
  results.push({ name, passed: !!passed, details });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name} -> ${JSON.stringify(details)}`);
}

async function run() {
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__IMPACT_DEMO__), { timeout: 15000 });

  // Enter Sandbox & toggle F3 Diagnostics
  await page.evaluate(() => window.__IMPACT_DEMO__.startSandbox());
  await page.keyboard.press('F3');
  await page.waitForTimeout(900);
  const centralDiag = await page.evaluate(() => window.__IMPACT_DEMO__.getDiagnostics());
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v5_01_central_living_f3.png') });
  await page.keyboard.press('F3');

  // -------------------------------------------------------------------------
  // TEST 1: Continuous Spherical Circumnavigation (return near origin)
  // -------------------------------------------------------------------------
  const t1 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToLatLon(0, 0, 88, true);
    const s0 = api.getState();
    const norm = (v) => {
      const l = Math.hypot(v[0], v[1], v[2]) || 1;
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let prevDir = norm(s0.pos);
    let cumDeg = 0;
    let minAlt = Infinity;
    let minCamHeroAlign = Infinity;

    // Engage sprint + max flight speed (level 5) via keyboard event dispatch inside window
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));

    let returnedCloseDist = Infinity;
    let maxActualSpd = 0;
    for (let i = 0; i < 165; i++) {
      const st = api.stepDeterministicForQa(22, 1 / 60);
      const curDir = norm(st.pos);
      const dAngle = Math.acos(Math.max(-1, Math.min(1, dot(prevDir, curDir)))) * (180 / Math.PI);
      cumDeg += dAngle;
      prevDir = curDir;
      minAlt = Math.min(minAlt, st.altitudeM);

      const cam = api.getCameraState();
      const sFull = api.getState();
      maxActualSpd = Math.max(maxActualSpd, sFull.speedActual);
      minCamHeroAlign = Math.min(minCamHeroAlign, dot(cam.up, sFull.up));

      if (cumDeg > 290) {
        const d0 = Math.hypot(st.pos[0] - s0.pos[0], st.pos[1] - s0.pos[1], st.pos[2] - s0.pos[2]);
        returnedCloseDist = Math.min(returnedCloseDist, d0);
        if (d0 < 160 && cumDeg > 340) break;
      }
    }

    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
    return {
      cumDeg: Number(cumDeg.toFixed(1)),
      returnedCloseDist: Number(returnedCloseDist.toFixed(1)),
      minAlt: Number(minAlt.toFixed(2)),
      minCamHeroAlign: Number(minCamHeroAlign.toFixed(3)),
      maxActualSpd: Number(maxActualSpd.toFixed(1)),
    };
  });
  assertTest(
    'Circunnavegación continua 360°',
    t1.cumDeg >= 335 && t1.returnedCloseDist < 220 && t1.minAlt >= -0.2 && t1.minCamHeroAlign > 0.85,
    t1
  );

  // Capture orbital horizon shot at high altitude (~155m above Central/East)
  await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToLatLon(5, 12, 148, true);
    api.stepDeterministicForQa(6, 1 / 60);
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v5_02_planet_orbit_horizon.png') });

  // -------------------------------------------------------------------------
  // TEST 2: Crossing North Pole (+90°) and South Pole (-90°) without flips
  // -------------------------------------------------------------------------
  const t2 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const runPoleSweep = (startLat, startLon, reverse) => {
      api.teleportToLatLon(startLat, startLon, 88, true);
      window.dispatchEvent(new KeyboardEvent('keydown', { code: reverse ? 'KeyS' : 'KeyW' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
      let prevFwd = api.getCameraState().forward;
      let minFwdDot = 1;
      let minUpAlign = 1;
      let peakAbsLat = 0;
      let anyNan = false;

      for (let i = 0; i < 42; i++) {
        const st = api.stepDeterministicForQa(12, 1 / 60);
        if (st.nan) anyNan = true;
        peakAbsLat = Math.max(peakAbsLat, Math.abs(st.latDeg));
        const cam = api.getCameraState();
        const sFull = api.getState();
        minFwdDot = Math.min(minFwdDot, dot(prevFwd, cam.forward));
        minUpAlign = Math.min(minUpAlign, dot(cam.up, sFull.up));
        prevFwd = cam.forward;
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { code: reverse ? 'KeyS' : 'KeyW' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
      return {
        peakAbsLat: Number(peakAbsLat.toFixed(1)),
        minFwdDot: Number(minFwdDot.toFixed(3)),
        minUpAlign: Number(minUpAlign.toFixed(3)),
        anyNan,
      };
    };

    const north = runPoleSweep(80, 16, false);
    const south = runPoleSweep(-80, -146, true);
    return { north, south };
  });
  assertTest(
    'Cruce Polo Norte y Polo Sur sin inversiones',
    t2.north.peakAbsLat > 84 &&
      t2.south.peakAbsLat > 84 &&
      t2.north.minFwdDot > 0.85 &&
      t2.south.minFwdDot > 0.85 &&
      t2.north.minUpAlign > 0.85 &&
      t2.south.minUpAlign > 0.85 &&
      !t2.north.anyNan &&
      !t2.south.anyNan,
    t2
  );

  // Screenshot of Vértice Norte near North Pole
  await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToRegion('vertice_norte', 0, 0.35, 22, false);
    api.stepDeterministicForQa(15, 1 / 60);
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v5_03_north_pole_city.png') });

  // -------------------------------------------------------------------------
  // TEST 3: Multi-face Gravity, Jump, Grounding & Landing (3 Opposite Faces)
  // -------------------------------------------------------------------------
  const testFace = async (regionId, screenshotName) => {
    const res = await page.evaluate((rid) => {
      const api = window.__IMPACT_DEMO__;
      api.teleportToRegion(rid, 0, 0.4, 16, false);
      api.stepDeterministicForQa(25, 1 / 60);
      const startState = api.getState();

      // Walk + Jump radially
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      let maxAlt = 0;
      for (let i = 0; i < 6; i++) {
        const s = api.stepDeterministicForQa(3, 1 / 60);
        maxAlt = Math.max(maxAlt, s.altitudeM);
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
      for (let i = 0; i < 32; i++) {
        const s = api.stepDeterministicForQa(5, 1 / 60);
        maxAlt = Math.max(maxAlt, s.altitudeM);
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      const endState = api.getState();
      const posLen = Math.hypot(endState.pos[0], endState.pos[1], endState.pos[2]) || 1;
      const radialUpDot =
        (endState.pos[0] / posLen) * endState.up[0] +
        (endState.pos[1] / posLen) * endState.up[1] +
        (endState.pos[2] / posLen) * endState.up[2];

      return {
        region: rid,
        groundedBefore: startState.isGrounded,
        maxJumpAlt: Number(maxAlt.toFixed(2)),
        groundedAfter: endState.isGrounded,
        endAlt: Number(endState.altitudeM.toFixed(2)),
        radialUpDot: Number(radialUpDot.toFixed(4)),
      };
    }, regionId);

    if (screenshotName) {
      await page.waitForTimeout(120);
      await page.screenshot({ path: path.join(ARTIFACT_DIR, screenshotName) });
    }
    return res;
  };

  const fCentral = await testFace('central', null);
  const fBazar = await testFace('bazar_alba', 'shot_v5_04_bazar_alba.png');
  const fMeridiana = await testFace('estacion_meridiana', 'shot_v5_05_estacion_meridiana_south.png');
  const t3Pass =
    [fCentral, fBazar, fMeridiana].every(
      (f) => f.groundedBefore && f.maxJumpAlt > 1.0 && f.groundedAfter && f.endAlt < 0.7 && f.radialUpDot > 0.99
    );
  assertTest('Gravedad, salto y aterrizaje en 3 caras opuestas', t3Pass, { fCentral, fBazar, fMeridiana });

  // -------------------------------------------------------------------------
  // TEST 4: Predictive Streaming at High Flight Speed (no clipping / preload)
  // -------------------------------------------------------------------------
  const t4 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToRegion('central', 0, 26, 0, true);
    api.stepDeterministicForQa(10, 1 / 60);

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    let sawPredictedAhead = false;
    let regionTransitions = new Set();
    let minAlt = Infinity;

    for (let i = 0; i < 45; i++) {
      const st = api.stepDeterministicForQa(10, 1 / 60);
      minAlt = Math.min(minAlt, st.altitudeM);
      const rs = api.getRegionStatus();
      for (const r of rs.loaded) regionTransitions.add(r);
      if (rs.predicted.length > 0) sawPredictedAhead = true;
    }
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
    return {
      sawPredictedAhead,
      visitedLoadedRegions: Array.from(regionTransitions),
      minAlt: Number(minAlt.toFixed(2)),
    };
  });
  assertTest(
    'Streaming predictivo a alta velocidad sin atravesar terreno',
    t4.sawPredictedAhead && t4.visitedLoadedRegions.length >= 2 && t4.minAlt >= -0.2,
    t4
  );

  // -------------------------------------------------------------------------
  // TEST 5: Persistent Pedestrian & Driver NPC Routines across Schedule
  // -------------------------------------------------------------------------
  const t5 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    // Hover 24m above Central plaza so NPCs stay in detailed tier without triggering close-range <9.5m 'curioso' stare
    api.teleportToRegion('central', 0, 24, 0, true);

    // Find a pedestrian & a driver in Central
    const npcs0 = api.getNpcList().filter((n) => n.cityId === 'central');
    const ped = npcs0.find((n) => n.transportMode === 'pie' && n.role !== 'emergencias');
    const drv = npcs0.find((n) => n.transportMode === 'vehiculo');

    const statesObserved = [];
    for (const h of [8.5, 13.5, 17.5, 22.0]) {
      api.setWorldTimeForQa(h);
      let sawDrivingInWindow = false;
      let peakNpcDriven = 0;
      for (let k = 0; k < 16; k++) {
        api.stepDeterministicForQa(30, 1 / 60);
        const dMid = drv ? api.getNpcById(drv.id) : null;
        const diagMid = api.getDiagnostics();
        if (dMid?.state === 'conduciendo') sawDrivingInWindow = true;
        peakNpcDriven = Math.max(peakNpcDriven, diagMid.npcDrivenVehicles);
      }
      const pNow = api.getNpcById(ped.id);
      const dNow = drv ? api.getNpcById(drv.id) : null;
      statesObserved.push({
        hour: h,
        pedState: pNow?.state,
        pedGoal: pNow?.goalNodeId,
        drvState: dNow?.state,
        sawDrivingInWindow,
        peakNpcDriven,
      });
    }
    const distinctPedGoals = new Set(statesObserved.map((s) => s.pedGoal));
    const sawDriverOrActiveTraffic = statesObserved.some((s) => s.sawDrivingInWindow || s.peakNpcDriven > 0);
    return {
      pedId: ped?.id,
      drvId: drv?.id,
      distinctPedGoals: Array.from(distinctPedGoals),
      sawDriverOrActiveTraffic,
      statesObserved,
    };
  });
  assertTest(
    'Rutinas de peatones y conductores según reloj del mundo',
    t5.distinctPedGoals.length >= 2 && t5.sawDriverOrActiveTraffic,
    t5
  );

  // -------------------------------------------------------------------------
  // TEST 6: Blocked Path Wait + Alternative BFS Reroute
  // -------------------------------------------------------------------------
  const t6 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToRegion('central', 0, 0.35, 20, false);
    api.setWorldTimeForQa(8.2);
    // Let NPCs walk smoothly along paths first
    api.stepDeterministicForQa(90, 1 / 60);
    const ped = api
      .getNpcList()
      .find((n) => n.cityId === 'central' && (n.state === 'caminando' || n.state === 'regresando'));
    if (!ped) return { error: 'no walking central pedestrian found' };

    const beforeReroutes = ped.rerouteCount;
    api.placeBlockerAheadOfNpc(ped.id);
    api.stepDeterministicForQa(220, 1 / 60);
    const after = api.getNpcById(ped.id);
    return {
      npcId: ped.id,
      beforeReroutes,
      afterReroutes: after?.rerouteCount ?? 0,
      lastReason: after?.lastRerouteReason,
      stateAfter: after?.state,
    };
  });
  assertTest(
    'Espera ante obstáculo y recalculo alternativo BFS',
    !t6.error && t6.afterReroutes > t6.beforeReroutes && Boolean(t6.lastReason),
    t6
  );

  // -------------------------------------------------------------------------
  // TEST 7: Localized Threat Reaction (distant cities stay calm) + Recovery
  // -------------------------------------------------------------------------
  const t7 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToRegion('central', 0, 0.35, 20, false);
    api.setWorldTimeForQa(10.0);
    api.stepDeterministicForQa(60, 1 / 60);

    const list = api.getNpcList();
    const centralTarget = list.find((n) => n.cityId === 'central' && n.role !== 'emergencias' && n.state !== 'conduciendo');
    const distantTarget = list.find((n) => n.cityId === 'bazar_alba');
    if (!centralTarget || !distantTarget) return { error: 'missing target npcs' };

    api.triggerThreatAtNpc(centralTarget.id, 30);
    api.stepDeterministicForQa(30, 1 / 60);
    const centralReact = api.getNpcById(centralTarget.id);
    const distantDuring = api.getNpcById(distantTarget.id);

    // Wait 10.5 seconds (> 9.5s calmTimer) for calm recovery
    api.stepDeterministicForQa(630, 1 / 60);
    const centralRecovered = api.getNpcById(centralTarget.id);
    return {
      centralId: centralTarget.id,
      centralReactState: centralReact?.state,
      distantCityState: distantDuring?.state,
      centralRecoveredState: centralRecovered?.state,
    };
  });
  const reactiveSet = ['apartandose', 'refugiado', 'despejando_incidente'];
  assertTest(
    'Reacción localizada ante peligro sin afectar otras ciudades',
    !t7.error &&
      reactiveSet.includes(t7.centralReactState) &&
      !reactiveSet.includes(t7.distantCityState) &&
      !reactiveSet.includes(t7.centralRecoveredState),
    t7
  );

  // -------------------------------------------------------------------------
  // TEST 8: Grabbing Circulating Traffic Car Suspends Autopilot & Frees Driver
  // -------------------------------------------------------------------------
  const t8 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToRegion('central', 0, 0.35, 0, false);
    api.setWorldTimeForQa(9.5);
    api.stepDeterministicForQa(60, 1 / 60);
    const vehs = api.getVehicleList();
    const traf = vehs.find((v) => v.cityId === 'central' && v.mode === 'traffic') || vehs.find((v) => v.mode === 'traffic');
    if (!traf) return { error: 'no traffic vehicle found' };

    const res = api.liftTrafficCarById(traf.id);
    api.stepDeterministicForQa(25, 1 / 60);
    const afterHold = api.getVehicleList().find((v) => v.id === traf.id);
    api.releaseHeldForQa(true);
    api.stepDeterministicForQa(20, 1 / 60);
    const afterThrow = api.getVehicleList().find((v) => v.id === traf.id);
    return {
      ...res,
      heldMode: afterHold?.mode,
      postThrowMode: afterThrow?.mode,
    };
  });
  assertTest(
    'Agarrar auto en circulación suspende piloto automático sin teletransporte',
    !t8.error && t8.modeAfter === 'held' && t8.heldMode === 'held' && t8.driverAfter === null && t8.postThrowMode === 'physics',
    t8
  );

  // -------------------------------------------------------------------------
  // TEST 9: Region Unload/Reload Persistence of Broken World State
  // -------------------------------------------------------------------------
  const t9 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToRegion('central', 0, 0.35, 0, false);
    api.stepDeterministicForQa(10, 1 / 60);
    const brk = api.breakWallInRegion('central');
    if (!brk) return { error: 'no central wall found' };

    // Fly / move to Estación Meridiana (opposite hemisphere) so Central unloads
    api.teleportToRegion('estacion_meridiana', 0, 0.35, 18, false);
    api.stepDeterministicForQa(10, 1 / 60);
    const whileAway = api.getRegionStatus();

    // Return to Central so it reloads
    api.teleportToRegion('central', 0, 0.35, 0, false);
    api.stepDeterministicForQa(10, 1 / 60);
    const afterReturn = api.getRegionStatus();
    const wallStillBroken = api.getItemBrokenState(brk.itemId);

    return {
      wallId: brk.itemId,
      brokenInitially: brk.broken,
      centralUnloadedWhileAway: !whileAway.loaded.includes('central'),
      centralReloadedOnReturn: afterReturn.loaded.includes('central'),
      wallStillBroken,
    };
  });
  assertTest(
    'Persistencia de daños al descargar y recargar región',
    !t9.error &&
      t9.brokenInitially &&
      t9.centralUnloadedWhileAway &&
      t9.centralReloadedOnReturn &&
      t9.wallStillBroken === true,
    t9
  );

  // -------------------------------------------------------------------------
  // TEST 10: Save / Load V3 Spherical State Coherence + Global Map Screenshot
  // -------------------------------------------------------------------------
  const t10 = await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToLatLon(14, 112, 6, true);
    api.setWorldTimeForQa(18.25);
    const pin = api.setCustomMarkerForQa(72, 16);
    api.stepDeterministicForQa(15, 1 / 60);
    const beforeSave = api.getState();
    const okSave = api.saveGame();

    // Mutate everything
    api.setWorldTimeForQa(3.5);
    api.teleportToLatLon(-85, -45, 50, false);
    api.stepDeterministicForQa(15, 1 / 60);

    const okLoad = api.loadSavedGame();
    const afterLoad = api.getState();

    return {
      okSave,
      okLoad,
      savedLat: Number(beforeSave.latDeg.toFixed(2)),
      loadedLat: Number(afterLoad.latDeg.toFixed(2)),
      savedTime: Number(beforeSave.worldTimeHours.toFixed(2)),
      loadedTime: Number(afterLoad.worldTimeHours.toFixed(2)),
      markerRestored: Boolean(afterLoad.customMarker && Math.abs(afterLoad.customMarker.latDeg - pin.latDeg) < 0.1),
      flyingRestored: afterLoad.isFlying === beforeSave.isFlying,
    };
  });
  assertTest(
    'Guardado y carga coherente V3 en planeta esférico',
    t10.okSave &&
      t10.okLoad &&
      Math.abs(t10.savedLat - t10.loadedLat) < 1.5 &&
      Math.abs(t10.savedTime - t10.loadedTime) < 0.2 &&
      t10.markerRestored &&
      t10.flyingRestored,
    t10
  );

  // Open Global Equirectangular World Map for shot_v5_06
  await page.evaluate(() => window.__IMPACT_DEMO__.toggleMap(true));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v5_06_global_map_markers.png') });
  await page.evaluate(() => window.__IMPACT_DEMO__.toggleMap(false));

  // Measure live RAF frame-time telemetry over 100 real rendered frames in Bazar del Alba
  await page.evaluate(() => {
    const api = window.__IMPACT_DEMO__;
    api.teleportToRegion('bazar_alba', 0, 12, 24, true);
    window.__QA_FRAMES__ = [];
    let last = performance.now();
    window.__QA_RUN__ = true;
    const tick = (now) => {
      window.__QA_FRAMES__.push(now - last);
      last = now;
      if (window.__QA_RUN__ && window.__QA_FRAMES__.length < 100) requestAnimationFrame(tick);
      else window.__QA_RUN__ = false;
    };
    requestAnimationFrame(tick);
  });
  await page.waitForFunction(() => window.__QA_RUN__ === false, { timeout: 15000 });
  const perfStats = await page.evaluate(() => {
    const dts = window.__QA_FRAMES__.slice(1).sort((a, b) => a - b);
    const sum = dts.reduce((a, b) => a + b, 0);
    const diag = window.__IMPACT_DEMO__.getDiagnostics();
    return {
      framesMeasured: dts.length,
      avgMs: Number((sum / Math.max(1, dts.length)).toFixed(2)),
      p95Ms: Number((dts[Math.floor(dts.length * 0.95)] || 0).toFixed(2)),
      maxMs: Number((dts[dts.length - 1] || 0).toFixed(2)),
      totalNpcs: diag.totalNpcs,
      detailedNpcs: diag.detailedNpcs,
      simplifiedNpcs: diag.simplifiedNpcs,
      activeVehicles: diag.activeVehicles,
      npcDrivenVehicles: diag.npcDrivenVehicles,
      colliderCount: diag.colliderCount,
      loadedRegionsCount: diag.loadedRegions.length,
    };
  });

  console.log('\n--- TELEMETRY & ERRORS ---');
  console.log('Central Diagnostics sample:', JSON.stringify(centralDiag));
  console.log('Perf Telemetry:', JSON.stringify(perfStats));
  console.log('Console/Page Errors:', errors.length, errors);

  const failed = results.filter((r) => !r.passed);
  await browser.close();

  if (failed.length > 0 || errors.length > 0) {
    console.error(`\nQA FAILED: ${failed.length} failed tests, ${errors.length} errors.`);
    process.exit(1);
  }
  console.log(`\nALL ${results.length} SPHERICAL & LIVING-WORLD QA CHECKS PASSED!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
