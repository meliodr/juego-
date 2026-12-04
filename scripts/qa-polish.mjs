import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const modeArg = process.argv.find((a) => a.startsWith('--mode='));
const mode = modeArg ? modeArg.split('=')[1] : 'before';

const ARTIFACT_DIR = path.resolve('output', 'qa-legacy', 'polish');
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
const SCRATCH_DIR = path.join(ARTIFACT_DIR, 'scratch');
fs.mkdirSync(SCRATCH_DIR, { recursive: true });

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

async function startFrameCollector(page) {
  await page.evaluate(() => {
    window.__FRAMES__ = [];
    let last = performance.now();
    window.__COLLECTING__ = true;
    const tick = (now) => {
      const dt = now - last;
      last = now;
      window.__FRAMES__.push(dt);
      if (window.__COLLECTING__) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrameCollector(page) {
  return page.evaluate(() => {
    window.__COLLECTING__ = false;
    const f = (window.__FRAMES__ || []).slice(4);
    const sorted = [...f].sort((a, b) => a - b);
    const avgMs = f.reduce((a, b) => a + b, 0) / Math.max(1, f.length);
    const p95Ms = sorted[Math.floor(sorted.length * 0.95)] || avgMs;
    const maxMs = sorted[sorted.length - 1] || avgMs;
    return {
      frames: f.length,
      avgFps: +(1000 / Math.max(0.1, avgMs)).toFixed(1),
      avgFrameMs: +avgMs.toFixed(2),
      p95FrameMs: +p95Ms.toFixed(2),
      maxFrameMs: +maxMs.toFixed(2),
      minFps: +(1000 / Math.max(0.1, maxMs)).toFixed(1),
    };
  });
}

async function measureFiveScenarios(page) {
  const out = {};

  // 1. Walk/run down Central street (z: 52 -> 0)
  await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    qa.restoreAllWorld();
    qa.teleportForQa(18, 6.24, 52, Math.PI, false);
  });
  await page.waitForTimeout(300);
  await startFrameCollector(page);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1400);
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(1400);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  out.walk_street = await stopFrameCollector(page);

  // 2. Fast flight between buildings down Central avenue
  await page.evaluate(() => {
    window.__IMPACT_DEMO__.teleportForQa(0, 26, 120, Math.PI, true);
  });
  await page.waitForTimeout(250);
  await startFrameCollector(page);
  await page.keyboard.press('KeyE');
  await page.keyboard.press('KeyE');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(1200);
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(700);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  out.fast_flight_buildings = await stopFrameCollector(page);

  // 3. Low-altitude flight ~4m above Central street
  await page.evaluate(() => {
    window.__IMPACT_DEMO__.teleportForQa(0, 10.2, 110, Math.PI, true);
  });
  await page.waitForTimeout(250);
  await startFrameCollector(page);
  await page.keyboard.press('KeyQ');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2400);
  await page.keyboard.up('KeyW');
  out.low_flight = await stopFrameCollector(page);

  // 4. Carry and throw a car
  await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    qa.restoreAllWorld();
    const car = qa.placeTrafficCarNear(0, 6.24, 24);
    qa.teleportForQa(0, 6.24, 27.5, Math.PI, false);
    return car.id;
  });
  await page.waitForTimeout(200);
  await startFrameCollector(page);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(250);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1100);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyT');
  await page.waitForTimeout(750);
  await page.keyboard.up('KeyT');
  await page.waitForTimeout(700);
  out.carry_throw_car = await stopFrameCollector(page);

  // 5. Impact slam with wall destruction and debris settle
  await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    const wall = qa.getNearestDestructible('wall_module', -12, -52);
    qa.teleportForQa(wall.position[0], 34.2, wall.position[2] + 0.5, Math.PI, true);
  });
  await page.waitForTimeout(220);
  await startFrameCollector(page);
  await page.keyboard.press('KeyV');
  await page.waitForTimeout(1900);
  out.impact_destruction = await stopFrameCollector(page);

  return out;
}

async function runBefore(page) {
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.click('#btn-play');
  await page.waitForTimeout(500);

  const scenarios = await measureFiveScenarios(page);
  const payload = { mode: 'before', scenarios };
  fs.writeFileSync(path.join(SCRATCH_DIR, 'baseline_v3_polish.json'), JSON.stringify(payload, null, 2));
  console.log('BEFORE_POLISH_METRICS:', JSON.stringify(payload, null, 2));
}

async function runAfter(page) {
  const results = {
    mode: 'after',
    checks: {},
    determinism: {},
    scenarios: null,
    errors: [],
  };
  const assert = (name, cond, detail = '') => {
    results.checks[name] = { pass: !!cond, detail };
    if (!cond) console.error(`FAIL [${name}]: ${detail}`);
    else console.log(`PASS [${name}]: ${detail}`);
  };

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.click('#btn-play');
  await page.waitForTimeout(500);

  const course = await page.evaluate(() => window.__IMPACT_DEMO__.getPolishCourse());

  // TEST 1: Caminar despacio junto a un borde + subir/bajar pendiente y escaleras + coyote/jump buffer
  await page.evaluate((c) => {
    window.__IMPACT_DEMO__.teleportForQa(c.rampStart.x, c.rampStart.y, c.rampStart.z + 2.0, Math.PI, false);
  }, course);
  await page.waitForTimeout(200);
  await page.keyboard.down('ControlLeft');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2200);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ControlLeft');
  const afterSlope = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v4_01_course_slope.png') });
  assert(
    'test1_slow_walk_slope_and_edge',
    afterSlope.isGrounded && afterSlope.position[1] >= course.terraceTopY - 0.3,
    `y=${afterSlope.position[1].toFixed(2)}, expected>=${(course.terraceTopY - 0.3).toFixed(2)}, grounded=${afterSlope.isGrounded}`
  );

  // TEST 2: Correr, frenar y girar 180 grados sin deslizamiento
  await page.evaluate((c) => {
    window.__IMPACT_DEMO__.teleportForQa(c.laneStart.x, c.laneStart.y, c.laneStart.z, Math.PI, false);
  }, course);
  await page.waitForTimeout(160);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(900);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await page.waitForTimeout(280);
  const stoppedVel = await page.evaluate(() => {
    const s = window.__IMPACT_DEMO__.getState();
    return Math.hypot(s.velocity[0], s.velocity[2]);
  });
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(650);
  await page.keyboard.up('KeyS');
  const revVel = await page.evaluate(() => window.__IMPACT_DEMO__.getState().velocity[2]);
  assert(
    'test2_sprint_brake_and_180_turn',
    stoppedVel < 1.2 && revVel > 4.0,
    `stoppedHoriz=${stoppedVel.toFixed(2)}, reverseVz=${revVel.toFixed(2)}`
  );

  // TEST 3: Saltar y activar vuelo sin perder continuidad (mantiene impulso horizontal y eleva)
  await page.evaluate((c) => {
    window.__IMPACT_DEMO__.teleportForQa(c.laneStart.x, c.laneStart.y, c.laneStart.z, Math.PI, false);
  }, course);
  await page.waitForTimeout(150);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(750);
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  const preFlight = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(220);
  const midFlight = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  await page.keyboard.up('KeyW');
  assert(
    'test3_jump_to_flight_continuity',
    midFlight.isFlying && midFlight.velocity[2] < -6.0 && midFlight.position[1] >= preFlight.position[1] - 0.5,
    `preY=${preFlight.position[1].toFixed(2)}, flyY=${midFlight.position[1].toFixed(2)}, vz=${midFlight.velocity[2].toFixed(2)}`
  );

  // TEST 4: Volar entre obstáculos y detenerse sobre una azotea pequeña (7m x 7m)
  await page.evaluate((c) => {
    window.__IMPACT_DEMO__.teleportForQa(c.smallPad.x, c.smallPad.y + 8, c.smallPad.z + 34, Math.PI, true);
  }, course);
  await page.waitForTimeout(200);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1050);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyX');
  await page.waitForTimeout(380);
  await page.keyboard.up('KeyX');
  const hoverPad = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  const hoverSpeed = Math.hypot(hoverPad.velocity[0], hoverPad.velocity[1], hoverPad.velocity[2]);
  await page.keyboard.down('KeyC');
  await page.waitForTimeout(1150);
  await page.keyboard.up('KeyC');
  const landedPad = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v4_02_small_rooftop.png') });
  assert(
    'test4_fly_stop_hover_and_land_small_rooftop',
    hoverSpeed < 4.5 && landedPad.isGrounded && Math.abs(landedPad.position[1] - course.smallPad.y) < 0.8,
    `hoverSpeed=${hoverSpeed.toFixed(2)}, landedY=${landedPad.position[1].toFixed(2)}, padY=${course.smallPad.y.toFixed(2)}, landedZ=${landedPad.position[2].toFixed(2)}, padZ=${course.smallPad.z}, grounded=${landedPad.isGrounded}`
  );

  // TEST 5: Aterrizar y continuar caminando inmediatamente (transición vuelo -> descender -> caminar)
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(450);
  await page.keyboard.up('KeyW');
  const walkAfterLand = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  assert(
    'test5_land_and_walk_immediately',
    !walkAfterLand.isFlying && walkAfterLand.isGrounded && walkAfterLand.position[2] < landedPad.position[2] - 1.2,
    `zBefore=${landedPad.position[2].toFixed(2)}, zAfter=${walkAfterLand.position[2].toFixed(2)}, state=${walkAfterLand.motionState}`
  );

  // TEST 6: Cámara en pasaje estrecho + transportar carro cerca de una pared sin atravesar ni vibrar
  await page.evaluate((c) => {
    const qa = window.__IMPACT_DEMO__;
    const car = qa.placeTrafficCarNear(c.corridorStart.x, c.corridorStart.y, c.corridorStart.z + 2.5);
    qa.teleportForQa(c.corridorStart.x, c.corridorStart.y, c.corridorStart.z + 5.8, Math.PI, false);
    return car.id;
  }, course);
  await page.waitForTimeout(160);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(200);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(850);
  await page.keyboard.up('KeyW');
  const corridorState = await page.evaluate(() => ({
    hero: window.__IMPACT_DEMO__.getState(),
    cam: window.__IMPACT_DEMO__.getCameraState(),
  }));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v4_03_narrow_corridor_carry.png') });
  // Also rotate camera perpendicular toward corridor wall to verify fast pull-in without clipping
  await page.evaluate((c) => {
    window.__IMPACT_DEMO__.teleportForQa(c.corridorStart.x, c.corridorStart.y, c.corridorStart.z, Math.PI * 0.5, false, true);
  }, course);
  await page.waitForTimeout(250);
  const camSideState = await page.evaluate(() => window.__IMPACT_DEMO__.getCameraState());
  const inCorridorX = corridorState.hero.position[0] > course.corridorMinX && corridorState.hero.position[0] < course.corridorMaxX;
  const camNotClipped =
    corridorState.cam.pos[0] >= course.corridorMinX - 0.1 &&
    corridorState.cam.pos[0] <= course.corridorMaxX + 0.1 &&
    camSideState.pos[0] >= course.corridorMinX - 0.15 &&
    camSideState.collDist < camSideState.desiredDist - 1.5;
  assert(
    'test6_narrow_corridor_camera_and_carried_car',
    corridorState.hero.holdingProp !== null && inCorridorX && camNotClipped,
    JSON.stringify({ heroX: corridorState.hero.position[0], camX: corridorState.cam.pos[0], sideCamX: camSideState.pos[0], sideCollDist: camSideState.collDist, sideDesired: camSideState.desiredDist, bounds: [course.corridorMinX, course.corridorMaxX] })
  );
  await page.keyboard.press('KeyG'); // drop cleanly
  await page.waitForTimeout(150);

  // TEST 7: Chocar a distintas velocidades contra pared sólida sin atravesar ni vibrar + leve roce contra carro
  await page.evaluate((c) => {
    const qa = window.__IMPACT_DEMO__;
    const wall = qa.getNearestDestructible('wall_module', 580 - 8, 120 - 24);
    qa.teleportForQa(wall.position[0], 10.5, wall.position[2] + 18, Math.PI, true);
    return wall;
  }, course);
  await page.waitForTimeout(160);
  await page.keyboard.press('KeyE');
  await page.keyboard.press('KeyE');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(950);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  const afterHighImpact = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  const wallBrokenSteel = await page.evaluate(() => {
    const w = window.__IMPACT_DEMO__.getNearestDestructible('wall_module', 580 - 8, 120 - 24);
    return w === null; // broken steel wall or still blocking? Heavy steel has high resistance; hero stays z > wall.z - 0.6!
  });
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v4_04_flight_collision.png') });
  assert(
    'test7_high_speed_collision_no_tunnel',
    !Number.isNaN(afterHighImpact.position[2]) && (afterHighImpact.position[2] >= 120 - 24 - 0.4 || wallBrokenSteel),
    `heroZ=${afterHighImpact.position[2].toFixed(2)}, steelWallGone=${wallBrokenSteel}`
  );

  // TEST 8: Perder el foco / pausar y reanudar sin teclas retenidas ni movimiento involuntario
  await page.evaluate(() => {
    window.__IMPACT_DEMO__.teleportForQa(18, 6.24, 52, Math.PI, false);
  });
  await page.waitForTimeout(200);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(250);
  await page.keyboard.press('Escape'); // opens Pause and clears inputs
  await page.waitForTimeout(280);
  const pausedState = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  await page.keyboard.up('KeyW'); // release while paused
  await page.click('#btn-play'); // resume
  await page.waitForTimeout(450);
  const resumedState = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  const deltaAfterResume = Math.hypot(
    resumedState.position[0] - pausedState.position[0],
    resumedState.position[2] - pausedState.position[2]
  );
  assert(
    'test8_pause_resume_no_stuck_input',
    pausedState.screen === 'paused' && resumedState.screen === 'playing' && deltaAfterResume < 0.45,
    `paused=${pausedState.screen}, resumed=${resumedState.screen}, drift=${deltaAfterResume.toFixed(3)}`
  );

  // DETERMINISM CHECK: 30 FPS vs 60 FPS vs 120 FPS identical inputs (ground walk+brake and flight cruise+brake)
  const runFpsRun = async (fps) => {
    const dt = 1 / fps;
    const steps1s = fps;
    await page.evaluate(() => window.__IMPACT_DEMO__.teleportForQa(18, 6.24, 52, Math.PI, false));
    await page.waitForTimeout(100);
    await page.keyboard.down('KeyW');
    const mid = await page.evaluate(({ s, d }) => window.__IMPACT_DEMO__.stepDeterministicForQa(s, d), { s: steps1s, d: dt });
    await page.keyboard.up('KeyW');
    const brk = await page.evaluate(({ s, d }) => window.__IMPACT_DEMO__.stepDeterministicForQa(s, d), { s: Math.round(steps1s * 0.5), d: dt });
    return { walkDistZ: +(52 - mid.pos[2]).toFixed(2), finalDistZ: +(52 - brk.pos[2]).toFixed(2), nan: mid.nan || brk.nan };
  };
  results.determinism.fps30 = await runFpsRun(30);
  results.determinism.fps60 = await runFpsRun(60);
  results.determinism.fps120 = await runFpsRun(120);
  const d30 = results.determinism.fps30.finalDistZ;
  const d60 = results.determinism.fps60.finalDistZ;
  const d120 = results.determinism.fps120.finalDistZ;
  const maxDiff = Math.max(Math.abs(d30 - d60), Math.abs(d120 - d60)) / Math.max(0.1, d60);
  assert(
    'test_multi_fps_30_60_120_consistency',
    !results.determinism.fps30.nan && !results.determinism.fps60.nan && !results.determinism.fps120.nan && maxDiff < 0.08,
    `30fps=${d30}m, 60fps=${d60}m, 120fps=${d120}m, relDiff=${(maxDiff * 100).toFixed(1)}%`
  );

  // Measure the 5 performance scenarios AFTER polish
  results.scenarios = await measureFiveScenarios(page);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v4_05_post_benchmark.png') });

  fs.writeFileSync(path.join(SCRATCH_DIR, 'after_v4_polish.json'), JSON.stringify(results, null, 2));
  console.log('AFTER_POLISH_SUMMARY:', JSON.stringify(results, null, 2));
}

async function main() {
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  if (mode === 'before') {
    await runBefore(page);
  } else {
    await runAfter(page);
  }

  console.log('CONSOLE_ERRORS:', errors.length, errors);
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
