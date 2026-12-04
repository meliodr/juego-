import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import * as THREE from 'three';

const compiled = await build({
  stdin: { contents: `export * from './src/world/urbanExpansion'; export * from './src/world/laserCutBuildings';
    export * from './src/world/destructibles'; export * from './src/world/regionManager'; export * from './src/world/collision';
    export * from './src/world/opticTrace';`, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', external: ['three'], write: false,
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
const { buildUrbanExpansion, LaserCutBuildings, RegionManager, CollisionWorld, DestructibleSystem, OpticTrace } = mod.exports;
const gradient = { addColorStop() {} };
const context = new Proxy({}, { get: (_, key) =>
  key === 'createLinearGradient' || key === 'createRadialGradient' ? () => gradient : () => {} });
globalThis.document = { createElement: () => ({ getContext: () => context }) };
const scene = new THREE.Scene(), collision = new CollisionWorld();
const destructibles = new DestructibleSystem(scene,collision,{emitDustBurst(){}});
const regions = new RegionManager(scene, collision, destructibles);
const cuts = new LaserCutBuildings(regions, collision, destructibles);
const areas = buildUrbanExpansion(regions, destructibles, new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial(), cuts,
  (city,id,x,z,width,depth) => ({id,x,z,width,depth,height:10}));
const targets = cuts.getTargets(), report = [];
const ray = new THREE.Raycaster();
const vec2 = (p, frame) => {
  const radius = frame.origin.length() - frame.baseElev;
  const scale = radius / p.dot(frame.up);
  return [p.dot(frame.right) * scale, p.dot(frame.forward) * scale];
};
function overlaps(box, vertices) {
  const axes = [[1,0],[0,1]];
  for (let i=0;i<4;i++) {
    const [x,z]=vertices[i], [nx,nz]=vertices[(i+1)%4], len=Math.hypot(nx-x,nz-z);
    axes.push([(z-nz)/len,(nx-x)/len]);
  }
  return axes.every(([a,b]) => {
    const c=box.x*a+box.z*b, radius=(Math.abs(a)*box.width+Math.abs(b)*box.depth)/2;
    const entries=vertices.map(([x,z])=>x*a+z*b);
    return Math.min(...entries) < c+radius-.12 && Math.max(...entries) > c-radius+.12;
  });
}
for (const area of areas) {
  const landmark = area.buildings.find(b => b.name);
  assert(landmark, area.regionId + ' sin hito');
  const t = targets.find(lot => lot.id === landmark.id);
  const reg = regions.getRegion(area.regionId);
  const frame = {...reg.def.frame,baseElev:reg.def.baseElev};
  const roads=reg.staticColliders.filter(c=>c.surface==='asphalt' && c.roadTop).map(c=>({
    id:c.id, corners:[c.roadTop[0],c.roadTop[1],c.roadTop[3],c.roadTop[2]].map(p=>vec2(p,frame)),
  }));
  if(area.regionId==='central') {
    roads.push({ id:'avenida',corners:[[-10,-193],[10,-193],[10,193],[-10,193]] });
    for(const z of [-50,50]) roads.push({ id:'transversal',corners:[[-158,z-9],[158,z-9],[158,z+9],[-158,z+9]] });
  }
  const furnishings=reg.staticColliders.filter(c=>c.id.includes('_mobiliario_')).map(c=>{
    const corners=[];
    for(const x of [c.minX,c.maxX]) for(const z of [c.minZ,c.maxZ]) corners.push(vec2(
      new THREE.Vector3(x,c.minY,z).applyQuaternion(c.quat).add(c.origin),frame));
    const xs=corners.map(p=>p[0]),zs=corners.map(p=>p[1]);
    return {id:c.id,x:(Math.min(...xs)+Math.max(...xs))*.5,z:(Math.min(...zs)+Math.max(...zs))*.5,
      width:Math.max(...xs)-Math.min(...xs),depth:Math.max(...zs)-Math.min(...zs)};
  });
  const obstacles=[...area.buildings,...furnishings];
  const blocked = obstacles.flatMap(b=>roads.filter(r=>overlaps(b,r.corners)).map(r=>b.id+'/'+r.id));
  assert.deepEqual(blocked,[],area.regionId+' tiene edificios en el asfalto');
  let approachClearanceM;
  if (area.regionId==='central'||area.regionId==='nova_austral') {
    const [startX,startZ,endX,endZ]=area.regionId==='central'?[178,128,209,78]:[-179,10,-174,-44];
    approachClearanceM=Infinity;
    for(let i=0;i<=80;i++) for(const b of obstacles) {
      const x = startX+(endX-startX)*i/80, z=startZ+(endZ-startZ)*i/80;
      const gap=Math.hypot(Math.max(0,Math.abs(x-b.x)-b.width/2),Math.max(0,Math.abs(z-b.z)-b.depth/2));
      approachClearanceM=Math.min(approachClearanceM,gap);
    }
    assert(approachClearanceM>10, 'Acceso ocupado al encuentro en '+area.regionId);
  }
  regions.updateStreaming(reg.def.frame.origin, new THREE.Vector3());
  let completed;
  for (const extra of [0, 1.4]) {
    const shift = reg.def.frame.up.clone().multiplyScalar(extra);
    const from = new THREE.Vector3(...t.start).add(shift), to = new THREE.Vector3(...t.end).add(shift);
    const eye = new THREE.Vector3(...t.observer).add(shift), struck = new Set();
    for (let i = 0; i <= 20; i++) {
      const endpoint = from.clone().lerp(to, i / 20);
      const hit = collision.raycastSolid(eye, endpoint.clone().sub(eye).multiplyScalar(1.4).add(eye));
      struck.add(hit.colliderId);
      cuts.hit(hit.colliderId, hit.point);
      cuts.update(.1);
      if (cuts.snapshot().length) break;
    }
    const snapshot = cuts.snapshot();
    assert.equal(snapshot[0]?.id, t.id, JSON.stringify({ landmark: landmark.name, struck: [...struck], pending: cuts.getStatus() }));
    cuts.update(2);
    const state = cuts.getStatus().cuts[0];
    assert(state && state.displacement > 2 && state.progress === 1);
    assert.equal(collision.getBoxById(t.colliderId), undefined);
    scene.updateMatrixWorld(true);
    for (const key of ['upper', 'lower']) {
      const point = new THREE.Vector3(...state[key + 'Probe']);
      const up = point.clone().normalize();
      const support = collision.getSupportBelow(point.clone().addScaledVector(up, .12), up, .1, .24);
      assert.equal(support.colliderId, state[key + 'ProbeCollider']);
      const part = scene.getObjectByName((key === 'upper' ? 'Sección superior · ' : 'Base cortada · ') + t.id);
      ray.set(point.clone().addScaledVector(up, .5), up.negate());
      const visible = ray.intersectObject(part, true)[0];
      assert(visible && visible.point.distanceTo(point) < .08, key + ' con superficie visible distinta');
    }
    cuts.restore(snapshot);
    assert.deepEqual(cuts.snapshot(), snapshot);
    const far = reg.def.frame.origin.clone().negate();
    regions.updateStreaming(far, new THREE.Vector3());
    assert(!collision.getBoxById(state.upperCollider));
    regions.updateStreaming(reg.def.frame.origin, new THREE.Vector3());
    assert(collision.getBoxById(state.upperCollider));
    assert.equal(collision.getBoxById(t.colliderId),undefined,'El streaming resucitó la fachada que ya estaba cortada');
    cuts.restoreRegion(area.regionId);
    assert(collision.getBoxById(t.colliderId) && !collision.getBoxById(state.upperCollider));
    if (completed) assert(Math.abs(completed.height - state.height) > .6, 'altura del corte fija');
    completed = state;
  }
  report.push({ regionId: area.regionId, buildings: area.buildings.length, maxHeightM: Math.max(...area.buildings.map(b=>b.height)),
    landmark: landmark.name, upperColliders: completed.upperColliders, lowerColliders: completed.lowerColliders,
    displacementM: completed.displacement, drawCalls: area.drawCalls, streetsSampled:roads.length, furnishings: furnishings.length, approachClearanceM });
}
const adjacent = targets.filter(t=>t.regionId==='central').slice(0,2);
const sampleCuts=adjacent.map(t=>({id:t.id,height:t.height,axis:'z',side:1}));
cuts.restore(sampleCuts);
cuts.restoreBuilding(adjacent[0].id);
assert.deepEqual(cuts.snapshot(),sampleCuts.slice(1),'Restaurar una torre afectó su vecina');
cuts.restore();

// Ordinary lots use the same pressure, collision, streaming and save paths as the playable map.
const physics=[];
const trace=new OpticTrace(collision);
const location=buildings=>new Map(buildings.map(b=>[b.id,b]));
const readStructures=()=>location(destructibles.getCityDestructionSnapshot().structures);
for(const area of areas){
  const frame=regions.getRegion(area.regionId).def.frame;
  const far=frame.origin.clone().negate(), still=new THREE.Vector3();
  const streamBack=()=>regions.updateStreaming(frame.origin,still);
  streamBack();
  const candidates=targets.filter(t=>t.regionId===area.regionId && !area.buildings.find(b=>b.id===t.id)?.name);
  assert(candidates.length>=2,area.regionId+' requiere lotes vecinos');
  const t=candidates[0],before=readStructures().get(t.id);
  const neighbor=candidates.slice(1).sort((a,b)=>new THREE.Vector3(...a.observer).distanceToSquared(new THREE.Vector3(...t.observer))-
    new THREE.Vector3(...b.observer).distanceToSquared(new THREE.Vector3(...t.observer)))[0];
  const neighborHealth=readStructures().get(neighbor.id).health;
  const aim=new THREE.Vector3(...t.start).lerp(new THREE.Vector3(...t.end),.5);
  const eye=aim.clone().lerp(new THREE.Vector3(...t.observer),.23);
  const dir=aim.clone().sub(eye).normalize(),h=trace.cast(eye,dir);
  assert(before.structuralColliders.includes(h.id),JSON.stringify({expected:t.id,nearest:h.id}));
  const originalDistance=h.distance;
  const screenHalf=Math.min(.55,originalDistance*.12);
  const barrier=CollisionWorld.makeOrientedBox({id:'qa_barrier',center:eye.clone().addScaledVector(dir,originalDistance*.4),
    quat:new THREE.Quaternion(),hx:screenHalf,hy:screenHalf,hz:screenHalf,tag:'wall',surface:'metal',isSolid:true});
  collision.addOBB(barrier);
  const blocked=trace.cast(eye,dir);
  assert.equal(blocked.id,barrier.id);
  assert.equal(cuts.hit(blocked.id,blocked.point),false);
  assert.equal(cuts.progress,null,'Cubrir la fachada inició un corte detrás de la pared');
  collision.removeBoxById(barrier.id);

  let pressurePulses=0;
  for(let tick=0;tick<24 && !readStructures().get(t.id).collapsed;tick++){
    const hit=trace.cast(eye,dir);
    assert(before.structuralColliders.includes(hit.id));
    const accepted=cuts.hit(hit.id,hit.point);
    if(!accepted||(!cuts.sweeping && cuts.progress!==null)){
      destructibles.applyImpactDamage({source:'player',pos:hit.point,dir,radius:.85,force:30,speed:35,
        attackId:'fixed_'+area.regionId+'_'+tick},hit.id);
      pressurePulses++;
    }
    cuts.update(.1);
  }
  const start=readStructures().get(t.id);
  assert(start.collapsed && !start.rubbleActive && start.activeFallingColliders.length>0);
  const falling=start.activeFallingColliders[0],initial=new THREE.Vector3(...falling.position);
  for(let i=0;i<25;i++)destructibles.update(1/60);
  const mid=readStructures().get(t.id),moved=collision.getBoxById(falling.id).origin.distanceTo(initial);
  assert(mid.factor>0 && mid.factor<1 && moved>.1);
  for(let i=0;i<130;i++)destructibles.update(1/60);
  cuts.update(2);
  const rubble=readStructures().get(t.id);
  assert(rubble.rubbleActive && rubble.activeStructuralColliders.length===0);
  const box=collision.getBoxById(rubble.rubbleColliderId);
  const top=new THREE.Vector3(0,box.maxY,0).applyQuaternion(box.quat).add(box.origin),up=top.clone().normalize();
  const support=collision.getSupportBelow(top.clone().addScaledVector(up,.12),up,.17,.26);
  assert.equal(support.colliderId,box.id);
  const fragments=()=>destructibles.sharedProps.filter(p=>p.parentPropId===t.id);
  assert.equal(fragments().length,2);
  for(const p of fragments())assert(p.kind==='debris' && p.carryContacts.length===2 && collision.getBoxById(p.colliderId));
  let bed,staticCalls=0,looseCalls=0;
  scene.traverse(node=>{
    if(node.name===before.label+' · restos estructurales' && node.position.distanceTo(new THREE.Vector3(...before.base))<.01)bed=node;
  });
  assert(bed);bed.traverse(node=>{if(node.isMesh)staticCalls++;});
  fragments().forEach(p=>p.mesh.traverse(node=>{if(node.isMesh)looseCalls++;}));
  assert.equal(staticCalls,1);assert.equal(looseCalls,2);
  const bedMesh=bed.children[0],triangles=bedMesh.geometry.getAttribute('position').count/3;
  assert(triangles<2600 && bedMesh.geometry.getAttribute('color').count>300);
  scene.updateMatrixWorld(true);
  let maxSurfaceError=0;
  for(const x of [-.82,-.39,0,.4,.83])for(const z of [-.81,-.3,.25,.81]){
    const ideal=new THREE.Vector3(x*box.maxX,box.maxY,z*box.maxZ).applyQuaternion(box.quat).add(box.origin);
    const vertical=new THREE.Vector3(0,1,0).applyQuaternion(box.quat);
    ray.set(ideal.clone().addScaledVector(vertical,1),vertical.clone().negate());
    const surface=ray.intersectObject(bedMesh)[0];
    assert(surface,'Hueco visual en la plataforma de escombros');
    maxSurfaceError=Math.max(maxSurfaceError,Math.abs(1-surface.distance));
  }
  assert(maxSurfaceError<.46,'El suelo renderizado no acompaña al apoyo físico');
  const neighborAfter=readStructures().get(neighbor.id);
  assert(!neighborAfter.collapsed && neighborAfter.health===neighborHealth && neighborAfter.activeStructuralColliders.length>0);
  const saved=JSON.parse(JSON.stringify({broken:destructibles.getBrokenIds(),collapsed:destructibles.getCollapsedBuildingIds()}));
  assert.deepEqual(saved.collapsed,[t.id]);
  regions.updateStreaming(far,still);assert(!collision.getBoxById(box.id));
  streamBack();assert(collision.getBoxById(box.id));assert(!collision.getBoxById(t.colliderId));
  assert.equal(fragments().length,2,'El streaming duplicó los escombros sueltos');
  destructibles.restoreZone(area.regionId);
  assert.equal(fragments().length,0);
  assert(collision.getBoxById(t.colliderId) && !collision.getBoxById(box.id));
  destructibles.applySavedState(saved.broken,saved.collapsed);
  assert(collision.getBoxById(box.id) && !collision.getBoxById(t.colliderId));
  assert.equal(fragments().length,0,'Cargar un derribo asentado volvió a generar escombros físicos');
  cuts.restore([{id:t.id,height:t.height,axis:'z',side:1}]);
  assert.equal(cuts.snapshot().length,0,'No se superpone el estado cortado a escombros guardados');
  destructibles.restoreAll();
  assert(collision.getBoxById(t.colliderId) && !collision.getBoxById(box.id));
  physics.push({regionId:area.regionId,lot:t.id,neighbor:neighbor.id,pressurePulses,
    fallingObbs:start.activeFallingColliders.length,movedM:moved,rubbleSupport:support.colliderId,coverDistanceM:originalDistance,
    staticCalls,looseCalls,triangles,maxSurfaceErrorM:maxSurfaceError});
}
assert.equal(physics.length,5);
// A laser split carries an existing flight aperture with the displaced section, including after load.
const tower = targets.find(lot => lot.id === areas.find(a=>a.regionId==='central').buildings.find(b=>b.name==='Torre del Estuario').id);
const region = regions.getRegion('central');
regions.updateStreaming(region.def.frame.origin,new THREE.Vector3());
const start = new THREE.Vector3(...tower.start), finish = new THREE.Vector3(...tower.end);
const observer = new THREE.Vector3(...tower.observer), up = region.def.frame.up;
const eye = observer.clone().addScaledVector(up,5.5);
const high = start.clone().lerp(finish,.5).addScaledVector(up,5.5);
const direction = high.clone().sub(eye).normalize();
const contact = collision.raycastSolid(eye,high.clone().addScaledVector(direction,6));
assert(contact.colliderId);
assert.equal(destructibles.applyImpactDamage({source:'player',pos:contact.point,dir:direction,perforate:true,
  radius:.75,force:200,speed:125,attackId:'flight_aperture'},contact.colliderId),1);
for(let i=0;i<=30 && !cuts.snapshot().length;i++) {
  const endpoint = start.clone().lerp(finish,i/30);
  const hit = collision.raycastSolid(observer,endpoint.clone().addScaledVector(endpoint.clone().sub(observer).normalize(),3));
  cuts.hit(hit.colliderId,hit.point); cuts.update(.04);
}
const piercedCut = JSON.parse(JSON.stringify(cuts.snapshot()));
assert.equal(piercedCut[0]?.holes?.length,1);
cuts.update(2);
cuts.restore(); cuts.restore(piercedCut);
assert.deepEqual(cuts.snapshot(),piercedCut);
assert(cuts.getStatus().cuts[0].upperColliders>0);
cuts.restore();
mkdirSync('output/colossus-qa', { recursive:true });
writeFileSync('output/colossus-qa/architecture.json', JSON.stringify({ testedHeights: 2, cities: report }, null, 2));
writeFileSync('output/colossus-qa/neighborhood-physics.json', JSON.stringify(physics,null,2));
console.table(report);
