import * as T from 'three';
import type { FrontageStyle } from './frontage';
import type { Furnishings } from '../world/buildingInteriors';

export const shopNames:Record<FrontageStyle,string>={
  terracotta:'PANADERÍA ALBA',limestone:'LIBRERÍA TINTA',brick:'CASA NÍSPERO',slate:'GALERÍA SUR'
};
const colors:Record<FrontageStyle,string>={terracotta:'#69452f',limestone:'#274c46',brick:'#663f3d',slate:'#354654'};
const shelves=0x83563b, iron=0x343938, warm=0xffcb7c;
const cube=new T.BoxGeometry(),bowl=new T.CylinderGeometry(.41,.26,1,14);
const loaf=new T.SphereGeometry(.5,12,8);
const distantLoaf=new T.SphereGeometry(.5,7,4),score=new T.SphereGeometry(.5,6,3);
const shade=new T.CylinderGeometry(.25,.50,1,14,1);
const crescent=new T.TorusGeometry(.34,.15,6,12,Math.PI*1.48).rotateX(Math.PI/2).rotateY(-Math.PI*.23);
crescent.scale(1,3.33,1);
const menus:Record<FrontageStyle,readonly string[]>={terracotta:['HORNO DE BARRIO','Masa madre','Baguette de trigo','Bollería de mantequilla'],
  limestone:['NOVEDADES','Poesía y relato','Atlas ilustrado','Club de lectura'],brick:['TALLER DE BARRO','Gres esmaltado','Hecho a mano','Piezas de torno'],
  slate:['SALA ABIERTA','Pintura y papel','Obra en exposición','Edición desde 1982']};

/** The atlas describes surface finishes and actual paper signs. Products are all geometry. */
export function shopRoomMaterial(base:T.MeshStandardMaterial,style:FrontageStyle){
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=512;
  const c=canvas.getContext('2d')!;
  c.drawImage(base.map!.image as HTMLCanvasElement,0,0,1024,512);
  const menu=menus[style], name=shopNames[style];
  function panel(col:number,paint:()=>void){
    c.save();c.translate(col*256,256);c.beginPath();c.rect(0,0,256,256);c.clip();paint();c.restore();
  }
  panel(0,()=>{
    c.fillStyle=colors[style];c.fillRect(0,0,256,256);
    c.strokeStyle='#c6a06b';c.lineWidth=3;c.strokeRect(8,8,240,240);
    c.textAlign='center';c.fillStyle='#ead8b2';c.font='bold 23px Georgia';c.fillText(menu[0],128,69,219);
    c.fillRect(55,85,146,1);
    c.font='italic 18px Georgia';menu.slice(1).forEach((text,i)=>c.fillText(text,128,122+i*36,218));
    c.fillStyle='#c6a06b';c.fillRect(102,222,52,2);
  });
  panel(1,()=>{
    c.fillStyle='#dbc8a4';c.fillRect(0,0,256,256);c.textAlign='center';c.fillStyle=colors[style];
    c.font='bold 41px Georgia';c.fillText(name,128,146,225);c.fillRect(66,159,124,3);
    c.font='21px Georgia';c.fillText(menu[0],128,193,191);
  });
  panel(2,()=>{
    c.fillStyle='#e6d4b8';c.fillRect(0,0,256,256);c.fillStyle='#ba8051';c.beginPath();c.arc(170,81,44,0,Math.PI*2);c.fill();
    for(const [y,tint] of [[121,'#889687'],[162,'#587d77'],[192,'#846a58']] as const){
      c.fillStyle=tint;c.beginPath();c.moveTo(0,256);c.lineTo(0,y+40);c.quadraticCurveTo(80,y-72,153,y+4);c.quadraticCurveTo(217,y+48,256,y-12);c.lineTo(256,256);c.fill();
    }
  });
  if(style==='terracotta')panel(3,()=>{
    // Flour on the upper crust, uneven oven browning on the flanks and scoring marks on the crown.
    const crust=c.createLinearGradient(0,0,0,256);
    for(const [at,tone] of [[0,'#f5d19a'],[.27,'#eabe78'],[.52,'#cf8f49'],[.8,'#a06338'],[1,'#d7a76d']] as const)crust.addColorStop(at,tone);
    c.fillStyle=crust;c.fillRect(0,0,256,256);
    let seed=60873;const rand=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
    for(let i=0;i<6100;i++){
      const x=rand()*256,y=rand()*256;c.fillStyle=rand()>.38?'rgba(91,48,20,.18)':'rgba(255,248,219,.48)';
      c.fillRect(x,y,1+rand()*2.5,.7+rand()*1.7);
    }
    for(let i=0;i<4;i++){
      const x=22+i*60;c.strokeStyle='#b17e48';c.lineWidth=6;c.beginPath();c.moveTo(x,72);c.quadraticCurveTo(x+17,49,x+24,31);c.stroke();
      c.strokeStyle='#f6d79e';c.lineWidth=3.5;c.stroke();
    }
  });
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  const m=base.clone();m.map=map;m.onBeforeCompile=base.onBeforeCompile;m.customProgramCacheKey=base.customProgramCacheKey.bind(base);
  return m;
}

/** Acoustic emitter at the centre of the portable radio resting on this counter. */
export function shopRadioPosition(width:number,depth:number,layout:number):T.Vector3 {
  const side=layout%2 ? -1 : 1;
  return new T.Vector3(side*width*(.255-.31*.37),1.17,depth*.20+.10);
}

export function furnishShop(f:Furnishings,style:FrontageStyle,w:number,d:number,h:number,layout:number,finish:number) {
  const bakery=style==='terracotta', books=style==='limestone',gallery=style==='slate';
  const close=(finish&16)!==0;
  const side=layout%2 ? -1:1,back=-d/2+.40;
  const accent=bakery?0xc89a5c:books?0x597b6b:gallery?0x597d85:0xb47152;
  // Local +Z faces the street. Leave the entire central aisle and outer sill clear.
  if(finish&2){
  f.part(0,.04,back,w-.66,h-.15,.12,0xd5c4a8);
  f.part(0,.05,back+.085,w-.70,.70,.09,bakery?0x8c6954:0x687769,1);
  const signX=bakery?0:side*w*.23;
  f.part(signX,1.66,back+.13,2.32,1.04,.065,shelves);
  f.part(signX,1.72,back+.172,2.20,.92,.02,0xffffff,5,false,cube,.53);
  f.part(-side*w*.23,1.43,back+.14,1.02,1.22,.07,shelves);
  f.part(-side*w*.23,1.49,back+.19,.92,1.10,.022,0xffffff,4,false,cube,.46);
  }
  for(const wall of [-1,1])if(finish&(wall<0?4:8)){
    const x=wall*(w*.5-.225);
    f.part(x,.015,0,.035,h-.045,d-.46,bakery?0xd8cbb1:0xcbc5b9);
    f.part(x-wall*.026,.02,0,.03,.85,d-.49,bakery?0xa99c89:0x84968c,1);
    f.part(x-wall*.045,.86,0,.048,.07,d-.48,shelves,1);
    if(bakery)for(let i=-1;i<=1;i++){
      const z=i*d*.23;
      f.part(x-wall*.052,1.25,z,.070,.90,.80,0x775d45);
      f.part(x-wall*.095,1.30,z,.024,.80,.70,0xffffff,i===0?4:6);
    }
  }
  if(finish&1)for(const x of [-w*.30,0,w*.30]){
    const z=x===0?d*.06:d*.28, drop=x===0?.32:.46;
    f.part(x,h-drop,z,.022,drop,.022,iron);
    f.part(x,h-drop-.18,z,.64,.20,.64,bakery?0xbb7845:accent,0,false,shade);
    f.part(x,h-drop-.20,z,.50,.045,.50,bakery?0xffc77e:0xffe5b5,0,false,bowl,3.4);
  }
  // A shop counter stands on its own plinth, with a three-dimensional recessed toe kick.
  const counterX=side*w*.255,counterZ=d*.20,width=w*.31;
  f.part(counterX,.03,counterZ,width-.16,.13,.86,iron);
  f.part(counterX,.16,counterZ,width,.77,.95,accent,1,true);
  for(let i=0;i<Math.floor(width/.22);i++)
    f.part(counterX-width/2+.13+i*.22,.23,counterZ+.48,.035,.60,.035,shelves);
  f.part(counterX,.93,counterZ,width+.13,.09,1.03,0xd9c7aa,2);
  f.part(counterX+side*width*.30,1.02,counterZ-.06,.32,.13,.28,iron);
  f.part(counterX+side*width*.30,1.15,counterZ-.08,.39,.22,.09,0x415252);
  const radio=shopRadioPosition(w,d,layout);
  f.part(radio.x,radio.y-.15,radio.z,.47,.30,.20,bakery?0x895234:0x565f5a,1);
  f.part(radio.x-.073,radio.y-.105,radio.z+.106,.235,.20,.014,0x3c4039);
  f.part(radio.x+.135,radio.y+.028,radio.z+.108,.12,.065,.016,0xb8bd99);
  if(close){
    for(let i=0;i<4;i++) f.part(radio.x-.073,radio.y-.085+i*.041,radio.z+.117,.205,.011,.010,0x9b987e);
    f.part(radio.x+.13,radio.y-.073,radio.z+.119,.064,.065,.031,0xd4c3a1,0,false,score);
    f.part(radio.x+.107,radio.y+.046,radio.z+.119,.008,.045,.004,0x975334);
    f.part(radio.x-.173,radio.y+.15,radio.z-.055,.011,.27,.011,0xaaab9e);
  }
  function bread(x:number,floor:number,z:number,k:number,long=false){
    const shape=close?(k%5===4&&!long?crescent:loaf):distantLoaf;
    const width=long?.59:k%3===0?.37:.29,deep=long?.14:.23,ht=long?.12:.16;
    f.part(x,floor,z,width,ht,deep,k%3===0?0xf2dcba:k%3===1?0xffedd0:0xe8c296,7,false,shape,.32);
    if(shape===loaf)for(let i=-1;i<=1;i++)
      f.part(x+i*width*.17,floor+ht*(i===0?.94:.89),z,width*.052,ht*.075,deep*(i===0?.49:.36),0xf1cc91,0,false,score,.29);
  }
  function retailShelf(x:number,z:number,width:number,tiers:number,display:boolean) {
    const height=display?1.25:2.29;
    for(const sign of [-1,1]){
      f.part(x+sign*(width/2-.04),.03,z,.075,height,.54,iron);
      if(!display)f.part(x+sign*(width/2-.04),.03,z-.27,.09,height+.12,.09,shelves);
    }
    for(let j=0;j<tiers;j++){
      const y=.16+j*(height-.31)/(tiers-1);
      f.part(x,y,z,width,.09,.61,shelves,1);
      if(bakery){
        for(let crate=0;crate<2;crate++){
          const cx=x+(crate-.5)*width*.49;
          f.part(cx,y+.09,z,width*.47,.026,.49,0xad8864,1);
          f.part(cx,y+.103,z+.24,width*.47,.05,.035,0xc3986c,1);
          if(close){
            f.part(cx,y+.108,z+.261,.20,.092,.012,0xf4e8cc);
            f.part(cx,y+.135,z+.270,.13,.013,.004,0x79715c);
          }
        }
      }
      const count=Math.max(2,Math.floor(width/(bakery?(j%3===1?.73:.48):books?.15:.44)));
      for(let i=0;i<count;i++){
        const xx=x-width/2+(i+.5)*width/count,stock=i+j*3+layout;
        if(bakery){
          for(let row=0;row<(j%3===1?2:1);row++)
            bread(xx,y+.117,z+.012+(row-.4)*.16,stock+row,j%3===1);
          if((stock+j)%6===0)bread(xx+.025,y+.117+.13,z-.025,stock+1);
        }
        else if(books){
          const col=[0x506e72,0x9c695a,0xbdae81,0x5c7560,0x675a69,0xcebf95][stock%6],hh=.24+.055*(stock%3);
          f.part(xx,y+.091,z,.12,hh,.24,col);if(close)f.part(xx,y+hh+.01,z+.122,.085,.025,.007,0xd6c2a2);
        } else if(!gallery){
          const col=[0xa37c67,0x768d8a,0xb8a982,0xa06b54][stock%4],size=.21+stock%3*.035;
          f.part(xx,y+.091,z,size,.21+stock%3*.045,size,col,0,false,bowl);
          f.part(xx,y+.26+stock%3*.045,z,size*.61,.045,size*.61,0x554c3d,0,false,bowl);
        }
      }
    }
    f.solids.push({x,y:height*.5,z,w:width,h:height,d:.58});
  }
  // Counter stock is close enough to see from the pavement; back fittings sit several metres beyond it.
  if(bakery){
    f.part(counterX-side*.30,1.02,counterZ,.92,.035,.55,0x79563f,1);
    for(let i=0;i<3;i++)bread(counterX-side*.30,1.055,counterZ-.15+.15*i,i,true);
    const ox=-side*w*.29,oz=back+1.12;
    f.part(ox,.03,oz,2.04,1.58,1.41,0x7c7f7b,0,true);
    f.part(ox,1.61,oz,1.94,.25,1.34,0xc5b598);
    for(let slit=0;slit<7;slit++)f.part(ox-.64+slit*.20,1.67,oz+.678,.12,.045,.015,0x52544c);
    for(let i=0;i<2;i++){
      f.part(ox,.38+i*.52,oz+.715,1.68,.36,.08,0x373a37);
      f.part(ox-.1,.46+i*.52,oz+.761,1.23,.20,.025,i===0?0xb06733:0x454744,0,false,cube,i===0?.72:.13);
      f.part(ox+.70,.48+i*.52,oz+.767,.11,.10,.052,0xbeb3a1,0,false,loaf);
      f.part(ox+.70,.61+i*.52,oz+.767,.045,.026,.022,i===0?0xff9d4d:0x8aab87,0,false,cube,.77);
      if(i===0)for(let deck=0;deck<6;deck++)f.part(ox-.63+deck*.20,.49,oz+.779,.14,.05,.010,0xeeb35f,0,false,loaf,.68);
      f.part(ox,.69+i*.52,oz+.77,1.16,.055,.09,0xbeb6a3);
    }
    f.part(ox,1.86,oz,1.17,.45,.74,0x747571);
    f.part(ox,2.31,oz,.42,h-2.31,.43,0x777976);
    f.part(ox,2.71,oz,.45,.07,.46,0x9d9b8c);
    if(finish&2){f.part(ox,1.35,back+.115,3.04,1.72,.055,0xcac3a8,2);}
    retailShelf(side*w*.26,back+1.06,w*.32,4,false);
    retailShelf(-side*w*.285,d*.32,w*.28,3,true);
    for(const j of [-1,0,1])f.part(side*w*.28+j*.27,1.022,counterZ-.33,.19,.31,.14,0xceb78e,1);
  } else if(gallery){
    const x=-side*w*.29;
    if(finish&2)for(let i=0;i<3;i++){
      const xx=(i-1)*w*.23;
      f.part(xx,1.33,back+.29,1.32,1.06,.09,0x5c4f40);
      f.part(xx,1.39,back+.344,1.20,.94,.018,0xffffff,i%2?7:6,false,cube,.45);
    }
    f.part(x,.03,d*.25,.95,.83,.95,0xbeb4a1,2,true);
    f.part(x,.86,d*.25,.69,.81,.69,0xab7853,0,false,crescent);
    f.part(side*w*.25,.03,back+1.45,1.55,.43,.62,0x997353,1,true);
  } else {
    retailShelf(-side*w*.28,d*.31,w*.28,3,true);
    retailShelf(side*w*.24,back+1.02,w*.35,4,false);
    retailShelf(-side*w*.27,back+1.22,w*.25,4,false);
    if(books)f.chair(-side*w*.24,-d*.02,-1,accent);
    else f.plant(side*w*.36,-d*.04);
  }
  f.floor(w-.45,d-.45,false);
  const room=f.finish(),p=room.geometry.attributes.position,c=room.geometry.attributes.color;
  // Bake local daylight falloff and bounce beneath pendants into one opaque draw.
  for(let i=0;i<c.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),street=Math.exp(-Math.max(0,d*.5-z)/3.8);
    let lamp=0;
    for(const lx of [-w*.30,0,w*.30]){
      const lz=lx===0?d*.06:d*.28;
      lamp+=1/(1+(x-lx)**2*.47+(z-lz)**2*.42+(h-.55-y)**2*.17);
    }
    const bounce=(bakery?.26:books?.17:.21)*Math.min(1,lamp),shade=.63+.37*street;
    c.setXYZ(i,c.getX(i)*(shade+bounce*1.50),c.getY(i)*(shade+bounce*1.07),c.getZ(i)*(shade+bounce*.68));
  }
  return room;
}
