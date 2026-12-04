import * as THREE from 'three';
import type { FrontageStyle } from './frontage';

const interiors = new Map<FrontageStyle,THREE.CanvasTexture>();
const stock = ['#a87857','#777e62','#b69e73','#836d66','#b6b0a0'];

/** One atlas per business type. Top half is the rear wall, bottom half is an alpha-cut display. */
function interiorAtlas(style: FrontageStyle): THREE.CanvasTexture {
  const existing=interiors.get(style);
  if (existing) return existing;
  const canvas=document.createElement('canvas');
  canvas.width=512;canvas.height=384;
  const c=canvas.getContext('2d')!;
  let state=14671;
  const random=()=>(state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296;
  const rect=(color:string,x:number,y:number,w:number,h:number)=>{
    c.fillStyle=color;c.fillRect(x,y,w,h);
  };
  const oval=(color:string,x:number,y:number,rx:number,ry:number,angle=0)=>{
    c.fillStyle=color;c.beginPath();c.ellipse(x,y,rx,ry,angle,0,Math.PI*2);c.fill();
  };
  function goods(x:number,y:number,width:number,index:number) {
    if (style==='terracotta') {
      // Flour on the crowns and a dark contact edge read as loaves on a tray.
      const radius=width*.46;
      oval('#665142',x+radius,y-2,radius+1,2);
      oval(index%3===0?'#bb8a55':'#ccaa76',x+radius,y-4,radius,3+random()*2,-.09);
      for (let j=1;j<=3;j++) rect('#e0c293',x+j*width*.22,y-6,1.2,2);
    } else if (style==='slate') {
      rect('#504638',x,y-width*.83,width-2,width*.83);
      rect(index%2?'#969c89':'#bfac8a',x+1.5,y-width*.83+2,width-5,width*.83-4);
      rect('#77705c',x+3,y-width*.38,width-9,2);
    } else if (style==='brick') {
      const h=5+random()*8;
      rect('#74604c',x+2,y-2,width-4,2);
      oval(stock[index%stock.length],x+width*.48,y-h*.55,width*.34,h*.5);
      rect('#b6a284',x+width*.32,y-h-1,width*.30,2);
    } else {
      const h=6+random()*10;
      rect(stock[index%stock.length],x,y-h,width-1,h);
      rect('#c1b493',x+1,y-h+2,width-3,1);
    }
  }
  c.save();c.beginPath();c.rect(0,0,512,192);c.clip();
  const wall=c.createLinearGradient(0,28,0,190);
  wall.addColorStop(0,'#26332e');wall.addColorStop(.4,'#706b59');wall.addColorStop(.80,'#9e8e70');wall.addColorStop(1,'#595548');
  c.fillStyle=wall;c.fillRect(0,0,512,192);
  for (let bay=0;bay<4;bay++){
    const x=21+bay*121;
    rect('#5a5547',x+4,66,93,77);rect('#48483e',x,66,93,77);
    for(let shelf=0;shelf<3;shelf++){
      const level=83+shelf*23, width=style==='limestone'?6:14;
      for(let i=0;i<Math.floor(83/width);i++) goods(x+5+i*width,level,width,i+shelf+bay);
      rect('#b8a585',x,level,92,1.5);rect('#605745',x,level+1.5,92,1.5);
    }
    rect('#655a48',x+36,27,1.5,25);
    oval('#ceb383',x+36.5,53,9,2.5);
  }
  c.restore();
  c.save();c.translate(0,192);
  for(let bay=0;bay<4;bay++){
    const x=27+bay*120;
    rect('#5b5142',x,147,70,11);rect('#967c5c',x+1,148,68,2);
    const width=style==='limestone'?8:13;
    for(let i=0;i<Math.floor(65/width);i++) goods(x+3+i*width,147,width,i+bay);
    rect('#b29b76',x-1,146,73,1.5);
  }
  c.restore();
  const atlas=new THREE.CanvasTexture(canvas);
  atlas.colorSpace=THREE.SRGBColorSpace;atlas.anisotropy=4;
  interiors.set(style,atlas);
  return atlas;
}

export function shadeStoreGlass(material: THREE.MeshStandardMaterial, style: FrontageStyle, entrance: boolean) {
  const atlas=interiorAtlas(style);
  material.onBeforeCompile=shader=>{
    shader.uniforms.uStoreDisplay={value:atlas};
    shader.uniforms.uStoreEntrance={value:entrance?1:0};
    shader.fragmentShader='uniform sampler2D uStoreDisplay; uniform float uStoreEntrance;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      vec2 sp=vMapUv*vec2(512.,-384.)+vec2(0.,384.);
      float rail=mod(sp.x-17.,118.);
      bool pane=sp.x>22. && sp.x<490. && rail>5. && sp.y>82. && sp.y<340. && abs(sp.y-138.5)>2.5;
      bool door=uStoreEntrance>.5 && sp.x>=257. && sp.x<=367. && sp.y>=142.;
      vec2 sx=dFdx(vMapUv), sy=dFdy(vMapUv);
      vec3 ex=dFdx(-vViewPosition), ey=dFdy(-vViewPosition);
      float det=sx.x*sy.y-sx.y*sy.x;
      vec3 tu=ex*sy.y-ey*sx.y, tv=ey*sx.x-ex*sy.x;
      float detail=1.-smoothstep(4.,10.,max(fwidth(sp.x),fwidth(sp.y)));
      if(pane && !door && detail>0. && abs(det)>1e-11) {
        vec3 u=normalize(tu)*sign(det),v=normalize(tv)*sign(det),eye=normalize(vViewPosition);
        float incidence=max(.24,abs(dot(eye,cross(u,v))));
        vec2 slope=clamp(-vec2(dot(eye,u),dot(eye,v))/incidence,vec2(-1.3),vec2(1.3));
        vec2 uvPerMeter=vec2(abs(det))/max(vec2(length(tu),length(tv)),vec2(1e-9));
        vec2 offset=clamp(slope*uvPerMeter,vec2(-.15,-.16),vec2(.15,.16));
        vec2 rear=clamp(vMapUv+offset*.92,vec2(.002),vec2(.998));
        vec2 front=clamp(vMapUv+offset*.34,vec2(.002),vec2(.998));
        vec3 interior=texture2D(uStoreDisplay,vec2(rear.x,.5+.5*rear.y)).rgb;
        vec4 counter=texture2D(uStoreDisplay,vec2(front.x,.5*front.y));
        interior=mix(interior,counter.rgb,counter.a);
        // The original coating lies at the unshifted window plane.
        float sheen=clamp(dot(sp-vec2(0.,80.),vec2(170.,230.))/81800.,0.,1.);
        vec4 reflection=sheen<.62 ? mix(vec4(.557,.690,.722,.54),vec4(.545,.663,.690,.22),sheen/.62)
          : mix(vec4(.545,.663,.690,.22),vec4(.243,.373,.384,.27),(sheen-.62)/.38);
        vec3 glazing=mix(interior,sRGBTransferEOTF(vec4(reflection.rgb,1.)).rgb,reflection.a);
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuse*glazing,detail);
      }`);
  };
  material.customProgramCacheKey=()=> 'escaparate-dos-planos-v1';
}
