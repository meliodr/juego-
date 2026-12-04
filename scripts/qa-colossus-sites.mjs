import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import * as T from 'three';

const modules = ['world/worldBuilder','world/collision','world/destructibles','world/regionManager','world/planet',
  'gameplay/vehicles','gameplay/npcSystem','gameplay/enemies','gameplay/cityColossi','gameplay/persistence'];
const bundle = await build({ stdin: {contents: modules.map(name => "export * from './src/" + name + "';").join('\n'),
  resolveDir:process.cwd()}, bundle:true, platform:'node', format:'cjs', external:['three'], write:false });
const compiled = {exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
const { CityColossi, EnemySystem, NpcSystem, VehicleSystem, RegionManager, DestructibleSystem, CollisionWorld,
  buildWorld, getPlanetElevation, PLANET_RADIUS, writeSaveGame, readSaveGame } = compiled.exports;
const gradient = {addColorStop(){}};
const context = new Proxy({}, {get:(_,key) => key === 'createImageData'
  ? (w,h)=>({data:new Uint8ClampedArray(w*h*4)}) : String(key).includes('Gradient') ? () => gradient : () => {}});
globalThis.document = {createElement: () => ({getContext: () => context})};
const storage = new Map();
globalThis.localStorage = {setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k) ?? null};

const scene = new T.Scene(), physics = new CollisionWorld();
const vfx = {emitDustBurst(){},spawnShockwave(){}};
const props = new DestructibleSystem(scene,physics,vfx), regions = new RegionManager(scene,physics,props);
const cars = new VehicleSystem(scene,physics,vfx,props), people = new NpcSystem(scene,physics,cars,props);
const enemies = new EnemySystem(scene,physics,props,vfx);
buildWorld(regions,physics,props,cars,people,enemies);
const encounters = new CityColossi(enemies,props), outcome = [];
assert.deepEqual(encounters.sites.map(s=>s.city).sort(), ['altos_de_lumbre','central','costa_ambar','forja_sur','nova_austral','vertice_norte']);
const nodes = [...cars.roadNodes.values()], scratch = new T.Vector3();
for (const [index,site] of encounters.sites.entries()) {
  regions.updateStreaming(site.entry,new T.Vector3());
  encounters.approach(site.spawn,true,site.city);
  assert(!site.unit, 'La reserva debe impedir que aparezca el coloso en '+site.city);
  encounters.approach(site.entry,true,site.city === 'central' ? 'costa_ambar' : 'central');
  const unit = encounters.nearby(site.entry);
  assert.equal(unit?.id,site.id, 'No se descubrió al acercarse a '+site.city);
  enemies.update(1/60,index,site.entry,false);
  scene.updateMatrixWorld(true);
  const up = site.entry.clone().normalize(), eye = site.entry.clone().addScaledVector(up,1.6);
  const rockDistance = Math.min(...site.rocks.map(r=>r.position.distanceTo(site.entry.clone().add(up))));
  assert(rockDistance<3 && site.rocks.length===6 && site.rocks.every(r=>r.kind==='boulder' && !r.broken && r.mesh.visible));
  const hitParts = [];
  for (const part of ['body','leftArm','rightArm']) {
    const aim = enemies.colossusAimPoint(unit,part);
    const dir = aim.clone().sub(eye).normalize();
    const sight = physics.raycastSolid(eye,aim);
    const hit = enemies.raycastColossus(eye,dir,Math.min(150,sight.distance+.01));
    assert.equal(hit?.part,part,site.city+' '+part+' obstruido por '+sight.colliderId);
    assert.equal(hit.enemy.id,site.id);
    hitParts.push(part);
  }
  const paths = nodes.filter(n=>n.cityId===site.city).flatMap(n=>n.nextIds.map(id=>new T.Line3(n.pos,cars.roadNodes.get(id).pos)));
  assert(paths.length>0,site.city+' sin tráfico cargado');
  let trafficGap = Infinity, lowest = Infinity, highest = -Infinity;
  for(let i=0;i<=10;i++) {
    const p = site.entry.clone().lerp(site.spawn,i/10);
    const elevation = getPlanetElevation(p.clone().normalize());
    lowest = Math.min(lowest,elevation); highest = Math.max(highest,elevation);
    for(const path of paths) trafficGap=Math.min(trafficGap,path.closestPointToPoint(p,true,scratch).distanceTo(p));
  }
  assert(trafficGap>10,site.city+' invade un recorrido de tráfico: '+trafficGap);
  if(site.variant) {
    assert(lowest>0 && highest-lowest<8,site.city+' requiere una explanada seca: '+[lowest,highest]);
    assert(unit.colossus.materials.some(m=>m.color.getHex()===[...site.variant.colors.values()][0]));
    assert.equal(unit.coreMat.emissive.getHex(),site.variant.glow);
    unit.state='telegraph';
    unit.stateTimer=.8;
    enemies.update(1/60,index,site.entry,false);
    assert.equal(unit.coreMat.emissive.getHex(),0xff483c);
    unit.hitFlashTimer=.15;
    enemies.update(1/60,index,site.entry,false);
    assert.equal(unit.coreMat.emissive.getHex(),0xffffff);
  }
  enemies.restoreColossusHealth(unit,220-index*23,30-index*4,22-index*6);
  outcome.push({city:site.city,id:site.id,name:unit.name,maxHp:unit.maxHp,hitParts,rockDistance,trafficGap,lowest,highest});
}
assert.equal(new Set(outcome.map(s=>s.id)).size,6);
const before = encounters.snapshot();
encounters.suspend('kaiju');
encounters.suspend('siege_mech','altos_de_lumbre');
assert.deepEqual(encounters.snapshot(),before);
assert(encounters.sites.find(s=>s.city==='costa_ambar').unit && encounters.sites.find(s=>s.city==='nova_austral').unit);
const save = {version:3,savedAt:new Date().toISOString(),planetRadiusM:PLANET_RADIUS,
  position:encounters.sites[0].entry.toArray(),heroForward:[0,0,1],worldTimeHours:9,heroId:'H01',speedLevel:1,
  isFlying:false,creativeMode:false,trust:{score:0,rescuesCompleted:0,combatsWon:0},customMarker:null,
  completedActivities:[],brokenDestructibles:[],collapsedBuildings:[],vehicleStates:[],npcStates:[],colossi:before};
assert(writeSaveGame(save));
encounters.restore(readSaveGame().colossi);
for (const site of encounters.sites) encounters.approach(site.spawn,false);
assert.deepEqual(encounters.snapshot(),before);
encounters.restart('kaiju','costa_ambar');
assert.deepEqual(encounters.snapshot().filter(s=>s.city!=='costa_ambar'),before.filter(s=>s.city!=='costa_ambar'));
assert.equal(encounters.snapshot().find(s=>s.city==='costa_ambar').hp,490);
const legacy = before.slice(0,2).map(({city,...rest})=>rest);
assert(writeSaveGame({...save,colossi:legacy}));
encounters.restore(readSaveGame().colossi);
for (const site of encounters.sites) encounters.approach(site.spawn,false);
assert.deepEqual(encounters.snapshot(),before.slice(0,2));
mkdirSync('output',{recursive:true});
writeFileSync('output/qa-colossus-sites.json',JSON.stringify({outcome,afterReload:before,legacy:encounters.snapshot()},null,2)+'\n');
console.log(JSON.stringify(outcome));
