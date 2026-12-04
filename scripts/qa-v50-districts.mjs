import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import * as THREE from 'three';

const compiled = await build({
  stdin: { contents: `export { buildWorld } from './src/world/worldBuilder';
    export { buildCityDistricts } from './src/world/cityDistricts';
    export { CENTRAL_LOW_BLOCKS, CENTRAL_SIDE_STREETS } from './src/world/centralSideStreets';
    export { CollisionWorld } from './src/world/collision';
    export { DestructibleSystem, GLASS_FRAGMENTS_PER_BREACH } from './src/world/destructibles';
    export { RegionManager } from './src/world/regionManager';
    export { VehicleSystem } from './src/gameplay/vehicles';
    export { NpcSystem } from './src/gameplay/npcSystem';
    export { EnemySystem } from './src/gameplay/enemies';
    export { PLANET_RADIUS, getPlanetElevation, placeOnSphere } from './src/world/planet';`,
    resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
const { buildWorld, buildCityDistricts, CollisionWorld, DestructibleSystem, GLASS_FRAGMENTS_PER_BREACH, RegionManager, VehicleSystem, NpcSystem, EnemySystem,
  PLANET_RADIUS, getPlanetElevation, placeOnSphere } = mod.exports;

// Canvas pixels are covered by browser captures. The geometry suite needs only drawing dimensions.
const gradient = { addColorStop() {} };
const context = new Proxy({}, { get: (_target, field) =>
  field === 'createImageData' ? (w,h)=>({data:new Uint8ClampedArray(w*h*4)}) :
  field === 'createLinearGradient' || field === 'createRadialGradient' ? () => gradient : () => {} });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
function makeScenario() {
  const scene = new THREE.Scene();
  const collision = new CollisionWorld();
  const vfx = { emitDustBurst() {} };
  const destructibles = new DestructibleSystem(scene, collision, vfx);
  const regions = new RegionManager(scene, collision, destructibles);
  return { scene, collision, vfx, destructibles, regions };
}
let { scene, collision, destructibles, regions } = makeScenario();
const districts = buildCityDistricts(regions, destructibles);
const structures = destructibles.getCityDestructionSnapshot().structures;
const report = { districts: [], roofContacts: [], pavers: [], avenues: [], newStructures: [], cargo: [] };
assert.deepEqual(districts.map(district => district.regionId),
  ['central', 'forja_sur', 'bazar_alba', 'puerto_delta']);

const cast = new THREE.Raycaster();
function fromBox(box, x, y, z) {
  return new THREE.Vector3(x, y, z).applyQuaternion(box.quat).add(box.origin);
}

for (const record of districts) {
  const region = regions.getRegion(record.regionId);
  report.districts.push({ name: record.name, kind: record.kind, drawCalls: record.drawCalls,
    colliders: record.colliders.length, paving: record.paving.length });
  regions.updateStreaming(region.def.frame.origin, new THREE.Vector3());
  scene.updateMatrixWorld(true);
  const localStructures = structures.filter(structure => structure.regionId === record.regionId);
  const destructionBudget = localStructures.reduce((sum, structure) => sum + 2 * structure.members.length + 7, 0);
  assert(region.loaded && record.drawCalls < 20 + destructionBudget);

  for (const landmark of record.landmarks) {
    const roof = new THREE.Vector3(...landmark.roof);
    const up = roof.clone().normalize();
    const start = roof.clone().addScaledVector(up, 8);
    cast.set(start, up.clone().negate());
    const visible = cast.intersectObject(region.group, true)[0];
    assert(visible, 'La azotea no tiene geometría');
    const support = collision.getSupportBelow(roof.clone().addScaledVector(up, .2), up, .2, .35);
    const landing = collision.sweepMove(start, up.clone().multiplyScalar(-12), .42, 1.8);
    const wallId = landmark.wallColliderId ?? landmark.colliderId;
    const box = collision.getBoxById(wallId);
    assert(box, `Falta el colisionador activo ${wallId}`);
    // The sweep starts at the feet. Place a pedestrian below the lintel when probing a doorway.
    const feetY = landmark.wallColliderId ? box.minY + .12 : 0;
    const side = fromBox(box, 0, feetY, box.maxZ + 10);
    const through = fromBox(box, 0, feetY, box.minZ - 4).sub(side);
    const blocked = collision.sweepMove(side, through, .42, 1.8, undefined, false);
    const data = { name: landmark.name, heightM: landmark.height, id: landmark.colliderId,
      supportId: support.colliderId, visibleGapM: roof.distanceTo(visible.point),
      supportGapM: roof.distanceTo(support.point), landingGapM: roof.distanceTo(landing.position),
      landingCollider: landing.hitColliderId, sideCollider: blocked.firstSolid?.colliderId ?? null };
    report.roofContacts.push(data);
    assert.equal(data.supportId, data.id, landmark.name);
    assert(data.visibleGapM < .045 && data.supportGapM < .01 && data.landingGapM < .1, JSON.stringify(data));
    assert(blocked.hitSolid && data.sideCollider === wallId, JSON.stringify(data));
  }

  for (const id of record.paving) {
    const box = region.staticColliders.find(c => c.id === id);
    let minClearanceM = Infinity;
    let maxClearanceM = -Infinity;
    let maxSupportGapM = 0;
    for (const xFrac of [-.98, -.5, 0, .5, .98]) for (const zFrac of [-.98, -.5, 0, .5, .98]) {
      const visible = fromBox(box, box.maxX * xFrac, box.maxY, box.maxZ * zFrac);
      const up = visible.clone().normalize();
      const support = collision.getSupportBelow(visible.clone().addScaledVector(up, .16), up, .04, .17);
      const clearance = visible.length() - PLANET_RADIUS - getPlanetElevation(up);
      minClearanceM = Math.min(minClearanceM, clearance);
      maxClearanceM = Math.max(maxClearanceM, clearance);
      maxSupportGapM = Math.max(maxSupportGapM, support.point.distanceTo(visible));
    }
    const result = { id, minClearanceM, maxClearanceM, maxSupportGapM };
    report.pavers.push(result);
    assert(minClearanceM >= .005 && maxSupportGapM <= .08, JSON.stringify(result));
  }

  // Sample the avenue approach from the built parcels without intersecting a new lot.
  const [x, z] = record.focus;
  for (let delta = -42; delta <= 42; delta += 1) {
    const sample = new THREE.Vector3();
    placeOnSphere(region.def.frame, x, 1, z + delta, sample);
    const result = collision.sweepMove(sample, new THREE.Vector3(), .42, 1.8);
    assert(!result.hitSolid, `Lote bloqueando el eje de ${record.name}`);
  }
  report.avenues.push({ regionId: record.regionId, clearSamples: 85 });
}

assert.equal(report.roofContacts.filter(x => x.heightM >= 100).length, 5);

// Use the full city for damage and traversal, including its existing roads and props.
const fullWorld = makeScenario();
({ scene, collision, destructibles, regions } = fullWorld);
const vehicles = new VehicleSystem(scene, collision, fullWorld.vfx, destructibles);
const npcs = new NpcSystem(scene, collision, vehicles, destructibles);
const enemies = new EnemySystem(scene, collision, destructibles, fullWorld.vfx);
const fullWorldRefs = buildWorld(regions, collision, destructibles, vehicles, npcs, enemies);
const { interiors } = fullWorldRefs;
destructibles.batchShellPanels();

const stationary = new THREE.Vector3();
const snapshot = id => destructibles.getCityDestructionSnapshot().structures.find(structure => structure.id === id);
const centralFrame = regions.getRegion('central').def.frame;
regions.updateStreaming(centralFrame.origin, stationary);
const {CENTRAL_LOW_BLOCKS, CENTRAL_SIDE_STREETS} = mod.exports;
let sideStreetChecks=0, lotChecks=0, highwayChecks=0;
for (const street of CENTRAL_SIDE_STREETS) {
  const across=street.x1-street.x0 > street.z1-street.z0;
  const length=across ? street.x1-street.x0 : street.z1-street.z0;
  for(let offset=.6; offset<length; offset+=.65) for (const lane of [-2.6,0,2.6]) {
    const x=across ? street.x0+offset : (street.x0+street.x1)/2+lane;
    const z=across ? (street.z0+street.z1)/2+lane : street.z0+offset;
    const point=new THREE.Vector3();placeOnSphere(centralFrame,x,1,z,point);
    const normal=point.clone().normalize(), support=collision.getSupportBelow(point,normal,.08,1);
    assert(support.colliderId && support.surface==='asphalt', 'Calle sin asfalto '+JSON.stringify({street:street.name,x,z,support}));
    const foot=support.point.clone().addScaledVector(normal,.065);
    const travel=collision.sweepMove(foot, stationary,.37,1.75);
    assert(!travel.hitSolid, 'Calle ocupada '+JSON.stringify({street:street.name,x,z,collider:travel.firstSolid?.colliderId}));
    sideStreetChecks++;
  }
}
for(const [name,x,z,width,depth] of CENTRAL_LOW_BLOCKS) {
  const ownPrefix='col_central_barrio_'+name+'_';
  const ownIds=new Set();
  for(const item of destructibles.items.values()) {
    if (!item.colliderId.startsWith(ownPrefix)) continue;
    ownIds.add(item.colliderId);
    for(const suffix of ['_balcony_0','_balcony_1','_balcony_2','_balcony_3','_canopy_0','_plant_0']) ownIds.add(item.colliderId+suffix);
  }
  for (let u=-width/2;u<=width/2;u+=1.65) for (let v=-depth/2;v<=depth/2;v+=1.65) {
    const spot=new THREE.Vector3();
    placeOnSphere(centralFrame,x+u,1.1,z+v,spot);
    const hit=collision.sweepMove(spot,stationary,.3,1.6,ownIds);
    assert(!hit.hitSolid, 'Solape con otro edificio '+JSON.stringify({name,x:x+u,z:z+v,collider:hit.firstSolid?.colliderId}));
    lotChecks++;
  }
  for(const road of fullWorldRefs.highways) for(const station of road.stations) {
    if (station.center.dot(centralFrame.up)<PLANET_RADIUS*.9) continue;
    for (const edge of [station.left,station.center,station.right]) {
      const px=PLANET_RADIUS*edge.dot(centralFrame.right)/edge.dot(centralFrame.up);
      const pz=PLANET_RADIUS*edge.dot(centralFrame.forward)/edge.dot(centralFrame.up);
      assert(Math.abs(px-x)>width/2+1 || Math.abs(pz-z)>depth/2+1,'Parcela sobre la carretera '+road.id);
      highwayChecks++;
    }
  }
}
report.sideStreets={streets:CENTRAL_SIDE_STREETS.length,lots:CENTRAL_LOW_BLOCKS.length,sideStreetChecks,lotChecks,highwayChecks};
// A flying hero can stand on a balcony. Its collider must disappear with the particular wall panel.
const balconyPanel = 'central_pasaje_libreria_left_1_0';
const slabId = 'col_' + balconyPanel + '_balcony_0';
const railId = 'col_' + balconyPanel + '_balcony_1';
const slab = collision.getBoxById(slabId);
assert(slab && collision.getBoxById(railId), 'Falta el balcón de la librería');
const vertical = new THREE.Vector3(0,1,0).applyQuaternion(slab.quat);
const feet = slab.origin.clone().addScaledVector(vertical,slab.maxY + .09);
assert.equal(collision.getSupportBelow(feet,vertical,.15,.16).colliderId,slabId);
const railing = collision.getBoxById(railId);
const balconyDamage = destructibles.applyImpactDamage({ source:'player', pos:railing.origin, dir:vertical, radius:.3,
  force:150, speed:72, attackId:'balcony-regression' }, railId);
assert.equal(balconyDamage,1);
assert(destructibles.items.get(balconyPanel).broken);
assert(!collision.getBoxById(slabId) && !collision.getBoxById(railId));
destructibles.applySavedState([balconyPanel],[]);
assert(!collision.getBoxById(slabId));
destructibles.restoreAll();
assert(collision.getBoxById(slabId));
regions.updateStreaming(regions.getRegion('bazar_alba').def.frame.origin,stationary);
assert(!collision.getBoxById(slabId));
regions.updateStreaming(centralFrame.origin, stationary);
assert(collision.getBoxById(slabId));
report.balcony = {panel:balconyPanel, landing:slabId, impact:balconyDamage, saved:true, restored:true, streamed:true};
report.expansionBreaches = [];
for(const area of fullWorldRefs.urbanExpansion.filter(area=>area.regionId!=='central')) {
  regions.updateStreaming(regions.getRegion(area.regionId).def.frame.origin,stationary);
  const lot=area.buildings.find(b=>b.roof.colliderId.startsWith('col_'+area.regionId+'_manzana_'));
  assert(lot,'Falta la parcela de fachada rompible en '+area.regionId);
  const panel=destructibles.items.get(lot.id+'_front_0_0');
  const neighbor=destructibles.items.get(lot.id+'_front_0_1');
  const up=new THREE.Vector3(0,1,0).applyQuaternion(panel.baseQuat);
  const inward=new THREE.Vector3(0,0,1).applyQuaternion(panel.baseQuat);
  const foot=panel.position.clone().addScaledVector(up,3.5+.12-panel.halfExtents.y).addScaledVector(inward,-2.0);
  const delta=inward.clone().multiplyScalar(5);
  const roofPoint=new THREE.Vector3(...lot.roof.position), roofUp=roofPoint.clone().normalize();
  const roof=collision.getSupportBelow(roofPoint.clone().addScaledVector(roofUp,.12),roofUp,.2,.25);
  assert.equal(roof.colliderId,lot.roof.colliderId,'La azotea declarada debe ser transitable');
  const before=collision.sweepMove(foot,delta,.38,1.8);
  assert.equal(before.firstSolid?.colliderId,panel.colliderId,'El exterior debe bloquear antes del impacto');
  const fragments=new Set();
  const force={source:'player',pos:before.firstSolid.point,dir:inward,radius:.35,force:160,speed:70,attackId:'test_'+lot.id};
  assert.equal(destructibles.applyImpactDamage(force,panel.colliderId,fragments),1);
  const after=collision.sweepMove(foot,delta,.38,1.8,fragments);
  const through=after.position.distanceTo(foot);
  assert(!after.hitSolid && through>4.9,'Quedó un volumen dentro de la brecha de '+lot.id);
  assert(!neighbor.broken && collision.getBoxById(neighbor.colliderId));
  assert.equal(destructibles.getShellPanelForQa(neighbor.id)?.rendered,true);
  destructibles.applySavedState([panel.id],[]);
  assert(!collision.getBoxById(panel.colliderId) && collision.getBoxById(neighbor.colliderId));
  destructibles.restoreAll();
  assert.equal(collision.sweepMove(foot,delta,.38,1.8).firstSolid?.colliderId,panel.colliderId);
  report.expansionBreaches.push({region:area.regionId,lot:lot.id,roof:roof.colliderId,
    blockedBefore:panel.colliderId,throughMeters:through,neighbor:neighbor.id,saved:true,restored:true});
}
assert.equal(report.expansionBreaches.length,4);
regions.updateStreaming(centralFrame.origin,stationary);
report.towerPassages = [];
for (const tower of districts[0].landmarks) {
  const front = Array.from(destructibles.items.values()).find(item =>
    item.id.endsWith(`_${tower.id}_tier_1_front_1_1`));
  assert(front, tower.name);
  const back = destructibles.items.get(front.id.replace('_front_', '_back_'));
  const direction = back.position.clone().sub(front.position).normalize();
  const start = front.position.clone().addScaledVector(direction, -2);
  const travel = back.position.clone().sub(start).addScaledVector(direction, 2);
  const traverse = () => {
    interiors.update(start);
    return collision.sweepMove(start, travel, .48, 1.8, undefined, false);
  };
  const paneRay = new THREE.Raycaster(start, direction, 0, travel.length());
  const glazedMeshes = [];
  scene.traverse(object => {
    if (object.isInstancedMesh && object.name.startsWith(`central/${front.cityStructureId}/`)) glazedMeshes.push(object);
  });
  assert.equal(glazedMeshes.length, 1);
  scene.updateMatrixWorld(true);
  assert(paneRay.intersectObjects(glazedMeshes).length > 0);
  const chips = scene.getObjectByName('Esquirlas de impacto');
  assert(chips.isInstancedMesh);
  const fragmentBursts = [];
  for (const item of [front, back]) {
    assert.equal(traverse().firstSolid?.colliderId, item.colliderId, tower.name);
    const hits = destructibles.applyImpactDamage({ source: 'player', pos: item.position, dir: direction,
      speed: 100, force: 180, radius: .75, attackId: `traverse_${item.id}` }, item.colliderId);
    assert.equal(hits, 1);
    assert.equal(destructibles.getShellPanelForQa(item.id).rendered, false);
    destructibles.update(1 / 60);
    const before = fragmentBursts.at(-1)?.total ?? 0;
    const expected = Math.min(GLASS_FRAGMENTS_PER_BREACH, chips.instanceMatrix.count - before);
    assert(expected > 0, 'El lote debe tener capacidad para ambas perforaciones');
    assert.equal(chips.count - before, expected, `Ráfaga de ${item.id}`);
    fragmentBursts.push({panel:item.id, emitted:expected, total:chips.count});
  }
  assert.equal(paneRay.intersectObjects(glazedMeshes).length, 0, tower.name);
  assert.equal(traverse().hitSolid, false, tower.name);
  assert(interiors.snapshot().visible.includes(`interior_${tower.id}_tier_1_1`), tower.name);
  assert(interiors.snapshot().colliders > 0);
  assert.equal(glazedMeshes[0].children.find(child => child.name === 'Vidrio en los bordes de la brecha')?.count, 2);
  const throughM = travel.length();
  assert(throughM > 15);
  const saved = destructibles.getBrokenIds();
  assert.deepEqual(new Set(saved), new Set([front.id, back.id]));
  regions.updateStreaming(centralFrame.origin.clone().negate(), stationary);
  interiors.update(centralFrame.origin.clone().negate());
  assert.equal(interiors.snapshot().colliders, 0);
  assert.equal(destructibles.getShellPanelForQa(front.id).loaded, false);
  regions.updateStreaming(centralFrame.origin, stationary);
  destructibles.applySavedState(saved, []);
  assert.equal(traverse().hitSolid, false);
  destructibles.restoreZone('central');
  assert.equal(traverse().firstSolid?.colliderId, front.colliderId);
  assert.equal(destructibles.getShellPanelForQa(front.id).rendered, true);
  assert(!chips.visible);
  report.towerPassages.push({ tower: tower.name, throughM, entry: front.id, exit: back.id, fragmentBursts, reloadAndRestore: true });
}
let centralApproachSamples = 0;
for (const x of [-8, 0, 8]) for (let z = -196; z <= -162; z += .5) {
  const point = new THREE.Vector3();
  placeOnSphere(centralFrame, x, 1, z, point);
  const probe = collision.sweepMove(point, stationary, .65, 1.9);
  assert(!probe.hitSolid, `Acceso a Central bloqueado en ${x}, ${z}: ${probe.firstSolid?.colliderId}`);
  centralApproachSamples++;
}
report.centralApproachSamples = centralApproachSamples;

const albaFrame = regions.getRegion('bazar_alba').def.frame;
regions.updateStreaming(albaFrame.origin, stationary);
for (let z = -38; z <= -12; z += .4) {
  const point = new THREE.Vector3();
  placeOnSphere(albaFrame, 74.5, .28, z, point);
  const probe = collision.sweepMove(point, stationary, .42, 1.8);
  assert(!probe.hitSolid, `Soportales del Alba bloqueados en ${z}: ${probe.firstSolid?.colliderId}`);
}
report.azaharLaneM = 26;
const publicMembers = [
  { id: 'v52_azahar', supportCount: 10 },
  { id: 'v52_patios', supportCount: 4, exitDistance: 17 },
  { id: 'v52_almacen_oeste', supportCount: 4, exitDistance: 24 },
  { id: 'v52_umbral', supportCount: 4, exitDistance: 20 },
  { id: 'v52_trazado', supportCount: 4, exitDistance: 21 },
];

for (const { id, supportCount, exitDistance } of publicMembers) {
  const initial = snapshot(id);
  assert(initial, `Falta estructura ${id}`);
  const { regionId } = initial;
  regions.updateStreaming(regions.getRegion(regionId).def.frame.origin, stationary);
  const standing = snapshot(id);
  assert.equal(standing.supports.length, supportCount);
  assert(standing.supports.every(support => support.hasCollider && !support.broken));
  assert.deepEqual(standing.activeStructuralColliders, standing.structuralColliders);

  let gateTravelM = null, exitTravelM = null;
  if (exitDistance !== undefined) {
    const panel = destructibles.items.get(`${id}_panel`);
    const box = collision.getBoxById(panel.colliderId);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(panel.baseQuat);
    const inward = new THREE.Vector3(0, 0, -1).applyQuaternion(panel.baseQuat);
    const from = fromBox(box, 0, box.minY + .07, box.maxZ + 1.4);
    const march = (from, steps, ignoreIds) => {
      let position = from.clone();
      for (let i = 0; i < steps; i++) {
        const result = collision.sweepMove(position, inward.clone().multiplyScalar(.35), .42, 1.8, ignoreIds);
        if (result.hitSolid) break;
        position = result.position;
      }
      return position.sub(from).dot(inward);
    };
    assert(march(from, 12) < 1.4, `El acceso ${id} no bloquea cerrado`);
    assert.equal(destructibles.applyImpactDamage({
      source: 'player', pos: panel.position, dir: inward, radius: .6, force: 140, speed: 65, attackId: `v52_gate_${id}`,
    }, panel.colliderId), 1);
    assert.equal(collision.getBoxById(panel.colliderId), undefined);
    const newDebris = new Set(destructibles.sharedProps.filter(prop => prop.kind === 'debris').map(prop => prop.colliderId));
    gateTravelM = march(from, 14, newDebris);
    exitTravelM = march(from, Math.ceil(exitDistance / .35), newDebris);
    assert(gateTravelM > 3.8 && exitTravelM > exitDistance - 1,
      JSON.stringify({ id, gateTravelM, exitTravelM, up: up.toArray() }));
  }

  const first = standing.supports[0], second = standing.supports[1];
  const damageSupport = support => {
    const item = destructibles.items.get(support.id);
    return destructibles.applyImpactDamage({
      source: 'player', pos: item.position, dir: new THREE.Vector3(...support.front),
      radius: .6, force: 140, speed: 65, attackId: `v52_pier_${support.id}`,
    }, item.colliderId);
  };
  assert.equal(damageSupport(first), 1);
  assert.equal(snapshot(id).collapsed, false);
  assert.equal(damageSupport(second), 1);
  assert.equal(snapshot(id).collapsed, true);
  const initialFalling = new THREE.Vector3(...snapshot(id).activeFallingColliders[0].position);
  for (let i = 0; i < 18; i++) destructibles.update(1 / 60);
  const falling = snapshot(id);
  const displacedM = initialFalling.distanceTo(new THREE.Vector3(...falling.activeFallingColliders[0].position));
  assert(falling.factor > 0 && falling.factor < 1 && displacedM > .15);
  for (let i = 0; i < 100; i++) destructibles.update(1 / 60);
  const failed = snapshot(id);
  assert(failed.factor === 1 && failed.rubbleActive && failed.activeStructuralColliders.length === 0);
  const savedBroken = destructibles.getBrokenIds();
  const savedCollapses = destructibles.getCollapsedBuildingIds();
  const unrelatedRegion = regionId === 'bazar_alba' ? 'puerto_delta' : 'bazar_alba';
  regions.updateStreaming(regions.getRegion(unrelatedRegion).def.frame.origin, stationary);
  assert(!snapshot(id).rubbleActive);
  regions.updateStreaming(regions.getRegion(regionId).def.frame.origin, stationary);
  assert(snapshot(id).rubbleActive);
  destructibles.restoreZone(regionId);
  const restored = snapshot(id);
  assert(!restored.collapsed && !restored.rubbleActive &&
    restored.supports.every(support => support.hasCollider && !support.broken));
  destructibles.applySavedState(savedBroken, savedCollapses);
  assert(snapshot(id).collapsed && snapshot(id).rubbleActive);
  destructibles.restoreZone(regionId);
  assert(exitDistance === undefined || collision.getBoxById(`col_${id}_panel`));
  report.newStructures.push({ id, regionId, supportCount, gateTravelM, exitTravelM, displacedM,
    blockingGate: exitDistance !== undefined, reloadAndRestore: true });
}

const newCargo = destructibles.sharedProps.filter(prop => prop.id.startsWith('v52_city_'));
assert.equal(newCargo.length, 4);
for (const prop of newCargo) {
  regions.updateStreaming(regions.getRegion(prop.cityId).def.frame.origin, stationary);
  const original = prop.position.clone();
  assert(collision.getBoxById(prop.colliderId));
  const direction = new THREE.Vector3(0, 1, 0).cross(prop.position).normalize();
  assert(destructibles.applyPushToProp(prop.colliderId, direction, 14));
  const impulseMps = prop.velocity.length();
  for (let i = 0; i < 4; i++) destructibles.update(1 / 60);
  const displacementM = original.distanceTo(prop.position);
  assert(impulseMps > 4 && displacementM > .12, `${prop.id} no se desplazó`);
  destructibles.restoreZone(prop.cityId);
  assert(original.equals(prop.position) && prop.asleep && collision.getBoxById(prop.colliderId));
  report.cargo.push({ id: prop.id, impulseMps, displacementM, restored: true });
}
assert.equal(Array.from(destructibles.items.keys()).filter(id => id.startsWith('v52_city_')).length, 2);

fs.mkdirSync('output/v52', { recursive: true });
fs.writeFileSync('output/v52/city-districts.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify({ districts: report.districts, roofs: report.roofContacts.length,
  newStructures: report.newStructures,
  azaharLaneM: report.azaharLaneM, centralApproachSamples: report.centralApproachSamples, cargo: report.cargo,
  maxRoofSupportErrorM: Math.max(...report.roofContacts.map(x => x.supportGapM)),
  maxLandingErrorM: Math.max(...report.roofContacts.map(x => x.landingGapM)),
  pavementSamples: report.pavers.length * 25,
  minPavementClearanceM: Math.min(...report.pavers.map(x => x.minClearanceM)) }));

if (process.argv.includes('--browser')) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  const output = 'output/v51/district-streets';
  const errors = [];
  const traversals = [];
  const screenshotStyle = '#ui-root, #fx-canvas, #ui, #hud-root {visibility:hidden!important}';
  fs.mkdirSync(output, { recursive:true });
  try {
    for (const [version, port] of [['v49',4177], ['v51',4181]]) {
      const page = await browser.newPage({ viewport:{width:1440,height:900} });
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => window.__IMPACT_DEMO__?.getBahiaPilot().status === 'ready');
      const route = await page.evaluate(() => {
        const game = window.__IMPACT_DEMO__;
        game.startSandbox();
        game.toggleMap(true);
        game.teleportToRegion('central', 0, .27, -153);
        game.stepDeterministicForQa(10);
        const start = game.getState();
        game.pressActionForQa('moveForward', true);
        const path = [];
        for (let step = 0; step < 16; step++) {
          game.stepDeterministicForQa(60);
          const sample = game.getState();
          path.push({pos:sample.pos, grounded:sample.isGrounded, road:game.getSupportForQa(sample.pos).id});
        }
        game.pressActionForQa('moveForward', false);
        const end = game.getState();
        return { displacementM:Math.hypot(...end.pos.map((v,i) => v - start.pos[i])),
          start:start.pos, end:end.pos, path };
      });
      traversals.push({ version, ...route });
      await page.screenshot({path:output+'/'+version+'-avenue-walk.png',style:screenshotStyle});

      if (version === 'v51') {
        const gallery = await page.evaluate(() => {
          const game = window.__IMPACT_DEMO__;
          game.teleportToRegion('bazar_alba', 74.5, .25, -39);
          game.stepDeterministicForQa(12);
          const start = game.getState().pos;
          game.pressActionForQa('moveForward', true);
          game.stepDeterministicForQa(405);
          game.pressActionForQa('moveForward', false);
          const end = game.getState();
          return {displacementM:Math.hypot(...end.pos.map((p,i) => p-start[i])), grounded:end.isGrounded};
        });
        traversals.push({version, district:'bazar_alba', ...gallery});
        await page.screenshot({path:output+'/v51-alba-through-gallery.png',style:screenshotStyle});
        await page.evaluate(() => {
          const game = window.__IMPACT_DEMO__;
          game.teleportToRegion('forja_sur', 60, .35, -74);
          const original = navigator.getGamepads;
          try {
            const pad = {connected:true, axes:[0,0,1,0], buttons:[]};
            Object.defineProperty(navigator, 'getGamepads', {configurable:true, value:()=>[pad]});
            for (let i = 0; i < 102; i++) game.processGamepadForQa(1/60);
          } finally {
            Object.defineProperty(navigator, 'getGamepads', {configurable:true, value:original});
          }
          game.setCameraPitchForQa(.09);
          game.setWorldTimeForQa(14);
          for (let i = 0; i < 18; i++) game.stepDeterministicForQa(1);
        });
        await page.screenshot({path:output+'/v51-forja-avenue.png',style:screenshotStyle});
      }
      await page.close();
    }
    assert(traversals[0].displacementM < 34, 'La reproducción V49 requiere el bloqueo original');
    assert(traversals[1].displacementM > 75, 'El héroe V51 no completa el cruce de la Torre Norte');
    assert(traversals[1].path.every(sample => sample.grounded && sample.road?.startsWith('central_b_')));
    assert(traversals[2].grounded && traversals[2].displacementM >= 24, 'El corredor del Alba no se puede recorrer');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(traversals.map(({version,district,displacementM}) => ({version,district,displacementM}))));
  } finally {
    await browser.close();
    fs.writeFileSync(output+'/traversals.json', JSON.stringify({traversals,errors},null,2));
  }
}
