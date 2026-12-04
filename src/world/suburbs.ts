import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CityId } from '../types';
import { getProceduralTextures } from '../graphics/textures';
import { makeFrontage, type FrontageStyle } from '../graphics/frontage';
import { CITIES, PLANET_RADIUS, footprintGround, getPlanetElevation, originalCityRadius, placeOnSphere } from './planet';
import type { RegionManager } from './regionManager';
import type { DestructibleSystem } from './destructibles';
import { getHighwayProfiles, makeRoadCell, makeHighwayCollider, makeHighwayGeometry, type HighwayProfile } from './roads';
import { WORLD_SITE_SPECS } from './worldSiteSpecs';
import { CollisionWorld } from './collision';
import { buildDistrictRoof, type RoofForm } from './districtRoofs';
import type { BuildingInteriors } from './buildingInteriors';
import { addShopFront } from './shopFront';
import type { NpcSystem } from '../gameplay/npcSystem';

type Point = [number, number];
interface Street { points: Point[]; bridge: boolean }
export interface SuburbanDistrict {
  regionId: CityId; baseAreaM2: number; areaM2: number;
  roads: Street[]; parks: Point[];
  buildings: { id: string; x: number; z: number; width: number; depth: number; height: number; yaw: number; roof: RoofForm }[];
}

const tau = Math.PI * 2;
const up = new T.Vector3(0,1,0);
const capArea = (radius: number) => 4 * Math.PI * (PLANET_RADIUS * Math.sin(radius / (2 * PLANET_RADIUS))) ** 2;
const styles: FrontageStyle[] = ['limestone','brick','terracotta','slate'];
const reservations: Partial<Record<CityId, [number,number,number][]>> = {
  central: [[244,94,85], [0,-226,96]], nova_austral: [[-179,-12,74]],
  costa_ambar: [[176,177,63]], altos_de_lumbre: [[220,-125,58]],
  // Keep the approach, the throwable rocks and the colossus clear of new lots.
  forja_sur: [[-166,140,48]], vertice_norte: [[-64,-169,50]],
};
const gates: Partial<Record<CityId, [angle: number, distance: number][]>> = {
  central: [[0,193],[Math.PI,194]],
  puerto_delta: [[0,60]], cumbre_alta: [[Math.PI,135]], vertice_norte: [[Math.PI / 2,90]],
  bazar_alba: [[-Math.PI / 2,122]], estacion_meridiana: [[Math.PI,123]], forja_sur: [[0,121]],
};

export function buildSuburbs(regions: RegionManager, destruction: DestructibleSystem, asphalt: T.Material, interiors?:BuildingInteriors, npcs?:NpcSystem): SuburbanDistrict[] {
  const walkMaterial=new T.MeshStandardMaterial({map:getProceduralTextures().asphaltSidewalk,color:0xc6baab,roughness:.96});
  const facades = styles.map(style => makeFrontage(style,3.95,.5));
  const concrete = new T.MeshStandardMaterial({color:0xffffff,roughness:.87});
  const cube = new T.BoxGeometry();
  const roadway=asphalt.clone();
  roadway.polygonOffset=true;roadway.polygonOffsetFactor=-1;roadway.polygonOffsetUnits=-2;
  const allHighways = getHighwayProfiles().flatMap(road => road.stations.map(s => s.center));
  return CITIES.filter(city=>city.id!=='zona_pruebas').map((city, cityIndex) => {
    const region = regions.getRegion(city.id), frame = region.def.frame;
    const shopStyles=new Set<FrontageStyle>();
    const report: SuburbanDistrict = {regionId:city.id,baseAreaM2:capArea(originalCityRadius(city.id)),
      areaM2:capArea(city.radiusM),roads:[],buildings:[],parks:[]};
    const limit = PLANET_RADIUS * Math.tan(city.radiusM / PLANET_RADIUS);
    const ring = limit - 33;
    const point = (x:number,z:number, elevation = 0, rotation?:T.Quaternion) => {
      const result = new T.Vector3();
      placeOnSphere(frame,x,elevation,z,result,rotation);
      return result;
    };
    const roads: T.BufferGeometry[] = [];
    const courts: T.BufferGeometry[]=[];
    const corners:T.Vector3[]=[];
    const finishEdges:(()=>void)[]=[];
    const furnishings: {matrix:T.Matrix4;color:number}[] = [];
    const localHighways = allHighways.filter(p=>p.distanceToSquared(frame.origin)<(limit+40)**2)
      .map(p=>({x:PLANET_RADIUS*p.dot(frame.right)/p.dot(frame.up),z:PLANET_RADIUS*p.dot(frame.forward)/p.dot(frame.up),h:p.length()-PLANET_RADIUS}));
    const blocked = [...(reservations[city.id] ?? []),
      ...WORLD_SITE_SPECS.filter(s=>s[0]===city.id).map(s=>[s[1],s[2],26])];
    const fixture = (p:T.Vector3,q:T.Quaternion,w:number,h:number,d:number,color:number) =>
      furnishings.push({matrix:new T.Matrix4().compose(p,q,new T.Vector3(w,h,d)),color});
    function street(name:string, coordinates:Point[], isRing:boolean, connectOuter = false) {
      const profile: HighwayProfile = {id:'bulevar_'+city.id+'_'+name,from:city.id,to:city.id,stations:[]};
      const heights:number[] = [];
      const grounds:number[] = [];
      const widths: number[] = [];
      const closedCount = coordinates.length-1;
      coordinates.forEach(([x,z],i) => {
        const previous=coordinates[i===0 && isRing ? closedCount-1 : Math.max(0,i-1)];
        const next=coordinates[isRing && i===closedCount ? 1 : Math.min(closedCount,i+1)];
        const dx=next[0]-previous[0],dz=next[1]-previous[1],l=Math.hypot(dx,dz);
        const side = isRing ? 5.8 : 4.7;
        const center=point(x,z),left=point(x-side*dz/l,z+side*dx/l),right=point(x+side*dz/l,z-side*dx/l);
        const ground=getPlanetElevation(center.clone().normalize());
        grounds.push(ground);
        let required=Math.max(left.length()-PLANET_RADIUS,right.length()-PLANET_RADIUS,ground) + .19;
        if (ground < 1.5) required=Math.max(required,4.8);
        if (isRing) {
          for (const road of localHighways) if ((x-road.x)**2+(z-road.z)**2<12**2) required=Math.max(required,road.h+6.5);
        }
        heights.push(required);
        widths.push(side);
        const prev=profile.stations[i-1];
        profile.stations.push({center,left,right,bridge:false,distanceM:prev ? prev.distanceM+center.distanceTo(prev.center) : 0});
      });
      // Match the elevation of the receiving boulevard at feeder intersections. Smooth slopes
      // in both directions, including the wraparound at the far side of the city.
      if (connectOuter && outerProfile) {
        const last=profile.stations.at(-1)!;
        const node=outerProfile.stations.reduce((a,b)=>a.center.distanceToSquared(last.center)<b.center.distanceToSquared(last.center)?a:b);
        heights[closedCount]=node.center.length()-PLANET_RADIUS;
      }
      // Check the interior of each ribbon. A terrain triangle can crest between the
      // stations, or across a lane even if all four edges appear clear.
      const probe=new T.Vector3(), left=new T.Vector3(),right=new T.Vector3();
      for(let i=0;i<closedCount;i++) {
        const a=profile.stations[i],b=profile.stations[i+1];
        const samples=Math.ceil((b.distanceM-a.distanceM)/1.25);
        let lift=0;
        for(let j=0;j<=samples;j++) {
          const t=j/samples;
          left.lerpVectors(a.left,b.left,t);right.lerpVectors(a.right,b.right,t);
          const grade=T.MathUtils.lerp(heights[i],heights[i+1],t);
          for(let across=0;across<=6;across++) {
            probe.lerpVectors(left,right,across/6).normalize();
            lift=Math.max(lift,getPlanetElevation(probe)+.16-grade);
          }
        }
        heights[i]+=lift;heights[i+1]+=lift;
      }
      for(let pass=0;pass<(isRing?2:1);pass++) {
        for(let i=1;i<=closedCount;i++) heights[i]=Math.max(heights[i],heights[i-1]-.12*(profile.stations[i].distanceM-profile.stations[i-1].distanceM));
        if (isRing) heights[0]=heights[closedCount]=Math.max(heights[0],heights[closedCount]);
        for(let i=closedCount-1;i>=0;i--) heights[i]=Math.max(heights[i],heights[i+1]-.12*(profile.stations[i+1].distanceM-profile.stations[i].distanceM));
        if (isRing) heights[0]=heights[closedCount]=Math.max(heights[0],heights[closedCount]);
      }
      let current: Street | undefined;
      for(let i=0;i<profile.stations.length;i++) {
        const station=profile.stations[i], height=PLANET_RADIUS+heights[i];
        station.center.setLength(height);station.left.setLength(height);station.right.setLength(height);
        station.bridge=heights[i]-grounds[i]>2;
      }
      if (connectOuter) corners.push(profile.stations[closedCount].center);
      if (name.startsWith('travesia_')) {
        const middle=Math.floor(closedCount/2);
        const center=profile.stations[middle].center.clone();
        if (closedCount%2) center.lerp(profile.stations[middle+1].center,.5);
        corners.push(center);
        // Four sets of stripes sit on their own approach deck, before the junction.
        const delta=profile.stations[middle+1].center.clone().sub(profile.stations[middle].center).normalize();
        const right=profile.stations[middle].right.clone().sub(profile.stations[middle].left).normalize();
        const normal=center.clone().normalize(), basis=new T.Matrix4();
        for(const [along,across] of [[delta,right],[right,delta]]) {
          const lateral=normal.clone().cross(along).normalize();
          const q=new T.Quaternion().setFromRotationMatrix(basis.makeBasis(lateral,normal,along));
          for(const sign of [-1,1]) for(let stripe=-3;stripe<=3;stripe++)
            fixture(center.clone().addScaledVector(along,sign*7.7).addScaledVector(across,stripe*.91)
              .addScaledVector(normal,.048),q,.44,.024,1.8,0xe0daca);
        }
      }
      roads.push(makeHighwayGeometry(profile));
      for(let i=0;i<closedCount;i++) {
        const a=profile.stations[i], b=profile.stations[i+1];
        const collider=makeHighwayCollider(profile,i);
        regions.addStaticCollider(city.id,collider);
        const mid=a.center.clone().lerp(b.center,.5),q=collider.quat,normal=mid.clone().normalize();
        const along=a.center.distanceTo(b.center), bridge=a.bridge||b.bridge;
        if (!current || current.bridge!==bridge) {
          current={points:[coordinates[i]],bridge};report.roads.push(current);
        }
        current.points.push(coordinates[i+1]);
        // Buildings and streets are placed first. Cut the actual curb and parapet spans
        // wherever a later street joins the deck, keeping both the mesh and collider open.
        finishEdges.push(()=>{
          for(const edge of ['left','right'] as const) {
            const first=a[edge],last=b[edge], dir=last.clone().sub(first);
            const length=dir.length();dir.divideScalar(length);
            let pieces:number[][]=[[0,length]];
            for(const corner of corners) {
              if(corner.distanceToSquared(mid)>(length*.5+13)**2) continue;
              const delta=corner.clone().sub(first),along=delta.dot(dir);
              const crossSq=delta.lengthSq()-along*along;
              if(crossSq>=7.15**2) continue;
              const half=Math.sqrt(7.15**2-crossSq),lo=along-half,hi=along+half;
              pieces=pieces.flatMap(([low,high])=>lo>=high||hi<=low ? [[low,high]] :
                [[low,Math.max(low,lo)],[Math.min(high,hi),high]].filter(([u,v])=>v-u>.12));
            }
            for(const [n,[lo,hi]] of pieces.entries()) {
              const curb=first.clone().addScaledVector(dir,(lo+hi)*.5);
              const radial=curb.clone().normalize(), side=new T.Vector3(edge==='left' ? -1 : 1,0,0).applyQuaternion(q);
              fixture(curb.clone().addScaledVector(side,-.58).addScaledVector(radial,.09),q,1.18,.18,hi-lo+.007,0xabaaa1);
              if(bridge) {
                fixture(curb.clone().addScaledVector(radial,.8),q,.19,.20,hi-lo+.018,0x627274);
                fixture(first.clone().addScaledVector(dir,lo).addScaledVector(radial,.4),q,.17,.8,.20,0x657270);
                regions.addStaticCollider(city.id,CollisionWorld.makeOrientedBox({id:profile.id+'_parapeto_'+i+edge+n,
                  center:curb.clone().addScaledVector(radial,.49),quat:q,hx:.12,hy:.48,hz:(hi-lo)*.5,
                  surface:'metal',isSolid:true,tag:'prop'}));
              } else if(edge==='right' && i%(isRing?5:3)===1 && hi-lo>3) {
                const post=curb.clone().addScaledVector(side,-.54);
                fixture(post.clone().addScaledVector(radial,2.25),q,.13,4.5,.13,0x46585b);
                fixture(post.clone().addScaledVector(radial,4.44).addScaledVector(side,-.38),q,1.02,.17,.35,0xd3c7a3);
                if(i%10===1) {
                  const seat=post.clone().addScaledVector(side,1.18);
                  fixture(seat.clone().addScaledVector(radial,.49),q,.52,.23,1.72,0x925f40);
                  for(const offset of [-.56,.56]) fixture(seat.clone().addScaledVector(radial,.19)
                    .addScaledVector(dir,offset),q,.39,.38,.12,0x596066);
                }
              }
            }
          }
        });
        if(bridge) {
          fixture(mid.clone().addScaledVector(normal,-.51),q,widths[i]*2-.18,.52,along+.05,0x8c9695);
          if(i%2===0) {
            const span=heights[i]-grounds[i];
            if(span>2) fixture(a.center.clone().addScaledVector(a.center.clone().normalize(),-span*.5),q,2.2,span,1.65,0x939b97);
          }
        }
      }
      return profile;
    }
    let outerProfile: HighwayProfile | undefined;
    const ringSteps=144;
    const ringPoint = (angle:number,r:number):Point=>[Math.sin(angle)*r,Math.cos(angle)*r];
    outerProfile=street('ronda',Array.from({length:ringSteps+1},(_,i)=>ringPoint(tau*i/ringSteps,ring)),true);
    const entrances=gates[city.id] ?? [[0,157],[Math.PI,157]];
    for(const [angle,start] of entrances) {
      const count=Math.ceil((ring-start)/12);
      street('enlace_'+Math.round(angle*100),Array.from({length:count+1},(_,i)=>ringPoint(angle,start+(ring-start)*i/count)),false,true);
    }
    // The original neighbourhoods, encounter stages and municipal greenways reserve their occupied footprints.
    const historic: [number,number,number][]=[];
    function reserve(p:T.Vector3, radius:number) {
      const scale=PLANET_RADIUS/p.dot(frame.up);
      const x=p.dot(frame.right)*scale,z=p.dot(frame.forward)*scale;
      if(Math.hypot(x,z)+radius > limit*.40) historic.push([x,z,radius]);
    }
    for(const c of region.staticColliders) {
      if (c.id.includes('bulevar_')) continue;
      reserve(c.worldCenter,Math.hypot(c.maxX-c.minX,c.maxZ-c.minZ)/2);
    }
    for(const item of destruction.items.values()) if(item.regionId===city.id)
      reserve(item.basePos,Math.hypot(item.halfExtents.x,item.halfExtents.z));
    const conflicts=(points:number[][],x:number,z:number,clearance:number)=>
      points.some(([a,b,r])=>(x-a)**2+(z-b)**2 < (clearance+r)**2);
    const streetClear=(x:number,z:number,clearance:number)=>
      !blocked.some(([a,b,r])=>Math.hypot(a-x,b-z)<r+clearance) &&
      !conflicts(historic,x,z,clearance) &&
      !localHighways.some(p=>(x-p.x)**2+(z-p.z)**2<(clearance+8.5)**2);
    const occupied:number[][]=[];
    const newLanes:Point[]=[];
    function addLot(x:number,z:number,a:number,width:number,depth:number,row:number,i:number,park=false) {
        const clearance=Math.hypot(width,depth)/2 + .6;
        if (!streetClear(x,z,clearance) || conflicts(occupied,x,z,clearance) ||
          newLanes.some(([lx,lz])=>(x-lx)**2+(z-lz)**2<(clearance+4.85)**2)) return;
        const q=new T.Quaternion(),origin=new T.Vector3();
        const elev=placeOnSphere(frame,x,0,z,origin,q,a, true);
        if(elev<2) return;
        const normal=origin.clone().normalize();
        const [low,high]=footprintGround(origin,q,width+.22,depth+.22);
        if(elev+low<.95 || high-low>3.4) return;
        occupied.push([x,z,clearance]);
        if(park) {report.parks.push([x,z]);return;}
        const floors=1+((i+row+cityIndex)%3),height=3.45+floors*3.05;
        const sector=Math.floor(((Math.atan2(x,z)+tau)%tau)/tau*4);
        const id='ensanche_'+sector+'_'+city.id+'_'+row+'_'+i;
        const finishIndex=(Math.floor(i/4)+cityIndex+row)%facades.length, finish=facades[finishIndex],style=styles[finishIndex];
        const openShop=!!interiors && (id==='ensanche_0_central_2_1' || !shopStyles.has(style));
        const rise=high+.115, floor=-.5;
        origin.addScaledVector(normal,rise);
        const panel=(face:string,col:number,y:number,px:number,pz:number,w:number,h:number,d:number,material:T.Material) => {
          const position=new T.Vector3(px,y+h/2,pz).applyQuaternion(q).add(origin);
          destruction.addWallModuleOnFrame(frame,city.id,id+'_'+face+'_0_'+col,city.id,0,0,0,w,h,d,0xffffff,
            'reinforced_concrete',material,{position,quaternion:q});
        };
        // A single destructible plinth runs below the doorway on the downhill side.
        // Keeping its top level also preserves the intended door and display proportions.
        const footing=Math.min(floor,low-rise-.22);
        if(openShop || footing<floor-.06) panel('foundation',0,footing,0,0,width+.22,-footing-.035,depth+.22,finish.cap);
        // An entrance and individual window bays can be punched through independently.
        const front=row%2 ? -1 : 1;
        const lotShape=Math.abs(Math.round(x/13)*7+Math.round(z/17)*11+cityIndex)%7;
        const terraced=floors>=2 && lotShape<4;
        const terraceY=terraced ? height-3.05 : height;
        for(const sign of [-1,1]) {
          const face=sign<0?'front':'back';
          if (sign===front) {
            if(openShop && interiors) {
              addShopFront(destruction,interiors,frame,city.id,region.group,id,origin,q,front,width,depth,style,i+row,npcs);
              shopStyles.add(style);
            } else {
              for(let col=0;col<3;col++) panel(face,col,floor,(col-1)*width/3,sign*depth/2,width/3,3.45-floor,.42,
                col===1 ? finish.door : finish.display);
            }
            panel(face,3,3.45,0,sign*depth/2,width,terraceY-3.45,.42,terraceY-3.45<4.2 ? finish.singleFloor : finish.upper);
          } else {
            panel(face,0,floor,0,sign*depth/2,width,terraceY-floor,.42,finish.upper);
          }
          panel(sign<0?'left':'right',0,floor,sign*width/2,0,.42,terraceY-floor,depth,finish.upper);
        }
        const roofStyle=Math.abs(Math.round(x/7)*13+Math.round(z/11)*3+cityIndex+row)%12;
        let roof:{form:RoofForm;rise:number};
        if (terraced) {
          const w=width*(lotShape<2?.61:.77), d=depth*(lotShape%2?.65:.81);
          const cx=(lotShape%2?1:-1)*(width-w)*.43, cz=-front*(depth-d)*.44;
          const upperFinish=facades[(cityIndex+lotShape)%facades.length];
          panel('terrace_roof',0,terraceY-.18,0,0,width+.25,.29,depth+.25,finish.roof);
          for (const sign of [-1,1]) {
            panel(sign<0?'attic_front':'attic_back',0,terraceY,cx,cz+sign*d/2,w,3.05,.35,upperFinish.singleFloor);
            panel(sign<0?'attic_left':'attic_right',0,terraceY,cx+sign*w/2,cz,.35,3.05,d,upperFinish.singleFloor);
          }
          roof=buildDistrictRoof(destruction,frame,city.id,id,origin,q,cx,cz,height,w,d,roofStyle,upperFinish.roof);
          const parapetLength=width*.59;
          panel('terrace_back',0,terraceY+.11,-cx*.55,front*(depth/2-.10),parapetLength,.73,.25,finish.cap);
        } else {
          roof=buildDistrictRoof(destruction,frame,city.id,id,origin,q,0,0,height,width,depth,roofStyle,finish.roof);
        }
        const facadeKey=id+'_'+(front<0?'front':'back')+'_0_';
        const facing=front<0 ? Math.PI : 0;
        if (row>=2 && i%3===1) {
          const display=destruction.items.get(facadeKey+'1')!;
          destruction.facadeFittings.attach('canopy',display,openShop?0:facing,2.8-(openShop?3.11:(floor+3.45)/2),.22,width/11);
        } else if ((row+i)%4===2) {
          const apartment=destruction.items.get(facadeKey+'3')!;
          destruction.facadeFittings.attach('balcony',apartment,facing,-(terraceY-3.45)*.30,.22,Math.min(1.5,width/10));
        }
        if (roof.form==='azotea' && (row+i)%6===0) {
          const roof=destruction.items.get(id+'_roof_0_0')!;
          destruction.facadeFittings.attach('plant',roof,0,.185,-depth*.20);
        } else if (roof.form==='azotea' && (row+i)%6===2) {
          const roof=destruction.items.get(id+'_roof_0_0')!;
          const offset=Math.min(1.3,Math.max(0,roof.halfExtents.z-1.1));
          destruction.facadeFittings.attach('skylight',roof,0,roof.halfExtents.y,offset);
        }
        // Cast small flagstone courts on the terrain so shops and houses have a paved
        // threshold leading to the street, including where the verge slopes down.
        const reach=row===0 ? 18.6 : row===1 ? 13.7 : row===41 ? 14.6 : 9.9;
        const w=width+(row<2?1.6:3.2), side=new T.Vector2(Math.cos(a),-Math.sin(a));
        const direction=new T.Vector2(Math.sin(a),Math.cos(a));
        const start=front>0 ? -depth*.5-1.1 : -reach;
        const end=front>0 ? reach : depth*.5+1.1;
        const quad=new T.PlaneGeometry(w,end-start,Math.ceil(w/5),Math.ceil((end-start)/5));
        const vs=quad.getAttribute('position'),uv=quad.getAttribute('uv');
        for(let vertex=0;vertex<vs.count;vertex++){
          const across=vs.getX(vertex),along=(start+end)*.5-vs.getY(vertex);
          const p=point(x+side.x*across+direction.x*along,z+side.y*across+direction.y*along,.067);
          vs.setXYZ(vertex,p.x,p.y,p.z);uv.setXY(vertex,across/4,along/4);
        }
        // The shop threshold and ground path meet in a walkable ramp. Use the shell's own
        // frame (not a second map projection) so its sill and the landing share vertices.
        const near=depth*.5+.16, far=Math.max(near+2.2,reach-.6);
        const entryWidth=Math.min(3.2,width/3);
        const midLevel=new T.Vector3(0,0,front*(near+far)*.5).applyQuaternion(q).add(origin);
        const terrainAtMid=PLANET_RADIUS+getPlanetElevation(midLevel.clone().normalize());
        const count=high-low<.30 && Math.abs(terrainAtMid-midLevel.length())<.30 ? 1 : Math.max(2,Math.ceil((far-near)/1.6));
        const lane:number[]=[],tex:number[]=[],indices:number[]=[];
        let previous:T.Vector3[]=[];
        for(let k=0;k<=count;k++) {
          const t=k/count,dist=T.MathUtils.lerp(near,far,t);
          const edge=[-1,1].map(sign=>{
            const p=new T.Vector3(sign*entryWidth*.5,0,front*dist).applyQuaternion(q).add(origin);
            const flat=p.length(),n=p.clone().normalize();
            const ground=PLANET_RADIUS+getPlanetElevation(n)+.12;
            return p.setLength(Math.max(ground,T.MathUtils.lerp(flat+.012,ground,t)));
          });
          const across=edge[0].clone();
          let crest=0;
          for(const lateral of [.25,.5,.75]) {
            across.lerpVectors(edge[0],edge[1],lateral);
            const length=across.length();
            crest=Math.max(crest,PLANET_RADIUS+getPlanetElevation(across.normalize())+.10-length);
          }
          if(crest>0)for(const p of edge)p.setLength(p.length()+crest);
          if(front<0)edge.reverse();
          edge.forEach((p,i)=>{lane.push(p.x,p.y,p.z);tex.push(i,t*(far-near)/entryWidth);});
          if(k) {
            const v=(k-1)*2;indices.push(v,v+2,v+1,v+2,v+3,v+1);
            const c=makeRoadCell(id+'_acceso_'+k,previous[0],previous[1],edge[0],edge[1]);
            c.surface='concrete';regions.addStaticCollider(city.id,c);
          }
          previous=edge;
        }
        const entry=new T.BufferGeometry();entry.setAttribute('position',new T.Float32BufferAttribute(lane,3));
        entry.setAttribute('uv',new T.Float32BufferAttribute(tex,2));entry.setIndex(indices);entry.computeVertexNormals();courts.push(entry);
        quad.computeVertexNormals();courts.push(quad);
        report.buildings.push({id,x,z,width,depth,height:height+rise+roof.rise,yaw:a,roof:roof.form});
    }
    const ringPointAt=(angle:number,r:number,lateral:number):Point=>[
      Math.sin(angle)*r+Math.cos(angle)*lateral,Math.cos(angle)*r-Math.sin(angle)*lateral];
    type Block={angle:number; radius:number; row:number; lane:number};
    const blocks:Block[]=[];
    const southernLinks:{angle:number;point:Point;sector:number}[]=[];
    const line=(a:Point,b:Point,step=10):Point[]=>{
      const steps=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/step);
      return Array.from({length:steps+1},(_,i)=>[a[0]+(b[0]-a[0])*i/steps,a[1]+(b[1]-a[1])*i/steps]);
    };
    // Fan short cross streets out of collector roads. Choose dry, unoccupied sectors;
    // stagger the depth of each block so the skyline follows the relief and old neighbourhoods.
    for(let sector=0;sector<8;sector++) {
      for(const shift of [0,-.17,.19]) {
        const angle=(sector+.52)*tau/8+shift;
        const radius=ring*(sector%2===0?.61:.66);
        const stem=line(ringPoint(angle,radius-23),ringPoint(angle,ring));
        const free=stem.every(([x,z])=>streetClear(x,z,6) && getPlanetElevation(point(x,z).normalize())>1.2);
        if(!free || entrances.some(([gate])=>Math.cos(gate-angle)>.965)) continue;
        const branches:{lane:number;center:number;points:Point[]}[]=[];
        for (let lane=0;lane<2;lane++) {
          const center=radius+lane*46,half=40+((sector+lane)%3)*7;
          const points=line(ringPointAt(angle,center,-half),ringPointAt(angle,center,half));
          if(points.every(([x,z])=>streetClear(x,z,5.5) && getPlanetElevation(point(x,z).normalize())>1.2))
            branches.push({lane,center,points});
        }
        const joinsSouth=city.id==='central' && (sector===0 || sector===7);
        // Build a collector only where it serves a block or closes an existing road loop.
        if(!branches.length && !joinsSouth) continue;
        const start=joinsSouth ? radius-23 : branches[0].center;
        const access=start===radius-23 ? stem : [ringPoint(angle,start),...stem.filter(([x,z])=>Math.hypot(x,z)>start+.1)];
        street('colector_'+sector,access,false,true);
        newLanes.push(...access);corners.push(point(...access[0]));
        if(joinsSouth)southernLinks.push({angle,point:access[0],sector});
        for(const {lane,center,points} of branches) {
          street('travesia_'+sector+'_'+lane,points,false);
          newLanes.push(...points);
          blocks.push({angle,radius:center,row:sector,lane});
        }
        break;
      }
    }
    const gateways:{road:HighwayProfile;side:number}[]=[];
    for(const link of southernLinks) {
      const west=link.sector===7;
      // Complete the routes seen from the southern flight approach. The western arm
      // feeds Avenida Central, and the eastern arm continues the existing 105 m street.
      const controls:Point[]=west ? [[0,200],[-32,200],[-62,201],[-78,209],link.point]
        : [[105,124],[105,146],[99,173],link.point];
      const path=new T.CatmullRomCurve3(controls.map(([x,z])=>new T.Vector3(x,0,z)),false,'centripetal');
      const points:Point[]=path.getSpacedPoints(Math.ceil(path.getLength()/6)).map(p=>[p.x,p.z]);
      const road=street(west?'union_poniente':'union_levante',points,false);
      corners.push(road.stations[0].center,road.stations.at(-1)!.center);
      newLanes.push(...points);gateways.push({road,side:west?0:1});
    }
    for(const {road,side} of gateways) {
      for(let n=3;n<road.stations.length-2;n+=4) {
        const c=road.stations[n].center, d=road.stations[n+1].center;
        const x=PLANET_RADIUS*c.dot(frame.right)/c.dot(frame.up),z=PLANET_RADIUS*c.dot(frame.forward)/c.dot(frame.up);
        const angle=Math.atan2(PLANET_RADIUS*d.dot(frame.right)/d.dot(frame.up)-x,PLANET_RADIUS*d.dot(frame.forward)/d.dot(frame.up)-z);
        for(const sign of [-1,1]) {
          const curb=14.4*sign;
          addLot(x+Math.cos(angle)*curb,z-Math.sin(angle)*curb,angle+sign*Math.PI/2,11.2,9.2,43+2*side,n+(sign>0?100:0));
        }
      }
    }
    for(const block of blocks) {
      for(const side of [-1,1]) for(const sign of [-1,1]) for(let sequence=0;sequence<3;sequence++) {
        const wide=sequence===1?14:10,deep=10+((block.row+sequence)%3)*1.3;
        const offset=15+sequence*17.6,[x,z]=ringPointAt(block.angle,block.radius+side*(14.8+sequence*.48),sign*offset);
        const row=2+block.row*4+block.lane*2+(side>0?1:0), index=sequence+(sign>0?3:0);
        const park=(block.row+sequence+block.lane)%7===4 && side<0 && sign<0;
        addLot(x,z,block.angle,wide,deep,row,index,park);
      }
    }
    // Boulevards have long landscaped sections between the denser streets above.
    for(let row=0;row<2;row++) {
      const r=ring+(row?20:-25), count=Math.floor(tau*r/39);
      for(let i=0;i<count;i++) {
        const a=tau*(i+.35+row*.23)/count, [x,z]=ringPoint(a,r);
        if (entrances.some(([angle])=>Math.cos(a-angle)>0 && Math.abs(Math.sin(a-angle)*r)<22)) continue;
        if(i%7===0 && row===1) continue;
        const dense=blocks.some(b=>Math.cos(a-b.angle)>.975);
        addLot(x,z,a,10+(i*7+cityIndex)%10,9+(i*3+cityIndex)%7,row,i,i%8===3||(!dense&&i%5===1));
      }
    }
    // Front existing approach roads between the downtown blocks and new junctions.
    // Only build along low embankments where an entrance can actually meet the pavement.
    let frontageSequence=0;
    for(const highway of getHighwayProfiles()) {
      for(let station=2;station<highway.stations.length-1;station+=5) {
        const center=highway.stations[station].center;
        if(center.distanceToSquared(frame.origin)>(ring*.85)**2 || center.distanceToSquared(frame.origin)<120**2) continue;
        if(highway.stations[station].bridge) continue;
        const projected=(p:T.Vector3):Point=>[PLANET_RADIUS*p.dot(frame.right)/p.dot(frame.up),PLANET_RADIUS*p.dot(frame.forward)/p.dot(frame.up)];
        const [x,z]=projected(center),[nx,nz]=projected(highway.stations[station+1].center);
        const angle=Math.atan2(nx-x,nz-z),sideX=Math.cos(angle),sideZ=-Math.sin(angle);
        for(const side of [-1,1]) {
          const targetX=x+sideX*24*side, targetZ=z+sideZ*24*side;
          const id=frontageSequence++;
          const yaw=angle+side*Math.PI/2;
          addLot(targetX,targetZ,yaw,13+(id%3)*1.4,9.6,41,id,id%7===5);
        }
      }
    }
    for(const finish of finishEdges) finish();
    const surface=new T.Mesh(mergeGeometries(roads)!,roadway);
    roads.forEach(geo=>geo.dispose());
    surface.receiveShadow=true;
    region.group.add(surface);
    if(courts.length) {
      const parcels=new T.Mesh(mergeGeometries(courts)!,walkMaterial);
      courts.forEach(geometry=>geometry.dispose());parcels.receiveShadow=true;region.group.add(parcels);
    }
    const furniture=new T.InstancedMesh(cube,concrete,furnishings.length);
    furnishings.forEach(({matrix,color},i)=>{furniture.setMatrixAt(i,matrix);furniture.setColorAt(i,new T.Color(color));});
    furniture.computeBoundingSphere(); furniture.receiveShadow=true;
    region.group.add(furniture);
    return report;
  });
}
