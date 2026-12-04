import { TREE_FLORA, GROUND_FLORA, habitatAt, speciesCrown, distantPalmCrown, scanCrownForSpecies, meadowGeometry, type Habitat, type TreeSpecies } from './flora';
import type { SuburbanDistrict } from './suburbs';
import type { PickupModel } from './worldPickups';
import { forestBroadleafCanopies } from '../graphics/forestBroadleaf';
import { groupDistantTrees, type DistantTreeGrove } from '../graphics/distantTreeGroves';
import type { ForestCanopies } from '../graphics/forestFloor';
import { rockAt, rockGeometry, rockMaterial, rockTypes, type RockType } from '../graphics/geology';
import { animateVegetation } from '../graphics/vegetationWind';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CityId, RegionId } from '../types';
import { CollisionWorld } from './collision';
import { ImpactEvent } from './destructibles';
import { getHighwayProfiles, PILOT_HIGHWAY } from './roads';
import { WORLD_SITE_SPECS } from './worldSiteSpecs';
import { createForestCover, forestHighwayClearance, forestMoisture, GlobePointIndex } from './forestCover';
import type { ForestPatch } from './forestCover';
import { CENTRAL_GREENWAYS } from './centralRelief';
import { calderaUp } from './volcanicRelief';
import { treeGrowth } from './treeGrowth';
import { getV52NatureKind } from './natureV52';
import { CITIES, HIGHWAY_LINKS, PLANET_RADIUS, PLANET_REGIONS, SEA_LEVEL, TangentFrame, clamp, getPlanetElevation, getNaturePlacementElevation, getRegionDef, getUpAt, latLonToDir, makeTangentFrame, placeOnSphere } from './planet';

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
  stoneType?:RockType;
  quat:THREE.Quaternion; bodyMatrix:THREE.Matrix4; crownMatrix?:THREE.Matrix4;
}
interface NatureChunk {
  group:THREE.Group; dir:THREE.Vector3; trees:NatureItem[]; rocks:NatureItem[];
  planted?: boolean;
  species?: TreeSpecies;
  forest?: ForestPatch;
  detailCanopy?: THREE.BufferGeometry;
  grove?:DistantTreeGrove;
  detailedWood?: THREE.BufferGeometry;
  distantWood?: THREE.BufferGeometry;
  canopyMaterials?: {near: THREE.Material | THREE.Material[]; far: THREE.Material};
  distantCanopy?: THREE.BufferGeometry;
  stoneBatches?:{type:RockType; mesh:THREE.InstancedMesh; members:NatureItem[]; lod:0|1|2}[];
  brush?: THREE.InstancedMesh;
  trunk?:THREE.InstancedMesh; crown?:THREE.InstancedMesh; stones?:Partial<Record<RockType,THREE.InstancedMesh>>;
}

const NATURE_CELL_METERS = 128;

interface FallingTree {
  item: NatureItem;
  pivot: THREE.Vector3;
  axis: THREE.Vector3;
  direction: THREE.Vector3;
  age: number;
  canStrike: boolean;
}

function parkCanopy(): THREE.BufferGeometry {
  const lobes = [
    [0, .29, .04, .74, .73, .75], [-.43, -.02, .12, .58, .54, .53],
    [.42, -.02, -.06, .59, .54, .54], [.04, -.18, .39, .6, .47, .55],
    [-.03, -.15, -.42, .59, .50, .54],
  ].map(([x, y, z, sx, sy, sz]) => {
    const lobe = new THREE.IcosahedronGeometry(1, 0);
    const vertices = lobe.getAttribute('position');
    const colors = new Float32Array(vertices.count * 3);
    for (let index = 0; index < vertices.count; index++) {
      const light = .82 + (.5 + vertices.getY(index) * .5) * .18 + y * .15;
      colors.set([light, light, light * .94], index * 3);
    }
    lobe.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return lobe.scale(sx, sy, sz).translate(x, y, z);
  });
  const canopy = mergeGeometries(lobes)!;
  for (const lobe of lobes) lobe.dispose();
  return canopy;
}

function coniferCanopy(): THREE.BufferGeometry {
  const boughs = [
    [.83, .75, -.22], [.66, .91, .12], [.44, .93, .49],
  ].map(([radius, height, y], tier) => {
    const geometry = new THREE.ConeGeometry(radius, height, 9, 1).toNonIndexed();
    const positions = geometry.getAttribute('position');
    const green = new Float32Array(positions.count * 3);
    for (let i = 0; i < positions.count; i++) {
      const light = .68 + (.5 + positions.getY(i) / height) * .22 + .09 * tier;
      green.set([light * .94, light, light * .92], i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(green, 3));
    geometry.rotateY(tier * .16);
    return geometry.translate(0, y, 0);
  });
  const canopy = mergeGeometries(boughs)!;
  for (const bough of boughs) bough.dispose();
  return canopy;
}

/** Seeded global scenery. Only nearby solid volumes enter the physics broadphase. */
export class WorldLife {
  public readonly sites=createWorldSites();
  private readonly meadows: {mesh:THREE.Mesh; zone:Habitat}[]=[];
  private readonly chunks:NatureChunk[]=[];
  private distantGroves:DistantTreeGrove[]=[];
  private readonly items:NatureItem[]=[];
  private readonly active=new Map<string,NatureItem>();
  private readonly natureCells = new Map<string, NatureItem[]>();
  private readonly nearbyItems: NatureItem[] = [];
  private readonly wantedIds = new Set<string>();
  private readonly fallingTrees: FallingTree[] = [];
  private readonly fallRotation = new THREE.Matrix4();
  private readonly fallTransform = new THREE.Matrix4();
  private readonly fallPoint = new THREE.Vector3();
  private readonly stoneOffset = new THREE.Vector3();
  private readonly siteVisuals:THREE.Group[]=[];
  private readonly siteBoxes:ReturnType<typeof CollisionWorld.makeOrientedBox>[]=[];
  private readonly activeSites=new Set<string>();
  private timer=0;
  private readonly lastPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
  // Keep only the source transforms of old pickups displaced by a new district or outcrop distribution.
  private readonly displacedPickups=new Map<string,NatureItem>();
  private broken=0;
  private readonly zero=new THREE.Matrix4().makeScale(0,0,0);
  public onBreak?: (position:THREE.Vector3,kind:'tree'|'rock',direction:THREE.Vector3)=>void;

  constructor(scene:THREE.Scene,private readonly collision:CollisionWorld, districts: readonly SuburbanDistrict[] = []) {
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
      threshold: Math.cos((region.isCity ? Math.max(region.angularRadius * PLANET_RADIUS + 38,
        (CITIES.find(city=>city.id===region.id)?.radiusM ?? 0) + 8) : 90) / PLANET_RADIUS),
    }));
    const historicCityBuffers=PLANET_REGIONS.map(region=>({dir:region.centerDir,
      threshold:Math.cos((region.isCity ? region.angularRadius*PLANET_RADIUS+38 : 90)/PLANET_RADIUS)}));
    const siteDirections = this.sites.map(site => site.pos.clone().normalize());
    const siteClearance = Math.cos(45 / PLANET_RADIUS);
    const calderaLimit=Math.cos(135/PLANET_RADIUS);
    const bareCaldera=(up:THREE.Vector3)=>up.dot(calderaUp)>calderaLimit;
    const outsideBuiltAreas = (up: THREE.Vector3): boolean =>
      !cityBuffers.some(buffer => up.dot(buffer.dir) > buffer.threshold) &&
      !siteDirections.some(dir => dir.dot(up) > siteClearance);
    const clearHighways = forestHighwayClearance();
    const excludesNature = (up: THREE.Vector3): boolean => (
      historicCityBuffers.some(buffer=>up.dot(buffer.dir)>buffer.threshold) ||
      siteDirections.some(dir=>dir.dot(up)>siteClearance) ||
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
    const upright = new THREE.Vector3(0, 1, 0);
    const yaw = new THREE.Quaternion();
    const addItem = (id: string, kind: NatureItem['kind'], up: THREE.Vector3, elev: number, moisture: number,
      chunkIndex: number, size = 1) => {
      const chunk = this.chunks[chunkIndex];
      // Keep the deterministic planting decisions independent of subsequent terrain sculpting.
      const pos = up.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(up) - .08);
      const growth = kind === 'tree' ? treeGrowth(id) : undefined;
      const height = (kind === 'tree' ? (chunk.species?.height ?? (6 + rng() * 7)) : 1.2 + rng() * 3.2) * size * (growth?.height ?? 1);
      const radius = kind === 'tree'
        ? (chunk.species ? chunk.species.height * .029 : .2 + rng() * .16) * Math.sqrt(size) * growth!.girth
        : (1.2 + rng() * 2.1) * size;
      quat.setFromUnitVectors(upright, up).multiply(yaw.setFromAxisAngle(upright, rng() * Math.PI * 2));
      const relative = pos.clone().sub(chunk.group.position);
      const bodyPos = relative.clone().addScaledVector(up, kind === 'tree' ? height * .31 : height * .45);
      scale.set(kind === 'tree' ? radius * 1.18 : radius, kind === 'tree' ? height * .62 : height * .55,
        kind === 'tree' ? radius * 1.18 : radius * .8);
      matrix.compose(bodyPos, quat, scale);
      const item: NatureItem = { id, kind, pos, up, height, radius, broken: false, chunk: chunkIndex,
        index: kind === 'tree' ? chunk.trees.length : chunk.rocks.length, quat: quat.clone(), bodyMatrix: matrix.clone() };
      if(kind==='rock') item.stoneType=rockAt(up,id,elev);
      if (kind === 'tree') {
        const crownPos = relative.clone().addScaledVector(up, height * .72);
        const canopyWidth = (2.3 + rng() * 1.8) * size;
        const canopyDepth = (2.2 + rng() * 1.7) * size;
        const taper = THREE.MathUtils.smoothstep(Math.abs(up.y) - moisture * .3, .28, .88);
        scale.set(canopyWidth * (1.17 - taper * .48), height * (.29 + taper * .21),
          canopyDepth * (1.12 - taper * .41));
        if (chunk.species) {
          const spread=chunk.species.height*size*chunk.species.spread*Math.sqrt(growth!.girth);
          scale.set(spread,height*(chunk.species.crown==='palm' ? .19 : .34),spread*.97);
          if (chunk.species.crown==='palm') crownPos.copy(relative).addScaledVector(up,height*.62);
        }
        item.crownMatrix = new THREE.Matrix4().compose(crownPos, quat, scale);
      }
      // Advance the legacy random stream before rejecting occupied actual verge geometry.
      // Exposed bedrock and ravines carry most boulders; meadows have occasional erratics.
      if (!clearHighways(up)) return;
      if (kind==='tree' && bareCaldera(up)) {
        // A save may still contain a tree carried out of the crater before it was cleared.
        item.index=-1;
        this.displacedPickups.set(id,item);
        return;
      }
      if (/^nature_\d+$/.test(id)) {
        const bed=Math.sin(up.x*32+up.z*8)+Math.cos(up.y*43-up.z*29);
        const thinOutcrop=kind==='rock' && elev<58 && Math.abs(up.y)<.83 && bed<1.08 && Number(id.substring(7))%7!==0;
        if (thinOutcrop || !outsideBuiltAreas(up)) {
          item.index=-1;
          this.displacedPickups.set(id,item);
          return;
        }
      }
      if (kind === 'tree') chunk.trees.push(item);
      else chunk.rocks.push(item);
      this.items.push(item);
    };
    const count=17000,golden=Math.PI*(3-Math.sqrt(5));
    for(let i=0;i<count;i++) {
      const y=1-2*(i+.5)/count,r=Math.sqrt(1-y*y),a=i*golden;
      const up=new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r);
      let elev=getNaturePlacementElevation(up);
      if(elev<3||excludesNature(up))continue;
      const moisture=Math.sin(up.x*6+up.z*4)*Math.cos(up.y*5-up.z*3);
      const legacyKind = getV52NatureKind(i);
      const generatedKind = Math.abs(up.y) > .84 || moisture < -.4 || rng() < .18 ? 'rock' : 'tree';
      const dryRejection = generatedKind === 'tree' && moisture < -.15 && rng() < .72;
      if (dryRejection && !legacyKind) continue;
      const kind = legacyKind ?? generatedKind;
      // Reject steep hills using finite differences on the authoritative height function.
      const tangent=new THREE.Vector3(0,1,0).cross(up);if(tangent.lengthSq()<.01)tangent.set(1,0,0);tangent.normalize();
      const sample=up.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(tangent,4).normalize();
      if(Math.abs(getNaturePlacementElevation(sample)-elev)>2.4)continue;
      if (kind === 'tree') {
        // Curl the seeded distribution into stands while keeping stable breakable IDs.
        const north = up.clone().cross(tangent).normalize();
        const eastOffset = 17 * Math.sin(up.x * 98 + up.y * 43 + up.z * 70);
        const northOffset = 14 * Math.sin(up.x * 64 - up.y * 102 + up.z * 37);
        const shifted = up.clone().multiplyScalar(PLANET_RADIUS)
          .addScaledVector(tangent, eastOffset).addScaledVector(north, northOffset).normalize();
        const shiftedElevation = getNaturePlacementElevation(shifted);
        const edge = shifted.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(tangent, 4).normalize();
        const nearPilot = pilotDirections.some(dir => dir.dot(shifted) > Math.cos(15 / PLANET_RADIUS));
        if (shiftedElevation >= 3 && !nearPilot && !excludesNature(shifted) &&
          Math.abs(getNaturePlacementElevation(edge) - shiftedElevation) <= 2.4) {
          up.copy(shifted);
          elev = shiftedElevation;
        }
      }
      const lat=Math.min(5,Math.floor(Math.acos(up.y)/Math.PI*6));
      const lon=Math.min(7,Math.floor(((Math.atan2(up.z,up.x)+Math.PI*2)%(Math.PI*2))/(Math.PI*2)*8));
      addItem(`nature_${i}`, kind, up, elev, moisture, lat * 8 + lon);
    }

    // Planted on both sides of the city approach, outside the lots and carriageways.
    const central = getRegionDef('central');
    const park = new THREE.Group();
    park.name = 'Arboleda de acceso a Central';
    park.position.copy(central.centerDir).multiplyScalar(PLANET_RADIUS);
    scene.add(park);
    const greenway = this.chunks.length;
    this.chunks.push({ group: park, dir: central.centerDir, trees: [], rocks: [], planted: true });
    const point = new THREE.Vector3();
    for (const side of [-1, 1]) {
      for (let row = 0; row < 10; row++) {
        for (let lane = 0; lane < 4; lane++) {
          const x = side * (45 + lane * 11 + (rng() - .5) * 7);
          const z = -268 + row * 9 + (rng() - .5) * 6;
          placeOnSphere(central.frame, x, 0, z, point);
          const up = point.clone().normalize();
          const elev = getNaturePlacementElevation(up);
          if (elev < SEA_LEVEL + .7 || links.some(link =>
            Math.abs(up.dot(link.n)) < Math.sin(14 / PLANET_RADIUS) &&
            up.angleTo(link.a) + up.angleTo(link.b) < link.span + .006)) continue;
          addItem(`nature_park_${side}_${row}_${lane}`, 'tree', up, elev, .75, greenway, .67 + rng() * .26);
        }
      }
    }

    const stems = new GlobePointIndex();
    for (const item of this.items) stems.add(point.copy(item.up).multiplyScalar(PLANET_RADIUS));
    const forests = createForestCover(up => outsideBuiltAreas(up) && clearHighways(up), stems, getNaturePlacementElevation);
    for (const forest of forests) {
      const group = new THREE.Group();
      group.name = forest.name;
      group.position.copy(forest.center).multiplyScalar(PLANET_RADIUS);
      scene.add(group);
      const index = this.chunks.length;
      this.chunks.push({ group, dir: forest.center, trees: [], rocks: [], forest });
      forest.trees.forEach(({ up, elevation, size, seedIndex }) =>
        addItem(`nature_forest_${forest.id}_${seedIndex}`, 'tree', up, elevation, forestMoisture(up), index, size),
      );
    }

    const herbMaterials = Object.fromEntries((['templado','montano','costero','seco'] as const).map((zone,i)=>[
      zone,animateVegetation(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.96,side:THREE.DoubleSide}), 'herb', [.33,.21,.45,.26][i])
    ])) as Record<Habitat,THREE.MeshStandardMaterial>;
    const cityZones: Partial<Record<CityId,Habitat>> = {
      puerto_delta:'costero',costa_ambar:'costero',bazar_alba:'seco',villa_olivar:'seco',
      cumbre_alta:'montano',altos_de_lumbre:'montano',estacion_meridiana:'montano',vertice_norte:'montano',
      central:'templado',forja_sur:'seco',nova_austral:'templado',
    };
    const plots:{id:string; up:THREE.Vector3; zone:Habitat; town:boolean}[]=[];
    for(const district of districts) {
      const frame=getRegionDef(district.regionId).frame;
      for (const [i,[x,z]] of district.parks.entries()) {
        placeOnSphere(frame,x,0,z,point);
        plots.push({id:district.regionId+'_'+i,up:point.clone().normalize(),zone:cityZones[district.regionId]!,town:true});
      }
    }
    for(const forest of forests) {
      const zone=habitatAt(Math.asin(forest.center.y)*180/Math.PI,getNaturePlacementElevation(forest.center),forestMoisture(forest.center));
      for(const [i,shrub] of forest.shrubs.filter((_,idx)=>idx%24===0).slice(0,7).entries()) {
        plots.push({id:forest.id+'_'+i,up:shrub.up,zone,town:false});
      }
    }
    const zoneSequence={templado:0,montano:0,costero:0,seco:0};
    const canopyBatches=new Map<string,number>();
    const plantHerbs=(up:THREE.Vector3,zone:Habitat,angle:number,patchScale=1) => {
      if(bareCaldera(up)) return;
      const herb=new THREE.Mesh(meadowGeometry(zone),herbMaterials[zone]);
      const left=new THREE.Vector3(0,1,0).cross(up).normalize(), forward=up.clone().cross(left).normalize();
      const elevation=getPlanetElevation(up), globe=up.clone().multiplyScalar(PLANET_RADIUS);
      // Follow the slope so that the tips of a clump can move while the foot of each blade stays planted.
      const slope=(axis:THREE.Vector3)=>(
        getPlanetElevation(globe.clone().addScaledVector(axis,2).normalize())-
        getPlanetElevation(globe.clone().addScaledVector(axis,-2).normalize()))*.25;
      const normal=up.clone().addScaledVector(left,-slope(left)).addScaledVector(forward,-slope(forward)).normalize();
      herb.name='Pradera '+zone;
      herb.position.copy(up).multiplyScalar(PLANET_RADIUS+elevation-.014);
      herb.quaternion.setFromUnitVectors(upright,normal).multiply(yaw.setFromAxisAngle(upright,angle));
      herb.scale.setScalar(patchScale);herb.visible=false;scene.add(herb);this.meadows.push({mesh:herb,zone});
    };
    const plantPlot=(plot:typeof plots[number])=>{
      const sequence=zoneSequence[plot.zone]++;
      const groupCenter=plot.up.clone().multiplyScalar(PLANET_RADIUS);
      const side=new THREE.Vector3(0,1,0).cross(plot.up).normalize();
      const ahead=plot.up.clone().cross(side).normalize();
      plantHerbs(plot.up,plot.zone,sequence*2.399);
      for(let i=0;i<(plot.town?3:6);i++) {
        const az=sequence*2.399+i*2.07, r=plot.town ? 2.9+i*.71 : 3.6+i*1.05;
        const direction=groupCenter.clone().addScaledVector(side,Math.sin(az)*r).addScaledVector(ahead,Math.cos(az)*r).normalize();
        const elevation=getNaturePlacementElevation(direction);
        if (elevation<1.1 || !clearHighways(direction) || (!plot.town && (!outsideBuiltAreas(direction) || stems.anyWithin(point.copy(direction).multiplyScalar(PLANET_RADIUS),3.9)))) continue;
        const species=TREE_FLORA[plot.zone][(sequence+(i===2?3:0))%TREE_FLORA[plot.zone].length];
        // Nearby stems of the same species share geometry, material and a spatially bounded instance buffer.
        const key=species.name+'/'+[direction.x,direction.y,direction.z].map(v=>Math.floor(v*PLANET_RADIUS/105)).join('/');
        let index=canopyBatches.get(key);
        if(index===undefined) {
          index=this.chunks.length; const group=new THREE.Group(); group.name=species.name;
          group.position.copy(groupCenter);scene.add(group);
          this.chunks.push({group,dir:plot.up,trees:[],rocks:[],species});canopyBatches.set(key,index);
        }
        addItem('nature_flora_'+plot.id+'_'+i,'tree',direction,elevation,0,index,.72+.38*rng());
        stems.add(point.copy(direction).multiplyScalar(PLANET_RADIUS));
      }
    }

    plots.forEach(plantPlot);

    // The forest approaches have glades at the edge of the understory, accessible from each named entry.
    for(const [id,zone] of [['bruma','templado'],['ladera','templado'],['viento','montano']] as const) {
      const view=this.getForestView(id);
      if(!view) continue;
      const origin=new THREE.Vector3(...view.ground), up=origin.clone().normalize();
      const inward=new THREE.Vector3(...view.target).sub(origin).projectOnPlane(up).normalize(), side=inward.clone().cross(up);
      for(const [i,[depth,offset,scale]] of [[2.8,4.3,.83],[7.6,-3.4,.8],[11.2,6.1,.9],[18,-6.7,.94],[26,-3.7,.73],[31,7.9,.81]].entries()){
        const root=origin.clone().addScaledVector(inward,depth).addScaledVector(side,offset).normalize();
        if(getPlanetElevation(root)>2 && clearHighways(root))plantHerbs(root,zone,i*2.39+.6,scale);
      }
    }

    // New growth occupies selected patches of the existing understory. Add it after the original
    // population so its random draws cannot move older trees or change their saved identities.
    for (const [chunkIndex, chunk] of this.chunks.entries()) {
      const forest = chunk.forest;
      if (!forest) continue;
      const limit = Math.ceil(forest.trees.length * .17);
      let young = 0;
      for (let i = 0; i < forest.shrubs.length && young < limit; i += 4) {
        const plant = forest.shrubs[i], up = plant.up;
        const hollow = Math.sin(up.x * 103 - up.y * 84) + Math.cos(up.z * 112 + up.y * 59);
        if (hollow < -.15 || stems.anyWithin(point.copy(up).multiplyScalar(PLANET_RADIUS), 3.7)) continue;
        const size = .33 + .24 * (plant.size - .65);
        const id = `nature_sapling_${forest.id}_${i}`;
        addItem(id, 'tree', up, plant.elevation, forestMoisture(up), chunkIndex, size);
        stems.add(point.copy(up).multiplyScalar(PLANET_RADIUS));
        young++;
      }
    }

    // Plant the sheltered feet and shoulders of the greenways. Preserve the existing random
    // stream, so planting a hillside cannot change the identities or heights of older trees.
    const landscapeSeed=seed, capital=getRegionDef('central').frame;seed=81721;
    CENTRAL_GREENWAYS.forEach(([x,z,length,width,,bearing,phase],index)=>{
      const yaw=bearing*Math.PI/180;
      for(let cluster=0;cluster<4;cluster++) {
        const along=((cluster-1.5)*.28)*length;
        const across=(cluster%2?-.56:.42)*width*(.85+.15*Math.sin(phase+cluster));
        const cx=x+along*Math.sin(yaw)+across*Math.cos(yaw);
        const cz=z+along*Math.cos(yaw)-across*Math.sin(yaw);
        placeOnSphere(capital,cx,0,cz,point);
        plantPlot({id:'central_ladera_'+index+'_'+cluster,up:point.clone().normalize(),zone:index===2?'seco':'templado',town:true});
      }
    });
    seed=landscapeSeed;
    const trunkGeo=new THREE.CylinderGeometry(.55,.85,1,5),crownGeo=new THREE.IcosahedronGeometry(1,0);
    const trunkMat=new THREE.MeshStandardMaterial({color:0x62513b,roughness:1});
    const leafMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:1});
    const parkCrown = parkCanopy();
    const conifers = coniferCanopy();
    const conifersFar = new THREE.ConeGeometry(.8, 1.95, 6, 1).toNonIndexed();
    const distantNeedles = new Float32Array(conifersFar.getAttribute('position').count*3).fill(.94);
    conifersFar.setAttribute('color', new THREE.BufferAttribute(distantNeedles,3));
    const brushGeo = new THREE.IcosahedronGeometry(1, 0);
    const brushMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .97 });
    const parkLeaves = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .89, vertexColors: true });
    const forestLeaves = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .91, vertexColors: true });
    const nativeLeaves = new THREE.MeshStandardMaterial({ vertexColors:true,side:THREE.DoubleSide,roughness:.91 });
    animateVegetation(leafMat,'canopy',.31); animateVegetation(brushMaterial,'canopy',.18);
    animateVegetation(parkLeaves,'canopy',.35); animateVegetation(forestLeaves,'canopy',.25);
    animateVegetation(nativeLeaves,'canopy',.32);
    const awayColors = new Float32Array(crownGeo.getAttribute('position').count * 3).fill(1);
    const distantForestCrown = crownGeo.clone();
    distantForestCrown.setAttribute('color', new THREE.BufferAttribute(awayColors, 3));
    const color=new THREE.Color();
    for(const chunk of this.chunks) {
      const make=(geo:THREE.BufferGeometry,mat:THREE.Material,entries:NatureItem[],crown=false)=>{
        if(!entries.length)return undefined;
        const mesh=new THREE.InstancedMesh(geo,mat,entries.length);
        entries.forEach((item,i)=>{
          mesh.setMatrixAt(i,crown?item.crownMatrix!:item.bodyMatrix);
          if(crown) {
            const leafColor = chunk.species?.color ?? (chunk.forest
              ? (chunk.forest.evergreen ? [0x305a45, 0x496f49, 0x57744a] : [0x3d6d48, 0x5b803d, 0x7c8a47])[i % 3]
              : chunk.planted ? (i % 7 === 0 ? 0x9b8c49 : i % 3 === 0 ? 0x687d43 : 0x456e4c)
              : Math.sin(item.up.x * 6 + item.up.z * 4) > .15 ? 0x527749 : 0x778153);
            color.setHex(leafColor);
            color.multiplyScalar(.85+rng()*.3);
            mesh.setColorAt(i,color);
          }
        });
        mesh.receiveShadow=true;mesh.computeBoundingSphere();chunk.group.add(mesh);return mesh;
      };
      chunk.trunk=make(trunkGeo,trunkMat,chunk.trees);
      const forest = chunk.forest;
      if (chunk.species) {
        chunk.detailCanopy=speciesCrown(chunk.species);
        chunk.distantCanopy=chunk.species.crown==='spire' ? conifersFar :
          chunk.species.crown==='palm' ? distantPalmCrown() : distantForestCrown;
        chunk.crown=make(chunk.detailCanopy,nativeLeaves,chunk.trees,true);
      } else if (forest) {
        chunk.detailCanopy = forest.evergreen ? conifers : parkCrown;
        chunk.distantCanopy = distantForestCrown;
        chunk.crown = make(chunk.detailCanopy, forestLeaves, chunk.trees, true);
        // Keep the instance bounds conservative when dropping the detailed canopy.
        if (chunk.crown?.boundingSphere) chunk.crown.boundingSphere.radius += 3;
        if (forest.shrubs.length) {
          const brush = new THREE.InstancedMesh(brushGeo, brushMaterial, forest.shrubs.length);
          brush.name = 'Sotobosque';
          forest.shrubs.forEach(({ up, size }, i) => {
            point.copy(up).multiplyScalar(PLANET_RADIUS + getPlanetElevation(up) + size * .31).sub(chunk.group.position);
            quat.setFromUnitVectors(upright, up).multiply(yaw.setFromAxisAngle(upright, rng() * Math.PI * 2));
            scale.set(size * 1.16, size * (.42 + .16 * rng()), size * .79);
            brush.setMatrixAt(i, bareCaldera(up)?this.zero:matrix.compose(point, quat, scale));
            color.setHex(i % 5 === 0 ? 0x8f8d4d : i % 3 === 0 ? 0x486740 : 0x537348);
            brush.setColorAt(i, color);
          });
          brush.receiveShadow = true;
          brush.computeBoundingSphere();
          chunk.group.add(brush);
          chunk.brush = brush;
        }
      } else {
        chunk.crown = make(chunk.planted ? parkCrown : crownGeo, chunk.planted ? parkLeaves : leafMat, chunk.trees, true);
      }
      if(chunk.rocks.length) {
        chunk.stones={};chunk.stoneBatches=[];
        for(const type of rockTypes) {
          const entries=chunk.rocks.filter(item=>item.stoneType===type);
          if(!entries.length) continue;
          entries.forEach((item,i)=>{item.index=i;});
          const mesh=make(rockGeometry(type),rockMaterial(type),entries)!;
          mesh.name='Bloques de '+type;chunk.stones[type]=mesh;
          chunk.stoneBatches.push({type,mesh,members:entries,lod:2});
        }
      }
    }
    if (typeof document !== 'undefined' && typeof document.createElementNS === 'function')
      void forestBroadleafCanopies().then(canopies => {
        const tones = [0xe6f2dc, 0xf2edd4, 0xcbd9c2, 0xe1e6d2, 0xdfe9d9];
        for (const chunk of this.chunks) {
          if (!chunk.crown) continue;
          if (chunk.species) {
            const species=chunk.species;
            if (species.crown==='palm' || species.crown==='spire') continue;
            chunk.detailCanopy=scanCrownForSpecies(species,canopies.detailed);
            chunk.distantCanopy=canopies.distant;
            chunk.canopyMaterials={near:canopies.detailedMaterial,far:canopies.distantMaterial};
            chunk.crown.geometry=chunk.detailCanopy;chunk.crown.material=canopies.detailedMaterial;
            if(chunk.trunk) {
              chunk.distantWood=chunk.trunk.geometry;chunk.detailedWood=canopies.trunk;
              chunk.trunk.geometry=canopies.trunk;chunk.trunk.material=canopies.bark;
            }
            const tone=new THREE.Color(species.color).lerp(new THREE.Color(0xffffff),.68);
            chunk.trees.forEach((_,i)=>chunk.crown!.setColorAt(i,tone));
            chunk.crown.instanceColor!.needsUpdate=true;
            continue;
          }
          if (chunk.brush) {
            chunk.brush.geometry = canopies.shrub;
            chunk.brush.material = canopies.detailedMaterial;
            for (let i=0; i<chunk.brush.count; i++) chunk.brush.setColorAt(i,color.setHex(tones[(i+2)%tones.length]));
            chunk.brush.instanceColor!.needsUpdate = true;
          }
          if (chunk.forest?.evergreen) {
            chunk.distantCanopy = conifersFar;
            continue;
          }
          if (chunk.trunk) {
            chunk.distantWood = chunk.trunk.geometry;
            chunk.detailedWood = canopies.trunk;
            chunk.trunk.material = canopies.bark;
          }
          chunk.detailCanopy = canopies.detailed;
          chunk.distantCanopy = canopies.distant;
          chunk.canopyMaterials = {near:canopies.detailedMaterial, far:canopies.distantMaterial};
          chunk.crown.geometry = canopies.distant;
          chunk.crown.material = canopies.distantMaterial;
          chunk.trees.forEach((_, i) => chunk.crown!.setColorAt(i, color.setHex(tones[i % tones.length])));
          chunk.crown.instanceColor!.needsUpdate = true;
        }
        this.distantGroves=groupDistantTrees(this.chunks,scene);
        this.timer = 0;
      }).catch(() => { /* Preserve the original streamed cover when the atlas is unavailable. */ });
    // Index immutable root positions once. A low flight only needs the cells
    // around the player, including when it crosses into another forest.
    for (const item of this.items) {
      const p = item.pos;
      const key = this.cellKey(Math.floor(p.x / NATURE_CELL_METERS), Math.floor(p.y / NATURE_CELL_METERS),
        Math.floor(p.z / NATURE_CELL_METERS));
      const cell = this.natureCells.get(key);
      if (cell) cell.push(item);
      else this.natureCells.set(key, [item]);
    }
    this.buildSites(scene);
  }

  private cellKey(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  private collectNearby(player: THREE.Vector3, range: number): void {
    const nearby = this.nearbyItems;
    const radiusSq = range * range;
    const cellSize = NATURE_CELL_METERS;
    for (let x = Math.floor((player.x - range) / cellSize); x <= Math.floor((player.x + range) / cellSize); x++) {
      for (let y = Math.floor((player.y - range) / cellSize); y <= Math.floor((player.y + range) / cellSize); y++) {
        for (let z = Math.floor((player.z - range) / cellSize); z <= Math.floor((player.z + range) / cellSize); z++) {
          const cell = this.natureCells.get(this.cellKey(x, y, z));
          if (cell) for (const item of cell) {
            if (!item.broken && item.pos.distanceToSquared(player) < radiusSq) nearby.push(item);
          }
        }
      }
    }
    nearby.sort((a, b) => a.pos.distanceToSquared(player) - b.pos.distanceToSquared(player));
    if (nearby.length > 140) nearby.length = 140;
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
      const top=site.regionId==='canon_oeste'||site.regionId==='archipielago_este' ? .12 : 0;
      part('pad',0,(top-.36)/2,0,22,.36+top,20,base);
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
    if (this.fallingTrees.length) this.updateFallingTrees(dt);
    this.timer -= dt;
    // A spawn or teleport needs its colliders before the next physics sweep.
    if (!force && this.timer > 0 && this.lastPosition.distanceToSquared(player) < 30 ** 2) return;
    this.lastPosition.copy(player);
    this.timer = 0.2;
    const up=getUpAt(player),alt=player.length()-PLANET_RADIUS-getPlanetElevation(up);
    const viewAngle=Math.max(.45,Math.acos(clamp(PLANET_RADIUS/player.length(),0,1))+.32);
    for(const chunk of this.chunks){
      const dot=chunk.dir.dot(up);chunk.group.visible=dot>Math.cos(Math.min(Math.PI,viewAngle+.56));
      const distanceSq = chunk.group.position.distanceToSquared(player);
      if (chunk.species) chunk.group.visible=distanceSq < (alt<150 ? 540 : 720)**2;
      const shadow = alt < 90 && (chunk.forest ? distanceSq < 290 ** 2 : dot > Math.cos(.5));
      if (chunk.crown && chunk.distantCanopy && chunk.detailCanopy) {
        const detail = chunk.crown.geometry === chunk.detailCanopy;
        const reach=chunk.species ? (detail ? 139 : 116) : (detail ? 265 : 225);
        const close = distanceSq < reach ** 2;
        chunk.crown.geometry = close ? chunk.detailCanopy : chunk.distantCanopy;
        if (chunk.trunk && chunk.detailedWood && chunk.distantWood)
          chunk.trunk.geometry = close ? chunk.detailedWood : chunk.distantWood;
        if (chunk.canopyMaterials) chunk.crown.material = close ? chunk.canopyMaterials.near : chunk.canopyMaterials.far;
        if (chunk.brush) chunk.brush.visible = distanceSq < 260 ** 2 && alt < 70;
      }
      if(chunk.trunk)chunk.trunk.castShadow=shadow;if(chunk.crown)chunk.crown.castShadow=shadow;
      if(chunk.group.visible && chunk.stoneBatches)for(const batch of chunk.stoneBatches){
        // The original six latitude strips span hundreds of metres. A strip centre
        // can be far away while a rock beside the hero still needs its full outline.
        const near=batch.lod===2?95:80, mid=batch.lod===0?185:210;
        let closestSq=Infinity;
        for(const stone of batch.members){
          if(stone.broken)continue;
          closestSq=Math.min(closestSq,stone.pos.distanceToSquared(player));
          if(closestSq<near*near)break;
        }
        const next=closestSq<near*near?2:closestSq<mid*mid?1:0;
        if(next!==batch.lod){batch.lod=next;batch.mesh.geometry=rockGeometry(batch.type,next);}
        batch.mesh.castShadow=shadow && closestSq<100**2;
      }
    }
    for(const grove of this.distantGroves)grove.sync();
    for (const {mesh} of this.meadows) mesh.visible=alt<65 && mesh.position.distanceToSquared(player)<105**2;
    for(let i=0;i<this.sites.length;i++)this.siteVisuals[i].visible=this.sites[i].pos.distanceToSquared(player)<1200*1200;
    const range = Math.min(260, 130 + velocity.length() * .5);
    const candidates = this.nearbyItems;
    candidates.length = 0;
    if (alt < 75) this.collectNearby(player, range);
    const wanted = this.wantedIds;
    wanted.clear();
    for (const item of candidates) wanted.add(item.id);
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
      this.breakNature(item, ev.dir, ev.force >= 46);
      hits++;
    }
    return hits;
  }

  public breakOnContact(id: string, force: number, direction: THREE.Vector3): boolean {
    const item = this.active.get(id);
    if (!item || item.broken || force < (item.kind === 'tree' ? 14 : 44)) return false;
    this.breakNature(item, direction, force >= 46);
    return true;
  }

  public reachableStone(position: THREE.Vector3, reach: number): {id: string; distance: number} | null {
    let nearest = null;
    for (const item of this.active.values()) {
      if (item.kind !== 'rock' || item.broken) continue;
      const delta = this.stoneOffset.subVectors(position, item.pos);
      const height = delta.dot(item.up);
      const lateral = delta.addScaledVector(item.up, -height).length();
      const distance = Math.hypot(Math.max(0, lateral - item.radius * .85),
        Math.max(0, -height, height - item.height));
      if (distance < reach) {
        nearest = {id: item.id, distance};
        reach = distance;
      }
    }
    return nearest;
  }

  public takeStone(id: string): {pos: THREE.Vector3; size: [number, number, number]} | null {
    const item = this.active.get(id);
    if (!item || item.kind !== 'rock' || item.broken) return null;
    this.breakNature(item);
    return {pos: item.pos.clone().addScaledVector(item.up, item.height * .45),
      size: [item.radius * 2, item.height * 1.1, item.radius * 1.6]};
  }

  private breakNature(item: NatureItem, direction?: THREE.Vector3, canStrike = false): void {
    item.broken = true;
    this.broken++;
    this.collision.removeBoxById(item.id);
    this.active.delete(item.id);
    const chunk = this.chunks[item.chunk];
    if (direction && item.kind === 'tree' && this.fallingTrees.length < 12) {
      const heading = direction.clone().addScaledVector(item.up, -direction.dot(item.up));
      if (heading.lengthSq() < .001) heading.set(1, 0, 0).applyQuaternion(item.quat);
      heading.normalize();
      this.fallingTrees.push({ item, pivot: item.pos.clone().sub(chunk.group.position),
        axis: item.up.clone().cross(heading).normalize(), direction: heading, age: 0, canStrike });
    } else {
      this.hideItem(item);
    }
    if (direction) this.onBreak?.(item.pos, item.kind, direction);
  }

  private hideItem(item: NatureItem): void {
    const chunk = this.chunks[item.chunk];
    const body = item.kind === 'tree' ? chunk.trunk! : chunk.stones![item.stoneType!]!;
    body.setMatrixAt(item.index, this.zero);
    body.instanceMatrix.needsUpdate = true;
    if (item.kind === 'tree') {
      chunk.crown!.setMatrixAt(item.index, this.zero);
      chunk.crown!.instanceMatrix.needsUpdate = true;
      chunk.grove?.sync();
    }
  }

  private updateFallingTrees(dt: number): void {
    for (let i = this.fallingTrees.length - 1; i >= 0; i--) {
      const fall = this.fallingTrees[i];
      const { item, pivot } = fall;
      fall.age += dt;
      const t = Math.min(1, fall.age / .75);
      this.fallRotation.makeRotationAxis(fall.axis, t * t * 1.49);
      this.fallPoint.copy(pivot).applyMatrix4(this.fallRotation).negate().add(pivot);
      this.fallRotation.setPosition(this.fallPoint);
      const chunk = this.chunks[item.chunk];
      chunk.trunk!.setMatrixAt(item.index, this.fallTransform.multiplyMatrices(this.fallRotation, item.bodyMatrix));
      chunk.crown!.setMatrixAt(item.index, this.fallTransform.multiplyMatrices(this.fallRotation, item.crownMatrix!));
      chunk.trunk!.instanceMatrix.needsUpdate = chunk.crown!.instanceMatrix.needsUpdate = true;
      chunk.grove?.sync();

      if (t === 1 && fall.canStrike) {
        fall.canStrike = false;
        // Only the first trunk in an impact can carry a second tree down.
        let nearest: NatureItem | undefined;
        let reach = item.height;
        for (const other of this.active.values()) {
          if (other.kind !== 'tree') continue;
          const offset = this.fallPoint.subVectors(other.pos, item.pos);
          const along = offset.dot(fall.direction);
          if (along < 1 || along > reach) continue;
          offset.addScaledVector(fall.direction, -along);
          if (offset.lengthSq() > (1.6 + other.radius) ** 2) continue;
          nearest = other;
          reach = along;
        }
        if (nearest) this.breakNature(nearest, fall.direction);
      }
      if (fall.age >= 1.3) {
        this.hideItem(item);
        this.fallingTrees.splice(i, 1);
      }
    }
  }

  public restore(center?:THREE.Vector3):void {
    for (let i = this.fallingTrees.length - 1; i >= 0; i--) {
      if (!center || this.fallingTrees[i].item.pos.distanceToSquared(center) < 330 ** 2) this.fallingTrees.splice(i, 1);
    }
    for(const item of this.items)if(item.broken&&(!center||item.pos.distanceToSquared(center)<330*330)){
      item.broken=false;const chunk=this.chunks[item.chunk],body=item.kind==='tree'?chunk.trunk!:chunk.stones![item.stoneType!]!;
      body.setMatrixAt(item.index,item.bodyMatrix);body.instanceMatrix.needsUpdate=true;
      if(item.kind==='tree'){chunk.crown!.setMatrixAt(item.index,item.crownMatrix!);chunk.crown!.instanceMatrix.needsUpdate=true;}
    }
    this.broken=this.items.filter(i=>i.broken).length;this.timer=0;
    for(const grove of this.distantGroves)grove.sync();
  }
  public getForestCanopies(id: string): ForestCanopies | undefined {
    const chunk = this.chunks.find(c => c.forest?.id === id);
    if (!chunk) return undefined;
    const scale = new THREE.Vector3();
    return {center: chunk.group.position, trees: chunk.trees.map(tree => {
      scale.setFromMatrixScale(tree.crownMatrix!);
      return {position: tree.pos, crownRadius: Math.sqrt(scale.x * scale.z)};
    })};
  }

  public getForestView(id = 'bruma') {
    const forest = this.chunks.find(chunk => chunk.forest?.id === id);
    if (!forest?.forest) return null;

    const stand = forest.forest;
    const center = stand.center;
    const viewSide = id === 'bruma' ? latLonToDir(4, 22) : getRegionDef('central').centerDir;
    const relative = viewSide.clone().addScaledVector(center, -viewSide.dot(center));
    if (relative.lengthSq() < .001) relative.crossVectors(center, new THREE.Vector3(1, 0, 0));
    relative.normalize();
    const groundDir = center.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(relative, 62).normalize();
    const airDir = center.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(relative, 93).normalize();
    const target = center.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(center) + 4);
    return {
      id, name: stand.name, target: target.toArray(),
      ground: groundDir.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(groundDir) + .55).toArray(),
      air: airDir.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(airDir) + 78).toArray(),
    };
  }

  public debug() {
    return {trees:this.items.filter(i=>i.kind==='tree').length,rocks:this.items.filter(i=>i.kind==='rock').length,
      geology:Object.fromEntries(rockTypes.map(type=>[type,this.items.filter(item=>item.stoneType===type).length])),
      flora: {
        trees:Object.values(TREE_FLORA).flat().map(s=>({name:s.name,form:s.crown,height:s.height,
          placed:this.chunks.reduce((acc,c)=>acc+(c.species===s?c.trees.length:0),0)})),
        ground:Object.entries(GROUND_FLORA).flatMap(([zone,plants])=>plants.map(([name,form,height])=>({zone,name,form,height,
          patches:this.meadows.filter(m=>m.zone===zone).length}))),
        meadows:this.meadows.length,visibleMeadows:this.meadows.filter(m=>m.mesh.visible).length,
      },
      forests: this.chunks.flatMap(chunk => chunk.forest ? [{
        id: chunk.forest.id, name: chunk.forest.name, direction: chunk.dir.toArray(),
        trees: chunk.trees.length, shrubs: chunk.forest.shrubs.length,
        livingTrees: chunk.trees.filter(tree => !tree.broken).length,
        detailed: chunk.group.visible && chunk.crown?.geometry === chunk.detailCanopy,
      }] : []),
      broken:this.broken,fallingTrees:this.fallingTrees.length,activeColliders:this.active.size,siteColliders:this.activeSites.size,
      visibleChunks:this.chunks.filter(c=>c.group.visible).length,
      sites:this.sites.map(s=>({id:s.id,name:s.name,kind:s.kind,region:s.regionId,pos:s.pos.toArray()}))};
  }
  public getBrokenIds():string[]{return this.items.filter(i=>i.broken).map(i=>i.id);}
  public applySavedBroken(ids:string[]):void {
    this.restore();const set=new Set(ids);
    for(const item of this.items)if(set.has(item.id)){
      item.broken=true;this.broken++;this.collision.removeBoxById(item.id);this.active.delete(item.id);
      const chunk=this.chunks[item.chunk],body=item.kind==='tree'?chunk.trunk!:chunk.stones![item.stoneType!]!;
      body.setMatrixAt(item.index,this.zero);body.instanceMatrix.needsUpdate=true;
      if(item.kind==='tree'){chunk.crown!.setMatrixAt(item.index,this.zero);chunk.crown!.instanceMatrix.needsUpdate=true;}
    }
    for(const grove of this.distantGroves)grove.sync();
  }
  public activePickupKind(id: string) { return this.active.get(id)?.kind; }

  public detachPickup(id: string, fromSave: boolean): PickupModel | null {
    const item=this.active.get(id) ?? (fromSave && id.startsWith('nature_') ? (this.items.find(i=>i.id===id) ?? this.displacedPickups.get(id)) : undefined);
    if(!item || (item.broken && !fromSave)) return null;
    const chunk=this.chunks[item.chunk];
    const tree=item.kind==='tree';
    const visual=new THREE.Group();
    const disposed:THREE.Material[]=[];
    const basis=new THREE.Matrix4().compose(item.pos.clone().sub(chunk.group.position),item.quat,new THREE.Vector3(1,1,1)).invert();
    const part=(batch:THREE.InstancedMesh|undefined, matrix:THREE.Matrix4, geometry:THREE.BufferGeometry, material:THREE.Material|THREE.Material[])=>{
      const tint=new THREE.Color(0xffffff);
      if(item.index>=0 && batch?.instanceColor) batch.getColorAt(item.index,tint);
      const coated=(source:THREE.Material)=>{
        const mat=source.clone() as THREE.MeshStandardMaterial;
        if(mat.color) mat.color.multiply(tint);
        mat.onBeforeCompile=source.onBeforeCompile;
        mat.customProgramCacheKey=source.customProgramCacheKey.bind(source);
        disposed.push(mat);return mat;
      };
      const mesh=new THREE.Mesh(geometry,Array.isArray(material)?material.map(coated):coated(material));
      new THREE.Matrix4().multiplyMatrices(basis,matrix).decompose(mesh.position,mesh.quaternion,mesh.scale);
      mesh.castShadow=mesh.receiveShadow=true;
      visual.add(mesh);
    };
    if(tree) {
      const source=chunk.trunk ? chunk : this.chunks.find(c=>c.trunk)!;
      part(source.trunk,item.bodyMatrix,source.detailedWood??source.trunk!.geometry,source.trunk!.material);
      part(source.crown,item.crownMatrix!,source.detailCanopy??source.crown!.geometry,source.canopyMaterials?.near??source.crown!.material);
    } else {
      const type=item.stoneType!;
      part(chunk.stones?.[type],item.bodyMatrix,rockGeometry(type),rockMaterial(type));
    }
    if(item.index>=0) {
      if(!item.broken) this.broken++;
      item.broken=true;this.hideItem(item);
    }
    this.collision.removeBoxById(id);this.active.delete(id);
    const r=item.radius,h=item.height;
    return {shape:item.kind,visual,base:item.pos,orientation:item.quat,centerY:h*(tree?.31:.45),
      half:tree?new THREE.Vector3(r,h*.31,r):new THREE.Vector3(r,h*.55,r*.8),
      mass:tree?Math.max(.2,Math.PI*r*r*h*.56):Math.max(.4,4/3*Math.PI*r*r*.8*h*.55*2.4),
      material:tree?'wood':'concrete',dispose:()=>disposed.forEach(mat=>mat.dispose())};
  }

  public restorePickup(id: string) {
    const item=this.items.find(i=>i.id===id);
    if(!item?.broken) return;
    const chunk=this.chunks[item.chunk];
    const body=item.kind==='tree'?chunk.trunk!:chunk.stones![item.stoneType!]!;
    body.setMatrixAt(item.index,item.bodyMatrix);body.instanceMatrix.needsUpdate=true;
    if(item.crownMatrix){chunk.crown!.setMatrixAt(item.index,item.crownMatrix);chunk.crown!.instanceMatrix.needsUpdate=true;}
    chunk.grove?.sync();
    item.broken=false;this.broken--;this.timer=0;
  }

  public sample(kind:'tree'|'rock'='tree', forestId?: string) {
    const source = forestId ? this.chunks.find(chunk => chunk.forest?.id === forestId)
      : null;
    if (forestId && !source) return undefined;
    return (source ? (kind === 'tree' ? source.trees : source.rocks) : this.items)
      .find(item => item.kind === kind && !item.broken);
  }
}
