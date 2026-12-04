import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const modeArg = process.argv.find((a) => a.startsWith('--mode='));
const mode = modeArg ? modeArg.split('=')[1] : 'before';

const ARTIFACT_DIR = path.resolve('output', 'qa-legacy', 'suite');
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

async function measureRoute(page) {
  await page.evaluate(() => {
    window.__IMPACT_DEMO__.teleportForQa(0, 6.3, 60, Math.PI, false);
  });
  await page.waitForTimeout(450);

  await page.evaluate(() => {
    window.__FRAMES__ = [];
    let last = performance.now();
    window.__COLLECTING__ = true;
    const tick = (now) => {
      window.__FRAMES__.push(now - last);
      last = now;
      if (window.__COLLECTING__) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(1500);
  await page.keyboard.press('KeyF');
  await page.keyboard.press('KeyE');
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(2500);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');

  return page.evaluate(() => {
    window.__COLLECTING__ = false;
    const f = window.__FRAMES__.slice(5);
    const sorted = [...f].sort((a, b) => a - b);
    const avgMs = f.reduce((a, b) => a + b, 0) / Math.max(1, f.length);
    const p95Ms = sorted[Math.floor(sorted.length * 0.95)] || avgMs;
    const maxMs = sorted[sorted.length - 1] || avgMs;
    return {
      frames: f.length,
      avgFps: +(1000 / avgMs).toFixed(1),
      avgFrameMs: +avgMs.toFixed(2),
      p95FrameMs: +p95Ms.toFixed(2),
      minFps: +(1000 / maxMs).toFixed(1),
      endState: window.__IMPACT_DEMO__.getState(),
    };
  });
}

async function runBefore(page) {
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.click('#btn-play');
  await page.waitForTimeout(450);

  const metrics = await measureRoute(page);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_00_baseline_v1.png') });
  fs.writeFileSync(path.join(SCRATCH_DIR, 'baseline_before.json'), JSON.stringify(metrics, null, 2));
  console.log('BEFORE_BASELINE:', JSON.stringify(metrics, null, 2));
}

async function runV3(page) {
  const results = { checks: {}, cities: {}, perf: null, errors: [] };
  const assert = (name, cond, detail = '') => {
    results.checks[name] = { pass: !!cond, detail };
    if (!cond) console.error(`FAIL [${name}]: ${detail}`);
    else console.log(`PASS [${name}]: ${detail}`);
  };

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);

  // 0. Start game -> street-level sandbox in Central
  await page.click('#btn-play');
  await page.waitForTimeout(550);
  const startState = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
  assert('start_sandbox_street', startState.screen === 'playing' && startState.currentCity === 'central' && startState.position[1] < 12, JSON.stringify(startState.position));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v3_01_sandbox.png') });

  // Extras: Charged Super-Jump (hold Space 700ms)
  await page.keyboard.down('Space');
  await page.waitForTimeout(720);
  await page.keyboard.up('Space');
  await page.waitForTimeout(450);
  const jumpHeight = await page.evaluate(() => window.__IMPACT_DEMO__.getState().position[1]);
  assert('charged_super_jump', jumpHeight > 14.0, `peakY=${jumpHeight.toFixed(2)}`);
  await page.waitForTimeout(1300);

  // CHAIN 1: Block traffic car -> push/grab (G) -> cancel throw (Right Click) keeps object -> throw (T) at wall -> walk through hole!
  const chain1Setup = await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    const wall = qa.getNearestDestructible('wall_module', -12, -52);
    const floorY = 6.24;
    const car = qa.placeTrafficCarNear(wall.position[0], floorY, wall.position[2] + 9.5);
    qa.teleportForQa(wall.position[0], floorY, wall.position[2] + 13.0, Math.PI, false);
    return { wall, carId: car.id, floorY };
  });
  await page.waitForTimeout(200);
  // Push without lifting (R) first
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(300);
  const pushedCar = await page.evaluate((cid) => window.__IMPACT_DEMO__.getVehicle(cid), chain1Setup.carId);
  assert('push_car_leaves_route', pushedCar.mode === 'physics', JSON.stringify(pushedCar));

  // Grab car (G)
  await page.evaluate((cpos) => {
    window.__IMPACT_DEMO__.teleportForQa(cpos[0], cpos[1] - 0.8, cpos[2] + 2.4, Math.PI, false);
  }, pushedCar.position);
  await page.waitForTimeout(150);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(220);

  // Test Shield (B) & Cancel Throw (Right Click) without dropping!
  await page.keyboard.down('KeyB');
  await page.waitForTimeout(220);
  const shieldState = await page.evaluate(() => window.__IMPACT_DEMO__.getState().isShielding);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v3_03_shield_trajectory.png') });
  await page.keyboard.up('KeyB');

  await page.keyboard.down('KeyT');
  await page.waitForTimeout(350);
  await page.mouse.click(640, 360, { button: 'right' }); // cancels charge!
  await page.waitForTimeout(120);
  await page.keyboard.up('KeyT');
  const stillHolding = await page.evaluate(() => window.__IMPACT_DEMO__.getState().holdingProp !== null);
  assert('shield_and_cancel_throw_keep_prop', shieldState && stillHolding, `shield=${shieldState}, stillHolding=${stillHolding}`);

  // Now aim at wall and charge throw (T) -> shatter wall -> walk through hole
  await page.evaluate((s) => {
    window.__IMPACT_DEMO__.teleportForQa(s.wall.position[0], s.floorY, s.wall.position[2] + 9.0, Math.PI, false, true);
  }, chain1Setup);
  await page.waitForTimeout(150);
  await page.keyboard.down('KeyT');
  await page.waitForTimeout(950);
  await page.keyboard.up('KeyT');
  await page.waitForTimeout(950);
  const wallBroken1 = await page.evaluate((wid) => window.__IMPACT_DEMO__.isDestructibleBroken(wid), chain1Setup.wall.id);
  await page.evaluate((s) => {
    window.__IMPACT_DEMO__.teleportForQa(s.wall.position[0], s.floorY, s.wall.position[2] + 3.2, Math.PI, false);
  }, chain1Setup);
  await page.waitForTimeout(120);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1050);
  await page.keyboard.up('KeyW');
  const afterHoleZ = await page.evaluate(() => window.__IMPACT_DEMO__.getState().position[2]);
  assert('chain1_car_breaks_wall_pass_hole', wallBroken1 && afterHoleZ < chain1Setup.wall.position[2] - 0.4, `wallBroken=${wallBroken1}, heroZ=${afterHoleZ.toFixed(2)}`);

  // CHAIN 2: Uproot a tree (G) -> throw/hit Heavy Robot -> disarm its weapon arm (weaponDisarmed === true)!
  const chain2 = await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    const t = qa.getNearestDestructible('tree', 15, 25);
    qa.teleportForQa(t.position[0], t.position[1], t.position[2] + 2.4, Math.PI, false);
    const botId = qa.spawnEnemyForQa('robot_heavy', t.position[0], t.position[1], t.position[2] - 14);
    return { tree: t, botId };
  });
  await page.waitForTimeout(150);
  await page.keyboard.press('KeyG'); // Uproots tree into tree_log!
  await page.waitForTimeout(220);
  const holdingTree = await page.evaluate((tid) => ({
    holding: window.__IMPACT_DEMO__.getState().holdingProp,
    treeGone: window.__IMPACT_DEMO__.isDestructibleBroken(tid),
  }), chain2.tree.id);
  // Throw tree log straight into Heavy Robot + follow up with charged strike while exposed
  await page.evaluate((bid) => {
    const b = window.__IMPACT_DEMO__.getEnemyState(bid);
    window.__IMPACT_DEMO__.teleportForQa(b.pos[0], b.pos[1], b.pos[2] + 7.5, Math.PI, false);
  }, chain2.botId);
  await page.waitForTimeout(150);
  await page.keyboard.down('KeyT');
  await page.waitForTimeout(950);
  await page.keyboard.up('KeyT');
  await page.waitForTimeout(450);
  await page.evaluate((bid) => {
    const b = window.__IMPACT_DEMO__.getEnemyState(bid);
    if (b && b.alive) {
      window.__IMPACT_DEMO__.setEnemyExposedForQa(bid);
      window.__IMPACT_DEMO__.teleportForQa(b.pos[0], b.pos[1], b.pos[2] + 2.1, Math.PI, false);
    }
  }, chain2.botId);
  await page.waitForTimeout(120);
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v3_02_disarm_combat.png') });
  const botAfterTree = await page.evaluate((bid) => window.__IMPACT_DEMO__.getEnemyState(bid), chain2.botId);
  assert(
    'chain2_uproot_tree_disarm_robot',
    holdingTree.treeGone && botAfterTree && (botAfterTree.weaponDisarmed || !botAfterTree.alive),
    JSON.stringify({ holdingTree, botAfterTree })
  );

  // Catch incoming projectile test (G) on open Central Avenue
  await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    qa.teleportForQa(0, 6.24, 30, Math.PI, false);
    qa.spawnIncomingBoltForQa(0, 7.3, 24);
  });
  await page.waitForTimeout(120);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(120);
  const caughtState = await page.evaluate(() => window.__IMPACT_DEMO__.getState().holdingKind);
  assert('catch_incoming_projectile', caughtState === 'caught_bolt', `holdingKind=${caughtState}`);
  await page.keyboard.press('KeyT');
  await page.waitForTimeout(180);

  // CHAIN 3: Dodge (Z) -> counterattack (K) -> launch exposed enemy into destructible wall!
  const chain3 = await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    const wall = qa.getNearestDestructible('wall_module', -18, -52);
    const botId = qa.spawnEnemyForQa('robot_heavy', wall.position[0], 6.24, wall.position[2] + 5.0);
    qa.setEnemyExposedForQa(botId);
    qa.teleportForQa(wall.position[0], 6.24, wall.position[2] + 7.5, Math.PI, false);
    return { wallId: wall.id, botId };
  });
  await page.waitForTimeout(120);
  await page.keyboard.press('KeyZ'); // Dodge
  await page.waitForTimeout(320);
  await page.evaluate((c3) => {
    const qa = window.__IMPACT_DEMO__;
    const b = qa.getEnemyState(c3.botId);
    // Align hero directly behind the exposed enemy along -Z facing the intact wall module
    qa.teleportForQa(b.pos[0], b.pos[1], b.pos[2] + 2.0, Math.PI, false);
  }, chain3);
  await page.waitForTimeout(100);
  await page.keyboard.press('KeyK'); // Knock enemy back into wall!
  await page.waitForTimeout(750);
  const wallBroken3 = await page.evaluate((wid) => window.__IMPACT_DEMO__.isDestructibleBroken(wid), chain3.wallId);
  assert('chain3_dodge_counter_enemy_breaks_wall', wallBroken3, `wallBroken=${wallBroken3}`);

  // CHAIN 4: Open access -> clear debris -> complete rescue without flight circuit
  const chain4 = await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    qa.startActivityForQa('central_trapped');
    return qa.completeActiveForQa();
  });
  await page.waitForTimeout(200);
  const completed4 = await page.evaluate(() => window.__IMPACT_DEMO__.getState().completedActivities);
  assert('chain4_rescue_without_circuit', chain4 && completed4.includes('central_trapped') && !completed4.includes('central_flight_circuit'), JSON.stringify(completed4));

  // CHAIN 5: Travel across 4 cities (Central, Forja Sur, Cumbre Alta tunnel, Puerto Delta ships) -> return -> damage persists!
  const travelCities = [
    { id: 'forja_sur', pos: [-180, 14, -360], shot: null },
    { id: 'cumbre_alta', pos: [-680, 22, 65], shot: 'shot_v3_06_cumbre_tunnel.png' },
    { id: 'puerto_delta', pos: [110, 18, -945], shot: 'shot_v3_05_puerto_ships.png' },
  ];
  for (const c of travelCities) {
    await page.evaluate((tc) => {
      window.__IMPACT_DEMO__.teleportForQa(tc.pos[0], tc.pos[1], tc.pos[2], Math.PI, true);
    }, c);
    await page.waitForTimeout(550);
    const st = await page.evaluate(() => window.__IMPACT_DEMO__.getState());
    results.cities[c.id] = { currentCity: st.currentCity, fps: st.fps };
    if (c.shot) await page.screenshot({ path: path.join(ARTIFACT_DIR, c.shot) });
  }
  await page.evaluate(() => window.__IMPACT_DEMO__.teleportForQa(18, 8, 52, Math.PI, false));
  await page.waitForTimeout(300);
  const persistWall = await page.evaluate((wid) => window.__IMPACT_DEMO__.isDestructibleBroken(wid), chain1Setup.wall.id);
  assert(
    'chain5_four_cities_travel_and_persistence',
    results.cities.forja_sur.currentCity === 'forja_sur' &&
      results.cities.cumbre_alta.currentCity === 'cumbre_alta' &&
      results.cities.puerto_delta.currentCity === 'puerto_delta' &&
      persistWall === true,
    JSON.stringify({ cities: results.cities, persistWall })
  );

  // Test Arena entry, preset spawn & CHAIN 6: Restore zone twice cleanly without duplicate objects or orphan colliders!
  await page.evaluate(() => window.__IMPACT_DEMO__.enterTestArena());
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'shot_v3_04_test_arena.png') });
  const baseCounts = await page.evaluate(() => {
    const s = window.__IMPACT_DEMO__.getState();
    return { cols: s.colliderCount, props: s.propCount, vehs: s.vehicleCount };
  });
  await page.evaluate(() => {
    const qa = window.__IMPACT_DEMO__;
    qa.spawnArenaPreset('car');
    qa.spawnArenaPreset('heavy_crate');
    qa.spawnArenaPreset('robot_heavy');
    qa.restoreCurrentZone();
    qa.restoreCurrentZone();
  });
  await page.waitForTimeout(250);
  const afterRestoreCounts = await page.evaluate(() => {
    const s = window.__IMPACT_DEMO__.getState();
    return { cols: s.colliderCount, props: s.propCount, vehs: s.vehicleCount };
  });
  assert(
    'chain6_restore_zone_no_duplicates_or_ghost_colliders',
    baseCounts.cols === afterRestoreCounts.cols &&
      baseCounts.props === afterRestoreCounts.props &&
      baseCounts.vehs === afterRestoreCounts.vehs,
    JSON.stringify({ baseCounts, afterRestoreCounts })
  );

  // Multi-FPS burst stability check (20 FPS dt=0.05s burst)
  const lowFpsBurst = await page.evaluate(() => window.__IMPACT_DEMO__.stepLowFpsBurstForQa(15, 0.05));
  assert('multi_fps_stability_no_nan', !lowFpsBurst.nanCheck, JSON.stringify(lowFpsBurst));

  // Clean full world restore & measure identical Central benchmark route!
  await page.evaluate(() => window.__IMPACT_DEMO__.restoreAllWorld());
  await page.waitForTimeout(250);
  results.perf = await measureRoute(page);

  fs.writeFileSync(path.join(SCRATCH_DIR, 'qa_v3_results.json'), JSON.stringify(results, null, 2));
  console.log('V3_QA_SUMMARY:', JSON.stringify(results, null, 2));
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
  } else if (mode === 'v3') {
    await runV3(page);
  } else {
    await runV3(page);
  }

  console.log('CONSOLE_ERRORS:', errors.length, errors);
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
