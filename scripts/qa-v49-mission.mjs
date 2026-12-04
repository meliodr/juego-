import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4177/?v49=1';
const out = 'output/v49/mission';
const incidentId = 'act_puerto_alert';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const report = {
  url,
  method: {
    keyboard: 'Playwright Enter. Subsequent keyboard events reach the normal DOM input handlers during deterministic steps.',
    positioning: 'The QA spawn opens Puerto Delta by the alert marker. All movement after the spawn uses the normal controls.',
    camera: 'The camera uses synthetic right-stick yaw and the QA pitch control.',
    gamepad: 'A standard controller snapshot enters through the browser Gamepad API and the production gamepad input handler.',
    promenade: 'Each resident runs a fixed 18-second simulation at each of three world-clock times. Support and route clearance are sampled twice per second.',
  },
  cases: {},
  pageErrors: [],
};

async function open() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => report.pageErrors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__IMPACT_DEMO__?.getPortIncidentForQa());
  await page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    q.visitPuertoAlertForQa();
    q.toggleMap(true);
  });
  return page;
}

async function keyboardQuest(page) {
  await page.evaluate(() => window.__IMPACT_DEMO__.toggleMap(false));
  await page.keyboard.press('Enter');
  return page.evaluate(id => {
    const q = window.__IMPACT_DEMO__;
    const checkpoints = [];
    let stage = 'accept';
    const activeTargets = () => q.getCombatTargets().filter(target => target.id.startsWith(id));
    const snapshot = () => {
      const { activeActivityId, completedActivities, heroHp, lockedTargetId, pos, heldLabel,
        laserHeat, laserActive, trustScore, isFlying } = q.getState();
      return {
        activeActivityId, completedActivities, heroHp, lockedTargetId, pos, heldLabel,
        laserHeat, laserActive, trustScore, isFlying, incident: q.getPortIncidentForQa(),
        targets: activeTargets(), held: q.getHeldPhysicsForQa(),
      };
    };
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {
      code, key: code.startsWith('Key') ? code[3].toLowerCase() : code, bubbles: true,
    }));
    const press = code => { key(code, true); key(code, false); };
    const step = (count = 1) => {
      for (let i = 0; i < count; i++) q.stepDeterministicForQa(1);
    };
    const sub = (a, b) => a.map((v, i) => v - b[i]);
    const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
    const norm = a => Math.hypot(...a);
    const unit = a => a.map(v => v / norm(a));
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const move = (a, b, distance) => a.map((v, i) => v + b[i] * distance);

    const originalGamepads = navigator.getGamepads;
    let yawAxis = 0;
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [{ connected: true, axes: [0, 0, yawAxis, 0], buttons: [] }],
    });
    function lookAt(point, level = false) {
      const state = q.getState();
      const delta = sub(point, move(state.pos, state.up, level ? 0 : 1.5));
      const vertical = dot(delta, state.up);
      const tangent = move(delta, state.up, -vertical);
      const desired = unit(tangent);
      const forward = q.getCameraState().forward;
      let angle = Math.atan2(dot(state.up, cross(forward, desired)), dot(forward, desired));
      while (Math.abs(angle) > 0.0001) {
        const turn = Math.min(Math.abs(angle), 0.1848);
        yawAxis = -Math.sign(angle);
        q.processGamepadForQa(turn / (0.0022 * 14 * 60));
        angle -= Math.sign(angle) * turn;
      }
      yawAxis = 0;
      q.setCameraPitchForQa(level ? 0 : Math.atan2(vertical, norm(tangent)));
    }
    function flyUpTo(radius) {
      if (!q.getState().isFlying) press('KeyF');
      key('Space', true);
      for (let i = 0; i < 150 && norm(q.getState().pos) < radius; i++) step();
      key('Space', false);
      step(8);
    }
    function flyOver(point) {
      const radius = norm(point);
      const horizontalDistance = () => norm(sub(point,
        unit(q.getState().pos).map(coordinate => coordinate * radius)));
      for (let attempt = 0; attempt < 4 && horizontalDistance() > 2; attempt++) {
        key('KeyW', true);
        for (let i = 0; i < 120 && horizontalDistance() > 2; i++) {
          lookAt(point, true);
          step();
        }
        key('KeyW', false);
        key('KeyX', true);
        step(20);
        key('KeyX', false);
      }
      return horizontalDistance();
    }
    function land() {
      key('KeyC', true);
      for (let i = 0; i < 180 && q.getState().altitudeM > .6; i++) step();
      key('KeyC', false);
      if (q.getState().isFlying) {
        key('KeyF', true);
        key('KeyF', false);
      }
      for (let i = 0; i < 120 && !q.getState().isGrounded; i++) step();
      step(8);
    }

    try {
      const initial = snapshot();
      check(initial.activeActivityId === id && initial.incident.phase === 'approach', 'Enter did not accept the incident');
      checkpoints.push({ stage, state: initial });

      stage = 'approach';
      key('KeyW', true);
      for (let i = 0; i < 220 && q.getPortIncidentForQa().phase === 'approach'; i++) step();
      key('KeyW', false);
      check(q.getPortIncidentForQa().phase === 'secure', 'Walking did not trigger the patio encounter');
      check(activeTargets().filter(enemy => enemy.alive).length === 2, 'Two live threats must spawn at the patio');
      checkpoints.push({ stage, state: snapshot() });

      stage = 'secure';
      const { trigger, contact } = q.getPortIncidentForQa();
      flyUpTo(norm(contact) + 6);
      const overlook = move(trigger, sub(contact, trigger), 0.53);
      check(flyOver(overlook) < 3.5, 'Could not reach the patio overlook');
      const engagement = [];
      for (const suffix of ['robot', 'drone']) {
        const targetId = `${id}_${suffix}`;
        const target = activeTargets().find(enemy => enemy.id === targetId);
        check(target, `Missing expected target ${targetId}`);
        if (!target.alive) continue;
        const aim = move(target.pos, unit(target.pos), suffix === 'robot' ? 1.25 : 0.65);
        if (q.getState().lockedTargetId) press('KeyL');
        lookAt(aim);
        press('KeyL');
        if (q.getState().lockedTargetId !== targetId) press('Tab');
        check(q.getState().lockedTargetId === targetId, `Cannot lock ${suffix}`);
        key('KeyY', true);
        for (let i = 0; i < 230; i++) {
          step();
          if (!activeTargets().some(enemy => enemy.id === targetId && enemy.alive)) break;
        }
        key('KeyY', false);
        const after = activeTargets().find(enemy => enemy.id === targetId);
        engagement.push({ id: targetId, beforeHp: target.hp, afterHp: after?.hp ?? 0 });
        check(after?.alive !== true, `Optic blast did not defeat ${suffix}`);
      }
      step(5);
      check(q.getPortIncidentForQa().phase === 'rescue', 'Defeating the threats did not start the rescue');
      checkpoints.push({ stage, engagement, state: snapshot() });

      stage = 'lift';
      const civilian = q.getPortIncidentForQa().civilian;
      // The operario waits beneath a solid canopy. Land toward the patio so
      // the hero has a clear vertical corridor while lifting and taking off.
      const pickup = move(civilian, sub(contact, civilian), 0.50);
      check(flyOver(pickup) < 3.5, 'Could not fly within reach of the operario');
      land();
      check(q.getState().isGrounded, 'Did not land by the operario');
      const pickupDistance = norm(sub(q.getState().pos, q.getPortIncidentForQa().civilian));
      check(pickupDistance < 5.8, 'The operario could not be reached after descending');
      press('KeyG');
      step(2);
      check(q.getHeldPhysicsForQa()?.id === `${id}_operario`, 'G did not lift the operario');
      check(q.getPortIncidentForQa().lifted, 'The activity did not recognize carrying the operario');
      checkpoints.push({ stage, pickupDistance, state: snapshot() });

      stage = 'carry';
      const safe = q.getPortIncidentForQa().safe;
      flyUpTo(norm(safe) + 12);
      check(q.getState().isFlying, 'F did not start flight while carrying the operario');
      check(flyOver(safe) < 3.5, 'Flight did not approach the safe zone');
      land();
      check(q.getState().isGrounded, 'Did not land at the safe zone with the operario held');
      const carryDistance = norm(sub(q.getHeldPhysicsForQa().pos, safe));
      check(carryDistance < 3.5, `Could not reach safe zone while carrying (${carryDistance.toFixed(2)} m)`);
      check(q.getState().activeActivityId === id, 'The quest ended before the operario was dropped');
      checkpoints.push({ stage, carryDistance, state: snapshot() });

      stage = 'deposit';
      press('KeyG');
      step(8);
      const completed = snapshot();
      check(completed.completedActivities.includes(id) && completed.activeActivityId === null,
        'Dropping the operario in the zone did not complete the incident');
      check(completed.trustScore > initial.trustScore, 'Successful rescue did not increase trust');
      check(!completed.held && !completed.incident.civilian && !completed.targets.length,
        'Successful rescue did not clean up the incident');
      checkpoints.push({ stage, state: completed });

      stage = 'restart';
      press('F5');
      q.stepDeterministicForQa(3601);
      press('Enter');
      step();
      check(q.getPortIncidentForQa().phase === 'approach', 'Enter did not restart the incident after F5');
      checkpoints.push({ stage: 'reaccepted', state: snapshot() });
      press('KeyN');
      step();
      check(!q.getState().activeActivityId && !q.getPortIncidentForQa().phase && !activeTargets().length,
        'Abandoning the replay did not clean up the incident');
      checkpoints.push({ stage, state: snapshot() });
      return { pass: true, checkpoints };
    } catch (error) {
      return { pass: false, stage, error: error.message, snapshot: snapshot(), checkpoints };
    } finally {
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: originalGamepads });
      q.toggleMap(true);
    }
  }, incidentId);
}

async function gamepadAcceptance(page) {
  return page.evaluate(id => {
    const q = window.__IMPACT_DEMO__;
    const original = navigator.getGamepads;
    let down = new Set();
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [{
        connected: true,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, index) => ({
          pressed: down.has(index), value: down.has(index) ? 1 : 0,
        })),
      }],
    });
    const read = () => ({
      active: q.getState().activeActivityId, phase: q.getPortIncidentForQa().phase,
      held: q.getState().heldLabel,
    });
    try {
      down = new Set([3]);
      q.processGamepadForQa();
      const triangleOnly = read();
      down.clear();
      q.processGamepadForQa();
      down = new Set([6, 3]);
      q.processGamepadForQa();
      const accepted = read();
      return { pass: triangleOnly.active === null && accepted.active === id &&
        accepted.phase === 'approach' && accepted.held === null, triangleOnly, accepted };
    } finally {
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: original });
    }
  }, incidentId);
}

async function promenadeRoutines(page) {
  return page.evaluate(() => {
    const q = window.__IMPACT_DEMO__;
    const residents = ['worker', 'vendor', 'visitor'].map(role => `npc_pue_promenade_${role}`);
    const ready = residents.map(id => q.getNpcById(id));
    if (ready.some(npc => !npc)) return { pass: false, error: 'The three promenade NPCs did not spawn' };
    const { trigger, contact, safe } = q.getPortIncidentForQa();
    const distance = (a, b) => Math.hypot(...a.map((value, index) => value - b[index]));
    const periods = [
      { name: 'morning', time: 10, goals: ['north', 'stall', 'south'] },
      { name: 'evening', time: 16.45, goals: ['lookout', 'stall', 'north'] },
      { name: 'night', time: 21.3, goals: ['south', 'lookout', 'north'] },
    ];
    const samples = [];
    for (const period of periods) {
      const records = residents.map(id => ({
        id, start: q.getNpcById(id).pos, maxTravel: 0,
        minClearance: Infinity, maxSupportGap: 0, supports: new Set(),
      }));
      for (let i = 0; i < 36; i++) {
        q.setWorldTimeForQa(period.time);
        q.stepDeterministicForQa(30);
        for (const record of records) {
          const npc = q.getNpcById(record.id);
          const support = q.getSupportForQa(npc.pos);
          record.supports.add(support.id);
          record.maxTravel = Math.max(record.maxTravel, distance(npc.pos, record.start));
          record.maxSupportGap = Math.max(record.maxSupportGap, distance(npc.pos, support.position));
          record.minClearance = Math.min(record.minClearance, ...[trigger, contact, safe].map(
            marker => distance(npc.pos, marker)));
        }
      }
      const final = records.map((record, index) => ({
        ...record, supports: [...record.supports], npc: q.getNpcById(record.id),
        expectedGoal: `pue_promenade_${period.goals[index]}`,
      }));
      samples.push({ period: period.name, worldHour: period.time, final });
    }
    const pass = samples.every(({ final }) => final.every(record =>
      record.maxSupportGap < 0.22 && record.minClearance > 8 &&
      record.supports.every(id => id?.startsWith('puerto_delta_b_')) &&
      record.npc.currentNodeId === record.expectedGoal &&
      record.npc.goalNodeId === record.expectedGoal && record.npc.simTier === 'detailed'
    )) && residents.every(id => samples.some(({ final }) =>
      final.some(record => record.id === id && record.maxTravel > 3)
    ));
    return { pass, samples };
  });
}

try {
  const keyboard = await open();
  report.cases.keyboard = await keyboardQuest(keyboard);
  await keyboard.close();
  const gamepad = await open();
  report.cases.gamepad = await gamepadAcceptance(gamepad);
  await gamepad.close();
  const promenade = await open();
  report.cases.promenade = await promenadeRoutines(promenade);
  await promenade.close();
} catch (error) {
  report.error = error.message;
} finally {
  await browser.close();
  fs.writeFileSync(`${out}/results.json`, `${JSON.stringify(report, null, 2)}\n`);
}

for (const [name, result] of Object.entries(report.cases)) {
  console.log(`${result.pass ? 'PASS' : 'FAIL'} ${name}${result.error ? `: ${result.stage}: ${result.error}` : ''}`);
}
assert(!report.error && !report.pageErrors.length && Object.keys(report.cases).length === 3 &&
  Object.values(report.cases).every(result => result.pass), `See ${out}/results.json`);
