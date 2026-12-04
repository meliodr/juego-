import * as T from 'three';
import type { TangentFrame } from './planet';

type Hill = readonly [east:number,south:number,length:number,width:number,rise:number,bearing:number,phase:number];
// Elongated urban greenways between actual streets, with setbacks from doors and the kaiju yard.
const greenways:Hill[]=[
  [-61,320,64,36,21,-19,.6], [54,333,48,33,13,21,1.4],
  [-230,217,54,36,23,-34,2.7], [231,219,59,35,26,33,1.1],
  [-178,-242,82,48,36,66,1.7], [138,-279,71,44,31,-56,3.8],
];
const ramps:Hill[]=[
  [-420,-596,344,163,145,69,.6],[-126,-623,275,130,112,84,1.7],
  [408,-526,268,151,137,-46,3.8], [570,-176,208,121,95,-16,2.4],
];
const prepare=([x,z,length,width,rise,bearing,phase]:Hill)=>{
  const angle=bearing*Math.PI/180;
  return {x,z,length,width,rise,phase,sin:Math.sin(angle),cos:Math.cos(angle)};
};
const local=greenways.map(prepare),outer=ramps.map(prepare);
export const CENTRAL_GREENWAYS=greenways;

function landform(x:number,z:number,sites:typeof local) {
  let elevation=0;
  for(const s of sites) {
    const dx=x-s.x,dz=z-s.z;
    const u=(dx*s.sin+dz*s.cos)/s.length, v=(dx*s.cos-dz*s.sin)/s.width;
    const footprint=u*u+v*v;
    if(footprint>=1)continue;
    const envelope=(1-footprint)**1.7;
    const spine=v-.19*Math.sin(3.7*u+s.phase)-.09*Math.sin(7*u-s.phase);
    const cliff=(.81+.19*Math.cos(u*7.3+s.phase))*Math.exp(-4.4*spine*spine);
    const ribs=.10*Math.cos(13*u+v*3+s.phase)*Math.exp(-5*(v-.34)**2);
    const wash=Math.exp(-((v+.30+.18*Math.sin(u*4+s.phase))**2)/.022);
    const spur=Math.exp(-((u-.33)**2/.16+(v+.38)**2/.055));
    const form=.32+.73*cliff+ribs-.18*wash+.19*spur;
    elevation=Math.max(elevation,s.rise*envelope*form);
  }
  return elevation;
}

/** Ochre and grey bedding on the more exposed flanks, fading into the meadow at the toe. */
export function centralHillBedrock(dir:T.Vector3,frame:TangentFrame,radius:number,elevation:number,slope:number) {
  const scale=radius/dir.dot(frame.up),x=dir.dot(frame.right)*scale,z=dir.dot(frame.forward)*scale;
  const plateau=T.MathUtils.smoothstep(landform(x,z,local),1.2,6.5);
  const dip=elevation+x*.07-z*.04+1.5*Math.sin(x*.06);
  const layer=.4+.6*T.MathUtils.smoothstep(Math.cos(dip*1.44),-.25,.65);
  return plateau*T.MathUtils.smoothstep(slope,.014,.20)*layer;
}

/** Long ridgelines north and east of the urban basin. Street and settlement exclusion masks
 * are applied by the planetary height field before this becomes the shared ground surface. */
export function centralSkylineRise(dir:T.Vector3,frame:TangentFrame,radius:number):number {
  const dot=dir.dot(frame.up);if(dot<.78)return 0;
  return landform(radius*dir.dot(frame.right)/dot,radius*dir.dot(frame.forward)/dot,outer);
}

const divisions=7, pitch=divisions+1;
const key=(a:number,b:number)=>a*2+Number(b<a);
const clamp=T.MathUtils.clamp;

export interface PlatformGrade {
  frame:TangentFrame;
  radius:number;
}

/** Refine only occupied terrain faces. Rendering and support reference the same fine
 * triangles. New vertices on an unaffected edge lie on its original plane. */
export class TerrainRefinement {
  readonly positions:number[]=[];
  readonly uvs:number[]=[];
  readonly triangles=new Map<number,number[]>();
  readonly originalVertexCount:number;
  private readonly fineFaces=new Map<number,Int32Array>();
  private readonly shared=new Map<string,number>();
  private readonly bary=new T.Vector3();
  private readonly verts=[new T.Vector3(),new T.Vector3(),new T.Vector3()];
  outerRadius=0;
  constructor(base:Float32Array,w:number,h:number,frame:TangentFrame,radius:number,platforms:PlatformGrade[]) {
    this.originalVertexCount=base.length/3;
    const p=new T.Vector3(),dir=new T.Vector3();
    const [a,b,c]=this.verts;
    const build=(ia:number,ib:number,ic:number)=>{
      a.fromArray(base,ia*3);b.fromArray(base,ib*3);c.fromArray(base,ic*3);
      dir.copy(a).add(b).add(c).normalize();
      const dot=dir.dot(frame.up);
      const x=radius*dir.dot(frame.right)/dot,z=radius*dir.dot(frame.forward)/dot;
      const greenway=dot>.957 && local.some(s=>Math.hypot(x-s.x,z-s.z)<Math.max(s.length,s.width)+51);
      const pad=platforms.find(site=>dir.dot(site.frame.up)>Math.cos(76/radius));
      if(!greenway && !pad)return;
      const indices=new Int32Array(pitch*pitch),triangles:number[]=[];
      const face=key(ia,ib);
      for(let i=0;i<=divisions;i++)for(let j=0;j<=divisions-i;j++){
        const u=i/divisions,v=j/divisions;
        p.copy(a).multiplyScalar(1-u-v).addScaledVector(b,u).addScaledVector(c,v);
        // Share boundary vertices across adjacent refined faces.
        const tag=Math.round(p.x*1000)+'/'+Math.round(p.y*1000)+'/'+Math.round(p.z*1000);
        let id=this.shared.get(tag);
        if(id===undefined) {
          dir.copy(p).normalize();const k=radius/dir.dot(frame.up);
          let rise=greenway ? landform(dir.dot(frame.right)*k,dir.dot(frame.forward)*k,local) : 0;
          if(pad) {
            const cosine=dir.dot(pad.frame.up),target=pad.radius/cosine;
            const dx=Math.abs(target*dir.dot(pad.frame.right)), dz=Math.abs(target*dir.dot(pad.frame.forward));
            const outside=Math.max(dx-11,dz-10);
            // Keep all triangles supporting the 22 × 20 m slab on its actual tangent plane.
            // The shoulder rejoins the untouched terrain before the access road.
            rise+=(target-p.length())*(1-T.MathUtils.smoothstep(outside,8,15));
          }
          p.addScaledVector(dir,rise);
          id=this.positions.length/3;this.shared.set(tag,id);
          this.positions.push(Math.fround(p.x),Math.fround(p.y),Math.fround(p.z));
          const phi=(Math.atan2(dir.z,-dir.x)+2*Math.PI)%(2*Math.PI);
          this.uvs.push(phi/(2*Math.PI),1-Math.acos(dir.y)/Math.PI);
          this.outerRadius=Math.max(this.outerRadius,p.length());
        }
        indices[i*pitch+j]=id;
      }
      for(let i=0;i<divisions;i++)for(let j=0;j<divisions-i;j++){
        const k=i*pitch+j;
        triangles.push(indices[k],indices[k+pitch],indices[k+1]);
        if(i+j<divisions-1)triangles.push(indices[k+pitch],indices[k+pitch+1],indices[k+1]);
      }
      this.fineFaces.set(face,indices);
      this.triangles.set(face,triangles);
    };
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const a=y*(w+1)+x+1,b=a-1,c=b+w+1,d=c+1;
      if(y)build(a,b,d);if(y<h-1)build(b,c,d);
    }
    this.shared.clear();
  }
  refineGeometry(geometry:T.SphereGeometry) {
    const n=this.originalVertexCount;
    const p=new Float32Array(n*3+this.positions.length),uv=new Float32Array(n*2+this.uvs.length);
    p.set(geometry.attributes.position.array);p.set(this.positions,n*3);
    uv.set(geometry.attributes.uv.array);uv.set(this.uvs,n*2);
    const ix=geometry.index!.array,out:number[]=[];
    for(let i=0;i<ix.length;i+=3){
      const replacement=this.triangles.get(key(ix[i],ix[i+1]));
      if(replacement)for(const index of replacement)out.push(n+index);
      else out.push(ix[i],ix[i+1],ix[i+2]);
    }
    geometry.setAttribute('position',new T.BufferAttribute(p,3));geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
    geometry.deleteAttribute('normal');geometry.setIndex(out);geometry.userData.firstRefinedVertex=n;
  }
  surface(ia:number,ib:number,ray:T.Ray,hit:T.Vector3,a:T.Vector3,b:T.Vector3,c:T.Vector3) {
    const indices=this.fineFaces.get(key(ia,ib));if(!indices)return;
    T.Triangle.getBarycoord(hit,a,b,c,this.bary);
    const i=Math.min(divisions-1,Math.floor(clamp(this.bary.y,0,1)*divisions));
    const j=Math.min(divisions-i-1,Math.floor(clamp(this.bary.z,0,1)*divisions));
    const k=i*pitch+j,[p,q,r]=this.verts;
    p.fromArray(this.positions,indices[k]*3);q.fromArray(this.positions,indices[k+pitch]*3);r.fromArray(this.positions,indices[k+1]*3);
    if(ray.intersectTriangle(p,q,r,false,hit))return;
    if(i+j<divisions-1){
      p.fromArray(this.positions,indices[k+pitch+1]*3);
      ray.intersectTriangle(q,p,r,false,hit);
    }
  }
}
