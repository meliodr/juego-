import * as T from 'three';
import type { CityId } from '../types';
import type { TangentFrame } from './planet';
import type { DestructibleSystem } from './destructibles';

export type RoofForm='azotea'|'dos aguas'|'asimétrica'|'cobertizo'|'mansarda';
const zAxis=new T.Vector3(0,0,1);
const finishes=new Map<string,T.MeshStandardMaterial>();

/** The repeating scale is set by the roof course rather than the house facade. */
function pitchedFinish(type:'teja'|'pizarra'|'zinc') {
  const cached=finishes.get(type);if(cached)return cached;
  const sheet=document.createElement('canvas');sheet.width=sheet.height=256;
  const ctx=sheet.getContext('2d')!;
  const metallic=type==='zinc',slate=type==='pizarra';
  const shades=metallic?['#829294','#809396','#8c9c9c']:slate?['#56616a','#495861','#607078','#53616c']:
    ['#a34d34','#b36846','#924932','#b35d3f','#ae6446'];
  ctx.fillStyle=shades[0];ctx.fillRect(0,0,256,256);
  const rows=metallic?8:14,cols=metallic?1:16;
  for(let i=0;i<rows;i++)for(let j=-1;j<cols;j++){
    const h=256/rows,w=256/cols,x=(j+(!metallic&&i%2?.5:0))*w,y=i*h;
    ctx.fillStyle=shades[Math.abs(i*13+j*37)%shades.length];ctx.fillRect(x,y,w,h);
    ctx.fillStyle=metallic?'#5f7478':'rgba(37,30,32,.45)';ctx.fillRect(x,y,w,metallic?2.3:1.7);
    ctx.fillStyle='rgba(255,236,199,.30)';ctx.fillRect(x,y+2,w,1);
    if(!metallic){
      ctx.fillStyle='rgba(34,29,30,.32)';ctx.fillRect(x,y,1.2,h);
      if(!slate){ctx.fillStyle='rgba(242,172,112,.43)';ctx.fillRect(x+2.5,y+2.5,2,h-3);}
    }
  }
  const texture=new T.CanvasTexture(sheet);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4;
  const finish=new T.MeshStandardMaterial({name:'Faldón de '+type,map:texture,roughness:metallic?.59:.93,metalness:metallic?.31:.03});
  finishes.set(type,finish);return finish;
}

interface RoofProfile {form:RoofForm; points:[number,number][]}
function profile(style:number,span:number) : RoofProfile {
  const half=span/2;
  switch(style) {
    case 1:return {form:'dos aguas',points:[[-half,0],[0,Math.min(3.8,.32*span)],[half,0]]};
    case 2:return {form:'asimétrica',points:[[-half,0],[-span*.18,Math.min(3.5,.30*span)],[half,.36]]};
    case 3:return {form:'cobertizo',points:[[-half,.06],[half,Math.min(2.8,span*.23)]]};
    case 4:return {form:'mansarda',points:[[-half,0],[-half*.70,1.6],[0,2.65],[half*.70,1.6],[half,0]]};
    default:return {form:'azotea',points:[]};
  }
}

/** Every slope is a removable wall module in its own oriented frame, so the visible pitch is exactly
 * the walkable top and a breach removes only that piece. Slatted gable ends ventilate the roof space. */
export function buildDistrictRoof(destruction:DestructibleSystem, frame:TangentFrame,city:CityId,id:string,
  origin:T.Vector3,orientation:T.Quaternion,cx:number,cz:number,base:number,w:number,d:number,
  variant:number,flat:T.Material) {
  const style=variant<4?0:1+(variant-4)%4,axisTurn=variant%3===1?Math.PI/2:0;
  const orientationLocal=axisTurn?orientation.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),axisTurn)):orientation;
  const span=axisTurn?d:w, length=axisTurn?w:d;
  const anchor=new T.Vector3(cx,base,cz).applyQuaternion(orientation).add(origin);
  const roof=profile(style,span);
  const panel=(row:number,col:number,x:number,y:number,z:number,width:number,height:number,depth:number,roll:number,mat:T.Material)=>{
    const rotation=orientationLocal.clone().multiply(new T.Quaternion().setFromAxisAngle(zAxis,roll));
    const position=new T.Vector3(x,y,z).applyQuaternion(orientationLocal).add(anchor);
    destruction.addWallModuleOnFrame(frame,city,id+'_roof_'+row+'_'+col,city,0,0,0,width,height,depth,0xffffff,
      row===1?'light_wood':'reinforced_concrete',mat,{position,quaternion:rotation});
  };
  if(style===0){panel(0,0,0,.005,0,span+.36,.37,length+.46,0,flat);return {form:roof.form,rise:.19};}
  const finish=pitchedFinish(style===4?'pizarra':style===3||variant===9?'zinc':'teja');
  let max=0;
  for(let i=1;i<roof.points.length;i++){
    const [x0,y0]=roof.points[i-1],[x1,y1]=roof.points[i];
    const roll=Math.atan2(y1-y0,x1-x0);
    const left=i===1?.27:.04,right=i===roof.points.length-1?.27:.04;
    const width=Math.hypot(x1-x0,y1-y0);
    panel(0,i-1,(x0+x1)/2+(right-left)*.5*Math.cos(roll),(y0+y1)/2+(right-left)*.5*Math.sin(roll),
      0,width+left+right,.31,length+.57,roll,finish);
    max=Math.max(max,y0,y1);
  }
  // Louver boards fit inside the roof line. The longer lower courses and shorter upper
  // courses form the gable without introducing a solid invisible rectangle above the slope.
  const courses=3;
  for(let layer=0;layer<courses;layer++){
    const h=(layer+.5)*max/courses, crown=h+max/courses*.43+.04, xs:number[]=[];
    for(let i=1;i<roof.points.length;i++){
      const [x0,y0]=roof.points[i-1],[x1,y1]=roof.points[i];
      if(y0>=crown)xs.push(x0);if(y1>=crown)xs.push(x1);
      if((y0-crown)*(y1-crown)<0)xs.push(x0+(crown-y0)/(y1-y0)*(x1-x0));
    }
    const a=Math.min(...xs),b=Math.max(...xs);
    if(!(b>a+.3))continue;
    for(const sign of [-1,1])panel(1,layer*2+(sign>0?1:0),(a+b)/2,h,sign*(length*.5-.15),b-a,max/courses*.84,.23,0,flat);
  }
  if(style===3)panel(1,8,span/2-.12,max/2,0,.24,max,length,0,flat);
  return {form:roof.form,rise:max+.20};
}
