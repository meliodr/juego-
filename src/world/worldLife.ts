import * as THREE from 'three';
import { CityId, RegionId } from '../types';
import { CollisionWorld } from './collision';
import { ImpactEvent } from './destructibles';
import { getHighwayProfiles, PILOT_HIGHWAY } from './roads';
import { WORLD_SITE_SPECS } from './worldSiteSpecs';
import { HIGHWAY_LINKS, PLANET_RADIUS, PLANET_REGIONS, SEA_LEVEL, TangentFrame, clamp, getPlanetElevation, getRegionDef, getUpAt, makeTangentFrame, placeOnSphere } from './planet';

export interface WorldSite {
  id: string; name: string; regionId: RegionId; cityId: CityId;
  kind: 'rescue' | 'ambush' | 'defend'; frame: TangentFrame; pos: THREE.Vector3;
}
export function createWorldSites(): WorldSite[] {
  return WORLD_SITE_SPECS.map(([regionId,x,z,name,kind],i)=>{
    const reg=getRegionDef(regionId),p=new THREE.Vector3();
    placeOnSphere(reg.frame,x,0,z,p);
    const up=getUpAt(p),elev=Math.max(SEA_LEVEL,getPlanetElevation(up));
    const frame=makeTangentFrame(up,elev);
    return {id:`world_site_${i}`,name,kind,regionId,cityId:reg.cityId,frame,pos:frame.origin.clone()};
  });
}

interface NatureItem {
  id:string; kind:'tree'|'rock'; pos:THREE.Vector3; up:THREE.Vector3;
  radius:number; height:number; broken:boolean; chunk:number; index:number;
  quat:THREE.Quaternion; bodyMatrix:THREE.Matrix4; crownMatrix?:THREE.Matrix4;
}
interface NatureChunk {
  group:THREE.Group; dir:THREE.Vector3; trees:NatureItem[]; rocks:NatureItem[];
  trunk?:THREE.InstancedMesh; crown?:THREE.InstancedMesh; stone?:THREE.InstancedMesh;
}

/** Seeded global scenery. Only nearby solid volumes enter the physics broadphase. */
export class WorldLife {
  public readonly sites=createWorldSites();
  private readonly chunks:NatureChunk[]=[];
  private readonly items:NatureItem[]=[];
  private readonly active=new Map<string,NatureItem>();
  private readonly siteVisuals:THREE.Group[]=[];
  private readonly siteBoxes:ReturnType<typeof CollisionWorld.makeOrientedBox>[]=[];
  private readonly activeSites=new Set<string>();
  private timer=0;
  private readonly lastPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
  private broken=0;
  private readonly zero=new THREE.Matrix4().makeScale(0,0,0);
  public onBreak?: (position:THREE.Vector3,kind:'tree'|'rock',direction:THREE.Vector3)=>void;

  constructor(scene:THREE.Scene,private readonly collision:CollisionWorld) {
    let seed=48041;
    const rng=()=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)/4294967296;};
    const links=HIGHWAY_LINKS.map(([a,b])=>{
      const ad=getRegionDef(a).centerDir,bd=getRegionDef(b).centerDir;
      return {a:ad,b:bd,n:new THREE.Vector3().crossVectors(ad,bd).normalize(),span:Math.acos(clamp(ad.dot(bd),-1,1))};
    });
    const pilot = getHighwayProfiles().find(profile => profile.id === PILOT_HIGHWAY);
    const pilotDirections = pilot?.stations.map(station => station.center.clone().normalize()) ?? [];
    const cityBuffers = PLANET_REGIONS.map(region => ({
      dir: region.centerDir,
      threshold: Math.cos((region.isCity ? region.angularRadius * PLANET_RADIUS + 38 : 90) / PLANET_RADIUS),
    }));
    const siteDirections = this.sites.map(site => site.pos.clone().normalize());
    const excludesNature = (up: THREE.Vector3): boolean => (
      cityBuffers.some(buffer => up.dot(buffer.dir) > buffer.threshold) ||
      siteDirections.some(dir => dir.dot(up) > Math.cos(45 / PLANET_RADIUS)) ||
      links.some(link => {
        if (Math.abs(up.dot(link.n)) > Math.sin(28 / PLANET_RADIUS)) return false;
        return up.angleTo(link.a) + up.angleTo(link.b) < link.span + .01;
      })
    );
    for(let lat=0;lat<6;lat++) for(let lon=0;lon<8;lon++) {
      const phi=(lat+.5)/6*Math.PI,theta=(lon+.5)/8*Math.PI*2;
      const dir=new THREE.Vector3(Math.sin(phi)*Math.cos(theta),Math.cos(phi),Math.sin(phi)*Math.sin(theta));
      const group=new THREE.Group();group.position.copy(dir).multiplyScalar(PLANET_RADIUS);scene.add(group);
      this.chunks.push({group,dir,trees:[],rocks:[]});
    }
    const matrix=new THREE.Matrix4(),quat=new THREE.Quaternion(),scale=new THREE.Vector3();
    const count=17000,golden=Math.PI*(3-Math.sqrt(5));
    for(let i=0;i<count;i++) {
      const y=1-2*(i+.5)/count,r=Math.sqrt(1-y*y),a=i*golden;
      const up=new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r);
      let elev=getPlanetElevation(up);
      if(elev<3||excludesNature(up))continue;
      const moisture=Math.sin(up.x*6+up.z*4)*Math.cos(up.y*5-up.z*3);
      const kind:NatureItem['kind']=(Math.abs(up.y)>.84||moisture<-.4||rng()<.18)?'rock':'tree';
      if(kind==='tree' && moisture<-.15 && rng()<.72)continue;
      // Reject steep hills using finite differences on the authoritative height function.
      const tangent=new THREE.Vector3(0,1,0).cross(up);if(tangent.lengthSq()<.01)tangent.set(1,0,0);tangent.normalize();
      const sample=up.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(tangent,4).normalize();
      if(Math.abs(getPlanetElevation(sample)-elev)>2.4)continue;
      if (kind === 'tree') {
        // Curl the seeded distribution into stands while keeping stable breakable IDs.
        const north = up.clone().cross(tangent).normalize();
        const eastOffset = 17 * Math.sin(up.x * 98 + up.y * 43 + up.z * 70);
        const northOffset = 14 * Math.sin(up.x * 64 - up.y * 102 + up.z * 37);
        const shifted = up.clone().multiplyScalar(PLANET_RADIUS)
          .addScaledVector(tangent, eastOffset).addScaledVector(north, northOffset).normalize();
        const shiftedElevation = getPlanetElevation(shifted);
        const edge = shifted.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(tangent, 4).normalize();
        const nearPilot = pilotDirections.some(dir => dir.dot(shifted) > Math.cos(15 / PLANET_RADIUS));
        if (shiftedElevation >= 3 && !nearPilot && !excludesNature(shifted) &&
          Math.abs(getPlanetElevation(edge) - shiftedElevation) <= 2.4) {
          up.copy(shifted);
          elev = shiftedElevation;
        }
      }
      const lat=Math.min(5,Math.floor(Math.acos(up.y)/Math.PI*6));
      const lon=Math.min(7,Math.floor(((Math.atan2(up.z,up.x)+Math.PI*2)%(Math.PI*2))/(Math.PI*2)*8));
      const chunkIndex=lat*8+lon,chunk=this.chunks[chunkIndex];
      const pos=up.clone().multiplyScalar(PLANET_RADIUS+elev-.08);
      const height=kind==='tree'?6+rng()*7:1.2+rng()*3.2,radius=kind==='tree'?.2+rng()*.16:1.2+rng()*2.1;
      quat.setFromUnitVectors(new THREE.Vector3(0,1,0),up).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),rng()*Math.PI*2));
      const relative=pos.clone().sub(chunk.group.position);
      const bodyPos=relative.clone().addScaledVector(up,kind==='tree'?height*.31:height*.45);
      scale.set(kind==='tree'?radius*1.18:radius,kind==='tree'?height*.62:height*.55,kind==='tree'?radius*1.18:radius*.8);
      matrix.compose(bodyPos,quat,scale);
      const item:NatureItem={id:`nature_${i}`,kind,pos,up,height,radius,broken:false,chunk:chunkIndex,
        index:kind==='tree'?chunk.trees.length:chunk.rocks.length,quat:quat.clone(),bodyMatrix:matrix.clone()};
      if(kind==='tree') {
        const crownPos=relative.clone().addScaledVector(up,height*.72);
        const canopyWidth = 2.3 + rng() * 1.8, canopyDepth = 2.2 + rng() * 1.7;
        const taper = THREE.MathUtils.smoothstep(Math.abs(up.y) - moisture * .3, .28, .88);
        scale.set(canopyWidth * (1.17 - taper * .48), height * (.29 + taper * .21),
          canopyDepth * (1.12 - taper * .41));
        item.crownMatrix=new THREE.Matrix4().compose(crownPos,quat,scale);chunk.trees.push(item);
      }else chunk.rocks.push(item);
      this.items.push(item);
    }
    const trunkGeo=new THREE.CylinderGeometry(.55,.85,1,5),crownGeo=new THREE.IcosahedronGeometry(1,0),rockGeo=new THREE.DodecahedronGeometry(1,0);
    const trunkMat=new THREE.MeshStandardMaterial({color:0x62513b,roughness:1});
    const leafMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1});
    const rockMat=new THREE.MeshStandardMaterial({color:0x929089,roughness:.96});
    const color=new THREE.Color();
    for(const chunk of this.chunks) {
      const make=(geo:THREE.BufferGeometry,mat:THREE.Material,entries:NatureItem[],crown=false)=>{
        if(!entries.length)return undefined;
        const mesh=new THREE.InstancedMesh(geo,mat,entries.length);
        entries.forEach((item,i)=>{
          mesh.setMatrixAt(i,crown?item.crownMatrix!:item.bodyMatrix);
          if(crown) {color.setHex(Math.sin(item.up.x*6+item.up.z*4)>.15?0x527749:0x778153);color.multiplyScalar(.85+rng()*.3);mesh.setColorAt(i,color);}
        });
        mesh.receiveShadow=true;mesh.computeBoundingSphere();chunk.group.add(mesh);return mesh;
      };
      chunk.trunk=make(trunkGeo,trunkMat,chunk.trees);chunk.crown=make(crownGeo,leafMat,chunk.trees,true);chunk.stone=make(rockGeo,rockMat,chunk.rocks);
    }
    this.buildSites(scene);
  }

  private buildSites(scene:THREE.Scene):void {
    const base=new THREE.MeshStandardMaterial({color:0x6c7680,roughness:.85});
    const trim=new THREE.MeshStandardMaterial({color:0xc3944c,roughness:.65,metalness:.25});
    for(const site of this.sites) {
      const group=new THREE.Group();group.position.copy(site.pos);group.quaternion.copy(site.frame.quat);scene.add(group);this.siteVisuals.push(group);
      const part=(name:string,x:number,y:number,z:number,w:number,h:number,d:number,mat:THREE.Material)=>{
        const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
        const center=mesh.position.clone().applyQuaternion(group.quaternion).add(group.position);
        this.siteBoxes.push(CollisionWorld.makeOrientedBox({id:`${site.id}_${name}`,center,quat:group.quaternion,hx:w/2,hy:h/2,hz:d/2,surface:'metal',isSolid:true,isClimbableRoof:true,tag:'building'}));
      };
      part('pad',0,-.18,0,22,.36,20,base);
      if(site.kind==='defend'){
        part('tower',-7,7,0,1.4,14,1.4,base);part('crossbar',-7,13,0,7,.6,1,trim);
        const dish=new THREE.Mesh(new THREE.TorusGeometry(2.8,.19,5,20),trim);dish.position.set(-7,14,0);group.add(dish);
      }else{
        part('pier_left',-9,3,-6,1.4,6,1.4,base);part('pier_right',9,3,-6,1.4,6,1.4,base);
        part('arch',0,6.2,-6,19.5,.7,1.5,trim);
      }
      // Clear arrival corridor through the middle; low cover invites throwing and flanking.
      part('cover',8,.65,5,3,1.3,2.5,base);
    }
  }

  public update(dt:number,player:THREE.Vector3,velocity:THREE.Vector3, force=false):void {
    this.timer -= dt;
    // A spawn or teleport needs its colliders before the next physics sweep.
    if (!force && this.timer > 0 && this.lastPosition.distanceToSquared(player) < 30 ** 2) return;
    this.lastPosition.copy(player);
    this.timer = 0.2;
    const up=getUpAt(player),alt=player.length()-PLANET_RADIUS-getPlanetElevation(up);
    const viewAngle=Math.max(.45,Math.acos(clamp(PLANET_RADIUS/player.length(),0,1))+.32);
    for(const chunk of this.chunks){
      const dot=chunk.dir.dot(up);chunk.group.visible=dot>Math.cos(Math.min(Math.PI,viewAngle+.56));
      const shadow=alt<90&&dot>Math.cos(.5);
      if(chunk.trunk)chunk.trunk.castShadow=shadow;if(chunk.crown)chunk.crown.castShadow=shadow;if(chunk.stone)chunk.stone.castShadow=shadow;
    }
    for(let i=0;i<this.sites.length;i++)this.siteVisuals[i].visible=this.sites[i].pos.distanceToSquared(player)<1200*1200;
    const range=Math.min(260,130+velocity.length()*.5),rangeSq=range*range;
    const candidates=alt<75?this.items.filter(item=>!item.broken&&item.pos.distanceToSquared(player)<rangeSq).sort((a,b)=>a.pos.distanceToSquared(player)-b.pos.distanceToSquared(player)).slice(0,140):[];
    const wanted=new Set(candidates.map(i=>i.id));
    for(const id of this.active.keys())if(!wanted.has(id)){this.collision.removeBoxById(id);this.active.delete(id);}
    for(const item of candidates)if(!this.active.has(item.id)){
      const h=item.kind==='tree'?item.height*.62:item.height*.9;
      const quat=item.quat;
      this.collision.addOBB(CollisionWorld.makeOrientedBox({id:item.id,center:item.pos.clone().addScaledVector(item.up,h/2),quat,
        hx:item.kind==='tree'?item.radius:item.radius*.94,hy:h/2,hz:item.kind==='tree'?item.radius:item.radius*.78,
        surface:item.kind==='tree'?'wood':'concrete',isSolid:true,tag:item.kind==='tree'?'tree':'building'}));this.active.set(item.id,item);
    }
    for(const box of this.siteBoxes) {
      const near=box.worldCenter.distanceToSquared(player)<330*330;
      if(near&&!this.activeSites.has(box.id)){this.collision.addOBB(box);this.activeSites.add(box.id);}
      if(!near&&this.activeSites.has(box.id)){this.collision.removeBoxById(box.id);this.activeSites.delete(box.id);}
    }
  }

  public applyImpact(ev:ImpactEvent):number {
    let hits=0;
    for(const item of this.active.values()) {
      if(item.broken||ev.force<(item.kind==='tree'?14:44))continue;
      const delta=ev.pos.clone().sub(item.pos),height=clamp(delta.dot(item.up),0,item.height*.65);
      delta.addScaledVector(item.up,-height);
      if(delta.length()>ev.radius+item.radius)continue;
      item.broken=true;this.broken++;hits++;this.collision.removeBoxById(item.id);this.active.delete(item.id);
      const chunk=this.chunks[item.chunk],body=item.kind==='tree'?chunk.trunk!:chunk.stone!;
      body.setMatrixAt(item.index,this.zero);body.instanceMatrix.needsUpdate=true;
      if(item.kind==='tree'){chunk.crown!.setMatrixAt(item.index,this.zero);chunk.crown!.instanceMatrix.needsUpdate=true;}
      this.onBreak?.(item.pos,item.kind,ev.dir);
    }
    return hits;
  }
  public restore(center?:THREE.Vector3):void {
    for(const item of this.items)if(item.broken&&(!center||item.pos.distanceToSquared(center)<330*330)){
      item.broken=false;const chunk=this.chunks[item.chunk],body=item.kind==='tree'?chunk.trunk!:chunk.stone!;
      body.setMatrixAt(item.index,item.bodyMatrix);body.instanceMatrix.needsUpdate=true;
      if(item.kind==='tree'){chunk.crown!.setMatrixAt(item.index,item.crownMatrix!);chunk.crown!.instanceMatrix.needsUpdate=true;}
    }
    this.broken=this.items.filter(i=>i.broken).length;this.timer=0;
  }
  public debug() {
    return {trees:this.items.filter(i=>i.kind==='tree').length,rocks:this.items.filter(i=>i.kind==='rock').length,
      broken:this.broken,activeColliders:this.active.size,siteColliders:this.activeSites.size,
      visibleChunks:this.chunks.filter(c=>c.group.visible).length,
      sites:this.sites.map(s=>({id:s.id,name:s.name,kind:s.kind,region:s.regionId,pos:s.pos.toArray()}))};
  }
  public getBrokenIds():string[]{return this.items.filter(i=>i.broken).map(i=>i.id);}
  public applySavedBroken(ids:string[]):void {
    this.restore();const set=new Set(ids);
    for(const item of this.items)if(set.has(item.id)){
      item.broken=true;this.broken++;this.collision.removeBoxById(item.id);this.active.delete(item.id);
      const chunk=this.chunks[item.chunk],body=item.kind==='tree'?chunk.trunk!:chunk.stone!;
      body.setMatrixAt(item.index,this.zero);body.instanceMatrix.needsUpdate=true;
      if(item.kind==='tree'){chunk.crown!.setMatrixAt(item.index,this.zero);chunk.crown!.instanceMatrix.needsUpdate=true;}
    }
  }
  public sample(kind:'tree'|'rock'='tree') {return this.items.find(i=>i.kind===kind&&!i.broken);}
}
