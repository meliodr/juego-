import * as T from 'three';
import type { FrontageStyle } from '../graphics/frontage';
import { shopNames } from '../graphics/shopRoom';
import type { CityId } from '../types';
import type { TangentFrame } from './planet';
import type { DestructibleSystem } from './destructibles';
import type { BuildingInteriors } from './buildingInteriors';
import type { NpcSystem } from '../gameplay/npcSystem';

const metal=new T.MeshStandardMaterial({color:0x514e47,roughness:.51,metalness:.28});
const slab=new T.MeshStandardMaterial({color:0xc0ac92,roughness:.88});
const glass=new T.MeshStandardMaterial({color:0xa6c8c9,transparent:true,opacity:.125,depthWrite:false,
  roughness:.19,metalness:.22});
glass.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec2 vShopPane;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvShopPane=uv;');
  shader.fragmentShader='varying vec2 vShopPane;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
    float grazing=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),2.);
    float sky=smoothstep(.47,.83,vShopPane.y+.16*normal.x-.12*normal.y);
    outgoingLight=mix(outgoingLight,vec3(.41,.50,.54),.18+.34*sky);
    diffuseColor.a=.078+.19*grazing+.085*sky;
    #include <opaque_fragment>`);
};
const signs=new Map<FrontageStyle,T.Material>();

function fascia(style:FrontageStyle){
  const existing=signs.get(style);if(existing)return existing;
  const c=document.createElement('canvas');c.width=1024;c.height=96;
  const g=c.getContext('2d')!;
  g.fillStyle={terracotta:'#4c3731',limestone:'#294740',brick:'#754c40',slate:'#344552'}[style];g.fillRect(0,0,1024,96);
  g.fillStyle='#baad89';g.fillRect(2,5,1020,2);g.fillRect(2,88,1020,1);
  g.fillStyle='#fff0cf';g.textAlign='center';g.font='bold 49px Georgia';g.fillText(shopNames[style],512,64,715);
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  const result=new T.MeshStandardMaterial({map,roughness:.77});
  const sideColor=new T.Color({terracotta:'#4c3731',limestone:'#294740',brick:'#754c40',slate:'#344552'}[style]);
  result.onBeforeCompile=shader=>{
    shader.uniforms.uSignEdge={value:sideColor};
    shader.vertexShader='varying float vLetterFace;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvLetterFace=step(.95,normal.z);');
    shader.fragmentShader='uniform vec3 uSignEdge; varying float vLetterFace;\n'+shader.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\ndiffuseColor.rgb=mix(diffuse*uSignEdge,diffuseColor.rgb,vLetterFace);');
  };
  signs.set(style,result);return result;
}

/** Physical wall bays leave the centre aisle open from pavement to counter, even before an impact. */
export function addShopFront(destruction:DestructibleSystem,interiors:BuildingInteriors,frame:TangentFrame,region:CityId,
  parent:T.Group,id:string,origin:T.Vector3,building:T.Quaternion,front:number,w:number,d:number,style:FrontageStyle,layout:number,npcs?:NpcSystem){
  const anchor=new T.Group();anchor.name=id+' · planta comercial';anchor.position.copy(origin);anchor.quaternion.copy(building);
  if(front<0)anchor.rotateY(Math.PI);parent.add(anchor);
  const q=anchor.quaternion,z=d/2,face=id+(front<0?'_front_0_':'_back_0_');
  function part(key:string,x:number,y:number,z:number,width:number,height:number,depth:number,material:T.Material){
    const position=new T.Vector3(x,y+height/2,z).applyQuaternion(q).add(origin);
    destruction.addWallModuleOnFrame(frame,region,key,region,0,0,0,width,height,depth,0xffffff,'reinforced_concrete',material,{position,quaternion:q});
    return destruction.items.get(key)!;
  }
  const floor=part(id+'_floor_0_0_0',0,-.18,0,w-.32,.18,d-.32,slab);
  const ceiling=part(id+'_floor_1_0_0',0,3.37,0,w-.32,.15,d-.32,slab);
  part(face+'1',0,2.77,z,w,.68,.33,fascia(style));
  const panes=[];
  const opening=2.05, paneWidth=(w-opening)/2-.24;
  for(const side of [-1,1]){
    const x=side*(w+opening)/4;
    const pane=part(face+(side<0?0:2),x,.18,z,paneWidth,2.59,.035,glass);
    pane.mesh.userData.glassCladding=true;pane.maxHp=pane.hp=5;pane.resistance=1;
    pane.mesh.name='Cristal '+id;
    const visual=pane.mesh.children[0] as T.Mesh;visual.castShadow=false;
    panes.push(pane);
    part(face+(side<0?4:5),x,-.20,z,paneWidth+.20,.38,.37,slab);
    part(face+(side<0?6:7),side*(opening/2+.055),0,z,.105,2.77,.24,metal);
    part(face+(side<0?8:9),side*(w/2-.07),0,z,.14,2.77,.30,metal);
    // Narrow real mullions leave passable openings on each side after the pane shatters.
    part(face+(side<0?10:11),x,.18,z-.035,.060,2.59,.105,metal);
  }
  const back=id+(front<0?'_back_0_0':'_front_0_0');
  const intact=(key:string)=>destruction.items.get(key)?.broken===false;
  const sides=[id+'_left_0_0',id+'_right_0_0'];
  if(front<0)sides.reverse();
  const finishes=()=>(intact(back)?2:0)+(intact(sides[0])?4:0)+(intact(sides[1])?8:0);
  interiors.addShop('local_'+id,region,anchor,style,w,d,layout,floor,ceiling,finishes,panes);
  if(npcs && region==='central' && (id==='ensanche_0_central_2_1' || style==='limestone')){
    const side=(layout%3)%2?-1:1;
    const node=(suffix:string,x:number,z:number)=>{
      const n=npcs.addNavNodeOnFrame(frame,region,region,id+suffix,'shop',0,0,0);
      n.pos.set(x,.025,z).applyQuaternion(q).add(origin);n.up.copy(n.pos).normalize();
      npcs.addActivitySpot(n.id,region,'comercio',1);
      npcs.activitySpots.get(n.id)!.slotOffsets[0]=[0,0];
      return n.id;
    };
    const work=node('_caja',side*w*.25,d*.20-1.1),prep=node('_trastienda',side*w*.25,-d*.13);
    npcs.connectNav(work,prep);
    const clerk=npcs.spawnPersistentNpc({id:'dependiente_'+id,name:style==='terracotta'?'Alba':'Inés',cityId:region,regionId:region,
      role:'comerciante',homeNodeId:work,workNodeId:work,errandNodeIds:[prep],parkNodeId:prep,shirtHex:style==='terracotta'?0xbba981:0x536969});
    if(clerk)clerk.forward.set(0,0,1).applyQuaternion(q);
  }
}
