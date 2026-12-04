import * as T from 'three';
import type { SurfaceType } from '../types';
import { CollisionWorld } from './collision';
import { getRegionDef, placeOnSphere } from './planet';
import type { RegionManager } from './regionManager';

type Point = [number,number,number];
type Form = 'steel'|'drum'|'window';
type Part = {matrix:T.Matrix4; tint:T.Color};
const upright=new T.Vector3(0,1,0);
const box = new T.BoxGeometry(), cylinder=new T.CylinderGeometry(.5,.5,1,16);
const coating = new T.MeshStandardMaterial({roughness:.70,metalness:.33});
const machinery = new T.MeshStandardMaterial({roughness:.50,metalness:.48});
const glazing = new T.MeshStandardMaterial({roughness:.19,metalness:.26});
const dark=0x38484a, rail=0xdcb35e, weathered=0xa3a095;

export function addHarborCranes(regions:RegionManager,pierCenter:T.Vector3,nextColliderId:()=>string):void {
  const quayUp=pierCenter.clone().normalize();
  for(const slewing of [false,true]){
    const root=new T.Group(), name=slewing?'pue_grua_levante':'pue_grua_poniente';
    root.name=name;
    const columnId=nextColliderId(), landingId=nextColliderId();
    const group=regions.getRegion('puerto_delta').group;
    placeOnSphere(getRegionDef('puerto_delta').frame,slewing?16:-16,0,-32,root.position,root.quaternion,slewing?.55:-.47);
    const radial=root.position.clone().normalize();
    root.position.copy(radial).multiplyScalar((pierCenter.length()+1.1)/radial.dot(quayUp));
    group.add(root);
    const tint=slewing?0x48777a:0xae5340, lighter=slewing?0x679296:0xc17456;
    const parts:Record<Form,Part[]>={steel:[],drum:[],window:[]};
    const piece=(at:Point,size:Point,color:number,solid?:string,rot=new T.Quaternion(),form:Form='steel',surface:SurfaceType='metal')=>{
      const position=new T.Vector3(...at),scale=new T.Vector3(...size);
      parts[form].push({matrix:new T.Matrix4().compose(position,rot,scale),tint:new T.Color(color)});
      if(!solid) return;
      regions.addStaticCollider('puerto_delta',CollisionWorld.makeOrientedBox({
        id:solid===columnId||solid===landingId?solid:name+'_'+solid,center:position.applyQuaternion(root.quaternion).add(root.position),
        quat:root.quaternion.clone().multiply(rot),hx:size[0]/2,hy:size[1]/2,hz:size[2]/2,
        isSolid:true,isClimbableRoof:true,tag:'building',surface,
      }));
    };
    const strut=(from:Point,to:Point,width:number,color:number,id?:string,thickness=width)=>{
      const a=new T.Vector3(...from),b=new T.Vector3(...to),dir=b.clone().sub(a);
      piece(a.lerp(b,.5).toArray(),[width,dir.length(),thickness],color,id,new T.Quaternion().setFromUnitVectors(upright,dir.normalize()));
    };
    const rim=(x:number,y:number,z:number,w:number,d:number)=>{
      for(const side of [-1,1]){
        strut([x-w/2,y+1,z+side*d/2],[x+w/2,y+1,z+side*d/2],.085,rail);
        strut([x+side*w/2,y+1,z-d/2],[x+side*w/2,y+1,z+d/2],.085,rail);
        for(const p of [-1,0,1]){
          piece([x+p*w/2,y+.5,z+side*d/2],[.09,1,.09],dark);
          if(p===0)piece([x+side*w/2,y+.5,z],[.09,1,.09],dark);
        }
      }
    };
    // Quadruped portals stand on wide feet at the level of the actual concrete deck.
    const hx=slewing?3.0:4.8,hz=slewing?3.45:4.3,shoulder=slewing?8.7:12.2;
    for(const x of [-1,1]) for(const z of [-1,1]){
      const foot:Point=[x*hx,.24,z*hz],knee:Point=[x*2.22,shoulder,z*2.35];
      piece(foot,[1.72,.52,2.35],dark,'pie_'+x+'_'+z);
      strut(foot,knee,.75,tint,'pata_'+x+'_'+z,1.03);
      if(!slewing)strut([x*hx*.91,2.2,z*hz*.93],[x*2.7,shoulder-.8,-z*1.8],.29,lighter);
    }
    for(const x of [-1,1]) strut([x*2.24,shoulder,-2.5],[x*2.24,shoulder,2.5],.66,tint,'larguero_'+x);
    piece([0,shoulder+.28,0],[5.85,.67,6.48],dark,columnId);
    piece([0,shoulder+1.04,0],[4.86,.94,4.86],weathered,'corona',undefined,'drum');
    // The flat servicing deck and handrails sit below the machinery and stay accessible from above.
    const deck=shoulder+1.79;
    piece([0,deck,0],[6.24,.55,slewing?8:6.75],tint,'plataforma');
    rim(0,deck+.28,0,6.18,slewing?7.9:6.7);
    const cabinX=slewing?-1.63:1.78,cabinZ=-1.05;
    piece([cabinX,deck+1.56,cabinZ],[2.55,2.6,3.22],slewing?0xd1b167:0xc9bfa4,'cabina');
    piece([cabinX,deck+2.04,cabinZ-1.64],[2.25,1.20,.09],0x567782,undefined,undefined,'window');
    piece([cabinX+Math.sign(cabinX)*1.30,deck+2.02,cabinZ],[.09,1.16,2.75],0x719098,undefined,undefined,'window');
    for(const step of [-.57,.31])piece([cabinX+step,deck+2.02,cabinZ-1.70],[.08,1.2,.075],dark);
    piece([cabinX,deck+2.96,cabinZ],[2.92,.19,3.58],weathered,'techo_cabina');
    piece([-cabinX*.65,deck+1.30,2.28],[3.36,2.15,2.68],dark,'contrapeso');
    for(let j=0;j<6;j++)piece([-cabinX*.65-1.2+j*.46,deck+1.42,3.64],[.27,1.24,.14],weathered);

    const towerTop=slewing?deck+6.1:deck+9.8, front=slewing?deck+2.25:towerTop;
    const tip=slewing?33.2:26.2,reach=slewing?19.8:26.9,rootZ=-.42;
    for(const x of [-1,1]){
      for(const z of [-1,1]){
        strut([x*2.08,deck+.28,z*2.18],[x*1.32,towerTop,z*1.25],.52,tint,'torre_'+x+'_'+z);
      }
      strut([x*1.93,deck+1.08,-1.85],[x*1.32,towerTop,1.25],.24,lighter);
      strut([x*1.93,deck+1.08,1.85],[x*1.32,towerTop,-1.25],.24,lighter);
    }
    piece([0,towerTop+.04,0],[3.72,.48,3.76],tint,'cofia');
    const stations=7;
    const section=(i:number,side:number,raised:boolean):Point=>{
      const t=i/stations;
      return [side*(slewing?1.46-.86*t:1.64-.34*t),front+(tip-front)*t+(raised?(slewing?1.84-.81*t:2.54-.98*t):0),
        rootZ-reach*t];
    };
    for(const side of [-1,1]){
      const topTint=slewing?0xc5a65b:lighter;
      strut(section(0,side,false),section(stations,side,false),.34,tint,'cuerda_inferior_'+side);
      strut(section(0,side,true),section(stations,side,true),.32,topTint,'cuerda_superior_'+side);
      for(let i=0;i<stations;i++){
        const a=section(i,side,i%2===0),b=section(i+1,side,i%2!==0);
        strut(a,b,.22,i>stations-3?rail:lighter);
        if(i%2===0)strut(section(i,side,false),section(i,side,true),.16,tint);
        strut(section(i,-1,side>0),section(i,1,side>0),.15,tint);
      }
    }
    // A long, narrow walkway on the level boom and the small inspection pad on the luffing jib are landable.
    if(!slewing){
      const start=section(0,-1,false),end=section(stations,-1,false);
      start[0]-=.69;end[0]-=.69;
      const a=new T.Vector3(...start),b=new T.Vector3(...end),length=a.distanceTo(b);
      const forward=b.clone().sub(a).normalize(),right=upright.clone().cross(forward).normalize();
      const normal=forward.clone().cross(right);
      const orientation=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(right,normal,forward));
      piece(a.lerp(b,.5).toArray(),[1.39,.20,length],weathered,landingId,orientation);
      strut([start[0]-.61,start[1]+.93,start[2]],[end[0]-.61,end[1]+.93,end[2]],.084,rail);
      for(let i=0;i<=stations;i++){
        const t=i/stations,x=T.MathUtils.lerp(start[0],end[0],t)-.61,y=T.MathUtils.lerp(start[1],end[1],t);
        piece([x,y+.46,T.MathUtils.lerp(start[2],end[2],t)],[.085,.92,.085],dark);
      }
      strut([0,towerTop+.55,5.9],[0,towerTop+.55,-2.14],2.33,weathered,'pasarela_trasera',.42);
      for(const x of [-1,1]){strut([x*1.31,towerTop,0],[x*.32,towerTop+5.42,3.5],.28,tint);
        strut([x*.32,towerTop+5.42,3.5],section(6,x,true),.115,dark);}
      piece([0,towerTop,5.22],[3.29,2.2,4.36],dark,'lastre_trasero');
    }else{
      piece([0,tip+.81,rootZ-reach],[2.05,.24,1.47],rail,landingId);
      rim(0,tip+.94,rootZ-reach,1.95,1.38);
      for(const x of [-1,1]){
        strut([x*1.5,deck+1.15,3.15],[x*.87,towerTop+6.45,4.40],.41,tint,'caballete_'+x);
        strut([x*.87,towerTop+6.45,4.40],[x*1.26,towerTop,-1.24],.24,lighter);
        strut([x*.87,towerTop+6.45,4.40],section(7,x,true),.13,dark);
      }
    }
    const trolley=slewing?stations:6,hook=slewing?8.0:15.35,z=section(trolley,0,false)[2];
    piece([0,section(trolley,0,false)[1]-.14,z],[2.65,.62,1.54],dark,'carro');
    for(const side of [-1,1])strut([side*.45,section(trolley,0,false)[1]-.40,z],[side*.24,hook+.70,z],.092,dark);
    piece([0,hook+.40,z],[.98,.84,.80],rail);
    strut([-.24,hook+.23,z],[-.32,hook-.57,z],.21,dark);
    strut([-.32,hook-.57,z],[.29,hook-.58,z],.21,dark);
    strut([.29,hook-.58,z],[.43,hook-.23,z],.17,dark);
    if(!slewing){
      // A spreader lifts a weathered short shipping container on four taut slings.
      const load=hook-3.68;
      for(const x of [-1,1])for(const sign of [-1,1])strut([x*.15,hook-.56,z],[x*2.83,load+1.31,z+sign*1.04],.083,dark);
      piece([0,load,z],[5.88,2.52,2.38],0x557779,'contenedor');
      for(let b=-2.7;b<=2.7;b+=.32)for(const face of [-1,1])piece([b,load,z+face*1.21],[.077,2.28,.068],0x78918c);
      for(const face of [-1,1])piece([0,load+1.28,z+face*1.15],[6.02,.17,.18],rail);
    }
    for(const form of ['steel','drum','window'] as const){
      const list=parts[form];
      const mesh=new T.InstancedMesh(form==='drum'?cylinder:box,form==='steel'?coating:form==='drum'?machinery:glazing,list.length);
      list.forEach(({matrix,tint},i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,tint);});
      mesh.castShadow=mesh.receiveShadow=true;mesh.computeBoundingSphere();root.add(mesh);
    }
    root.updateMatrixWorld(true);
  }
}
