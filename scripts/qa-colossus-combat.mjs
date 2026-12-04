import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as T from 'three';

const compiled = await build({
  stdin: {contents: `export * from './src/gameplay/enemies'; export * from './src/world/collision'; export * from './src/world/planet';`, resolveDir:process.cwd()},
  bundle:true, platform:'node',format:'cjs', external:['three'],write:false,
});
const mod={exports:{}};
new Function('require','module','exports',compiled.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const {EnemySystem,CollisionWorld,getRegionDef,placeOnSphere,enemyAimPoint}=mod.exports;
const scene=new T.Scene(), collision=new CollisionWorld();
const cues={damage:0,defeats:0};
const enemies=new EnemySystem(scene,collision,{applyImpactDamage(){return 0;}},
  {emitDustBurst(){},spawnShockwave(){}},{onEnemyDefeated(){cues.defeats++;},onPlayerDamaged(n){cues.damage+=n;}});
const frame=getRegionDef('central').frame;
const origin=new T.Vector3();
placeOnSphere(frame,210,.25,78,origin);
const report=[];
for(const kind of ['kaiju','siege_mech']){
  const boss=enemies.spawnEnemy(kind,'central',kind,origin,kind);
  const hero=origin.clone().addScaledVector(boss.forward,55);
  hero.normalize().multiplyScalar(origin.length()+1);
  const rig=boss.colossus, before=cues.damage;
  let elapsed=0;
  function step(seconds) {
    for(let n=0;n<Math.ceil(seconds*60);n++){elapsed+=1/60;enemies.update(1/60,elapsed,hero,false);}
  }
  step(5.7);
  assert.equal(rig.attackCount,0,'La primera embestida debe anunciarse');
  step(6);
  assert(rig.attackCount>0,'El coloso no llegó a atacar');
  assert(cues.damage>before,'El héroe estacionario no recibió daño');
  const laser=[];
  for(const part of ['leftArm','rightArm']){
    let ticks=0;
    while(rig.arms[part].attached && ticks<15){
      const aim=enemies.colossusAimPoint(boss,part);
      const eye=hero.clone().addScaledVector(hero.clone().normalize(),1.5);
      const dir=aim.clone().sub(eye).normalize();
      const hit=enemies.raycastColossus(eye,dir,115);
      assert.equal(hit?.part,part,kind+' '+part);
      assert(enemies.hitColossusLaser(hit,'laser_'+part+'_'+ticks));
      assert(!enemies.hitColossusLaser(hit,'laser_'+part+'_'+ticks));
      ticks++;
    }
    assert.equal(rig.arms[part].attached,false);
    assert.equal(rig.arms[part].hp,0);
    laser.push({part,ticks});
  }
  assert.equal(rig.fragments.length,2);
  const initial=rig.fragments.map(f=>f.pivot.position.clone());
  step(3);
  assert(rig.fragments.every((f,i)=>f.pivot.position.distanceTo(initial[i])>1));
  const center=enemyAimPoint(boss),dir=center.clone().sub(hero).normalize();
  const behind=center.clone().addScaledVector(dir,10);
  const hp=boss.hp;
  const wall=hero.clone().lerp(center,.48);
  collision.addOBB(CollisionWorld.makeOrientedBox({id:'colossus-test-cover',center:wall,quat:new T.Quaternion(),
    hx:4,hy:4,hz:4,surface:'concrete',tag:'building',isSolid:true}));
  assert(!enemies.checkProjectileHit(behind,dir.clone().multiplyScalar(50),.95,'blocked',3.7,hero));
  assert.equal(boss.hp,hp);
  collision.removeBoxById('colossus-test-cover');
  assert(enemies.checkProjectileHit(behind,dir.clone().multiplyScalar(50),.95,'rock',3.7,hero));
  assert(boss.hp<hp);
  assert.equal(rig.rockHits,1);
  assert(!enemies.checkProjectileHit(behind,dir.clone().multiplyScalar(50),.95,'rock',3.7,hero));
  enemies.restoreColossusHealth(boss,80,rig.arms.leftArm.maxHp,0);
  assert.equal(rig.fragments.length,0);
  assert(rig.arms.leftArm.attached&&!rig.arms.rightArm.attached);
  assert(enemies.checkProjectileHit(behind,dir.clone().multiplyScalar(70),.95,'final',3.7,hero));
  assert(!boss.alive&&boss.mesh.visible);
  step(2.15);
  assert(Math.abs(rig.skeleton.rotation.z)>1);
  assert(boss.mesh.visible);
  step(6.15);
  assert(!boss.mesh.visible);
  enemies.removeByActivity(kind);
  assert(!enemies.enemies.includes(boss)&&!boss.mesh.parent);
  assert(!enemies.bolts.some(b=>b.sourceId===kind));
  report.push({kind,maxHp:boss.maxHp,heightM:boss.height,laser,attacks:rig.attackCount,
    playerDamage:cues.damage-before,rockHits:rig.rockHits,lastImpact:rig.lastImpactId,deathTime:rig.deathTime});
}
assert.equal(cues.defeats,2);
mkdirSync('output/colossus-qa',{recursive:true});
writeFileSync('output/colossus-qa/combat.json',JSON.stringify(report,null,2)+'\n');
console.log(report);
