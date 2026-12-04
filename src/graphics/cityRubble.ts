import * as THREE from 'three';

type Tint = readonly [number, number];
type Vertex = [number, number, number];
const neutral: Tint = [0xb8ada0,0x696965];

/** Tileable mineral grains and dust. One small mipmapped texture serves every collapsed lot. */
export function cityRubbleTexture() {
  const size=128,data=new Uint8Array(size*size*4),patches=new Float32Array(64);
  let seed=243713;
  const noise=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  for(let i=0;i<patches.length;i++)patches[i]=noise();
  const sample=(x:number,y:number)=>patches[(y%8)*8+(x%8)];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x/16,v=y/16,ix=Math.floor(u),iy=Math.floor(v);
    const t=THREE.MathUtils.smoothstep(u-ix,0,1),s=THREE.MathUtils.smoothstep(v-iy,0,1);
    const mottling=THREE.MathUtils.lerp(THREE.MathUtils.lerp(sample(ix,iy),sample(ix+1,iy),t),
      THREE.MathUtils.lerp(sample(ix,iy+1),sample(ix+1,iy+1),t),s);
    const grain=noise(),vital=145+41*mottling+25*noise()+(grain<.13?-54:grain>.79?36:0);
    const index=(x+y*size)*4;
    data[index]=vital+3;data[index+1]=vital;data[index+2]=vital-3;data[index+3]=255;
  }
  const texture=new THREE.DataTexture(data,size,size);
  texture.name='Árido de demolición';
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.minFilter=THREE.LinearMipmapLinearFilter;texture.magFilter=THREE.LinearFilter;
  texture.generateMipmaps=true;texture.needsUpdate=true;
  return texture;
}

/** A single baked mesh holds the compacted bed, its broken edges and painted masonry chips. */
export function cityRubbleGeometry(id:string,hx:number,hz:number,height:number,colors:Tint=neutral,loose=false) {
  let seed=2166136261;
  for(const char of id)seed=Math.imul(seed^char.charCodeAt(0),16777619);
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
  const pos:number[]=[],rgb:number[]=[],uv:number[]=[];
  const pigment=new THREE.Color(),facade=new THREE.Color(colors[0]),roof=new THREE.Color(colors[1]);
  const aggregate=new THREE.Color(0x998f82),core=new THREE.Color(0x817b73),dust=new THREE.Color(0xa29788);
  function face(a:Vertex,b:Vertex,c:Vertex,color:THREE.Color,light:number) {
    const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],ex=c[0]-a[0],ey=c[1]-a[1],ez=c[2]-a[2];
    const nx=Math.abs(dy*ez-dz*ey),ny=Math.abs(dz*ex-dx*ez),nz=Math.abs(dx*ey-dy*ex);
    const top=ny>=nx && ny>=nz,sideX=!top && nx>=nz;
    for(const p of [a,b,c]){
      pos.push(...p);rgb.push(color.r*light,color.g*light,color.b*light);
      uv.push((sideX?p[2]:p[0])*.57,(top?p[2]:p[1])*.57);
    }
  }
  function chunk(cx:number,cy:number,cz:number,rx:number,rz:number,h:number,tint:THREE.Color,angle:number){
    const n=5+Math.floor(random()*3),lo:Vertex[]=[],hi:Vertex[]=[];
    const pitch=(random()-.5)*.58,roll=(random()-.5)*.65;
    for(let i=0;i<n;i++){
      const a=(i+.36*random())*Math.PI*2/n, x=Math.cos(a)*rx*(.73+.27*random()),z=Math.sin(a)*rz*(.72+.28*random());
      const dx=x*Math.cos(angle)-z*Math.sin(angle),dz=x*Math.sin(angle)+z*Math.cos(angle);
      lo.push([cx+dx,cy,cz+dz]);
      hi.push([cx+dx*(.67+.29*random()),cy+h*(.65+.17*random()+pitch*x/rx+roll*z/rz),cz+dz*(.70+.24*random())]);
    }
    const crown:Vertex=[cx,cy+h*.98,cz];
    for(let i=0;i<n;i++){
      const j=(i+1)%n;
      face(lo[i],hi[i],lo[j],core,.72+.24*random());
      face(hi[i],hi[j],lo[j],aggregate,.72+.30*random());
      face(crown,hi[j],hi[i],tint,.82+.18*random());
      if(loose && i>0 && j>0)face(lo[0],lo[i],lo[j],core,.84);
    }
  }
  if(loose){
    chunk(0,-height/2,0,hx,hz,height,facade,.14);
  }else{
    // A continuous fractured surface lies within 8 cm of the supporting OBB. Its skirt
    // descends into the terrain, including on lots straddling a change in elevation.
    const n=8,grid:Vertex[][]=[];
    for(let z=0;z<=n;z++){
      const row:Vertex[]=[];grid.push(row);
      for(let x=0;x<=n;x++)row.push([
        hx*(2*x/n-1)+(x===0||x===n?0:(random()-.5)*hx/n*.65),
        height+(random()-.50)*.14,
        hz*(2*z/n-1)+(z===0||z===n?0:(random()-.5)*hz/n*.65),
      ]);
    }
    for(let z=0;z<n;z++)for(let x=0;x<n;x++){
      const a=grid[z][x],b=grid[z][x+1],c=grid[z+1][x],e=grid[z+1][x+1];
      face(a,c,b,dust,.72+.20*random());face(b,c,e,dust,.72+.20*random());
    }
    const perimeter:Vertex[]=[...grid[0].slice(0,n),...grid.slice(0,n).map(row=>row[n]),...grid[n].slice(1).reverse(),
      ...grid.slice(1).reverse().map(row=>row[0])];
    const feet:Vertex[]=perimeter.map(p=>[p[0]*(1.04+random()*.12),-.45-random()*.24,p[2]*(1.05+random()*.10)]);
    for(let i=0;i<perimeter.length;i++){
      const j=(i+1)%perimeter.length;
      face(feet[i],perimeter[i],feet[j],core,.68+.22*random());
      face(perimeter[i],perimeter[j],feet[j],aggregate,.72+.23*random());
    }
    // Larger fractured floor plates cross a field of small aggregate. Broken roof
    // tile and exterior plaster retain the colours of the original building.
    const scale=Math.min(hx,hz),pieces=Math.min(105,36+Math.round(hx*hz*.21));
    for(let i=0;i<pieces;i++){
      const x=(random()*2-1)*hx*.96,z=(random()*2-1)*hz*.96;
      const plate=i<12,rx=plate?scale*(.18+.17*random()):.13+scale*.08*random();
      const rz=plate?rx*(.32+.49*random()):rx*(.48+.55*random());
      const paint=i%6<2?facade:i%6===2?roof:aggregate;
      pigment.copy(paint).lerp(dust,.16+.30*random());
      chunk(x,height-.065,z,rx,rz,(plate?.18:.09)+random()*(plate?.26:.21),pigment,random()*Math.PI*2);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.computeVertexNormals();geometry.computeBoundingSphere();
  return geometry;
}
