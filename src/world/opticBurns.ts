import * as THREE from 'three';
import type { OBBCollider, SurfaceType } from '../types';
import type { CollisionWorld } from './collision';
import type { OpticContact } from './opticTrace';
import { PLANET_RADIUS, SEA_LEVEL, getPlanetElevation } from './planet';

type Triple = [number,number,number];
export interface SavedBurn {
  id: string; surface: SurfaceType; anchor: Triple; facing: Triple;
  world: Triple; size: number; char: number; heat: number; remaining: number;
}
interface Burn {
  id: string; surface: SurfaceType;
  anchor: THREE.Vector3; facing: THREE.Vector3; point: THREE.Vector3; normal: THREE.Vector3;
  size: number; char: number; heat: number; burnUntil: number; nextDamage: number; lastTouch: number;
}
const MAX_SCARS = 48, MAX_PLUMES = 8;
const surfaces: SurfaceType[] = ['concrete','asphalt','metal','sand','grass','water','wood'];
const normalZ = new THREE.Vector3(0,0,1);
const tuple = (v: unknown): v is Triple => Array.isArray(v) && v.length===3 && v.every(Number.isFinite);

const noise = `
float hash(vec2 p){return fract(sin(dot(p,vec2(41.23,289.57)))*43758.5453);}
float noise2(vec2 p){vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
`;

function overlay(plume: boolean, count: number) {
  const geometry = new THREE.PlaneGeometry(1,1);
  const info = new THREE.InstancedBufferAttribute(new Float32Array(count*3),3);
  info.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('burnInfo',info);
  const material = new THREE.ShaderMaterial({
    uniforms:{clock:{value:0}}, transparent:true, depthWrite:false, side:THREE.DoubleSide,
    polygonOffset:!plume,polygonOffsetFactor:-2,polygonOffsetUnits:-2,
    vertexShader: `attribute vec3 burnInfo; varying vec3 vInfo; varying vec2 tex;
      void main(){tex=uv;vInfo=burnInfo; vec3 center=instanceMatrix[3].xyz;
      ${plume ? `vec3 up=normalize(center),cameraRight=cross(up,cameraPosition-center);
      if(dot(cameraRight,cameraRight)<.00001)cameraRight=vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x);
      float width=length(instanceMatrix[0].xyz);
      vec3 p=center+normalize(cameraRight)*position.x*width+up*uv.y*width*1.95;
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);` :
      'gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.);'} }`,
    fragmentShader: `uniform float clock;varying vec3 vInfo;varying vec2 tex;${noise}
    void main(){${plume ? `
      float t=clock, y=tex.y, seed=vInfo.z;
      vec2 p=vec2((tex.x-.5)*2.,y);
      vec2 flow=vec2(p.x*2.9+seed,y*4.5-t*1.9);
      float eddy=noise2(flow)*.65+noise2(flow*2.6+.3*t)*.35;
      float x=p.x+(eddy-.50)*(.15+y*.75)+sin(y*8.-t*3.+seed)*y*.13;
      float center=.83-abs(x-.08*sin(t*3.+y*9.))*(1.02+y*.7);
      float left=.54-abs(x+.34-.07*cos(t*4.2+y*8.))*1.65;
      float right=.59-abs(x-.31+.08*sin(t*3.6-y*7.))*1.82;
      float fuel=max(max(center,left),right)-y+(eddy-.55)*.57;
      float vapor=noise2(vec2(p.x*3.3+seed,y*5.-t*1.4));
      float smoke=(1.-smoothstep(.18,.89,abs(x+y*.23-.10*sin(t+y*5.)))) *
        smoothstep(.20,.72,vapor)*smoothstep(.08,.29,y)*(1.-smoothstep(.69,1.,y));
      float alpha;vec3 c;
      if(vInfo.y>.5){alpha=smoke*.57;c=vec3(.69,.78,.84);}
      else{float tongue=smoothstep(.04,.15,fuel)*smoothstep(0.,.018,y);
        vec3 fire=mix(vec3(.72,.037,.004),vec3(1.,.33,.017),smoothstep(.12,.39,fuel));
        fire=mix(fire,vec3(1.,.85,.32),smoothstep(.36,.71,fuel));
        c=mix(vec3(.076,.068,.065),fire,tongue);
        alpha=max(smoke*.62,tongue*(1.-.18*y));}
      alpha*=vInfo.x;if(alpha<.015)discard;gl_FragColor=vec4(c,alpha);` :
      `vec2 p=(tex-.5)*2.;float ash=noise2(tex*14.+vInfo.z);
      float d=length(p)+.22*(noise2(tex*5.+vInfo.z)-.5);
      float edge=1.-smoothstep(.62,1.,d);float alpha=edge*vInfo.x;
      if(alpha<.02)discard;
      vec3 c=mix(vec3(.018,.013,.011),vec3(.12,.095,.072),ash*.65);
      c+=vec3(.95,.13,.018)*vInfo.y*pow(max(0.,1.-d),2.5)*(.3+.7*ash);
      gl_FragColor=vec4(c,alpha);`}
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  });
  const mesh = new THREE.InstancedMesh(geometry,material,count);
  mesh.name=plume?'Llamas y vapor óptico':'Marcas de quemado';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled=false;
  mesh.renderOrder=plume?8:2;
  mesh.count=0;mesh.visible=false;
  return {mesh,info,material};
}

/** Fixed-size world effects. Moving vehicles and props own their decals in collider-local coordinates. */
export class OpticBurns {
  private marks: Burn[]=[];
  private readonly scars=overlay(false,MAX_SCARS);
  private readonly plumes=overlay(true,MAX_PLUMES);
  private readonly transform=new THREE.Object3D();
  private readonly a=new THREE.Vector3();
  private readonly n=new THREE.Vector3();
  private clock=0;
  private nextUpdate=0;
  private lastUpdate=0;
  public quenched=0;
  public combustions=0;

  constructor(scene:THREE.Scene,private readonly world:CollisionWorld) {
    scene.add(this.scars.mesh,this.plumes.mesh);
  }

  touch(hit:OpticContact) {
    if(!hit.id || !hit.surface || hit.tag==='npc') return;
    const box=this.world.getBoxById(hit.id);
    this.a.copy(hit.point);this.n.copy(hit.normal);
    if(box) {
      this.a.sub(box.origin).applyQuaternion(box.invQuat);
      this.n.applyQuaternion(box.invQuat);
    }
    const size=box ? this.faceSize(box,this.n) : hit.surface==='grass'?1.25:.86;
    if(box){
      const half=size*.49;
      if(Math.abs(this.n.x)<.8)this.a.x=THREE.MathUtils.clamp(this.a.x,box.minX+half,box.maxX-half);
      if(Math.abs(this.n.y)<.8)this.a.y=THREE.MathUtils.clamp(this.a.y,box.minY+half,box.maxY-half);
      if(Math.abs(this.n.z)<.8)this.a.z=THREE.MathUtils.clamp(this.a.z,box.minZ+half,box.maxZ-half);
    }
    let mark=this.marks.find(m=>m.id===hit.id && m.anchor.distanceToSquared(this.a)<(.55*size)**2 && m.facing.dot(this.n)>.75);
    if(!mark) {
      if(this.marks.length===MAX_SCARS) {
        let oldest=0;
        for(let i=1;i<this.marks.length;i++) if(this.marks[i].lastTouch<this.marks[oldest].lastTouch)oldest=i;
        this.marks.splice(oldest,1);
      }
      mark={id:hit.id,surface:hit.surface,anchor:this.a.clone(),facing:this.n.clone(),point:hit.point.clone(),
        normal:hit.normal.clone(),size,char:0,heat:0,burnUntil:0,nextDamage:0,lastTouch:this.clock};
      this.marks.push(mark);
    }
    mark.lastTouch=this.clock;
    mark.heat=Math.min(1,mark.heat+.18);
    if(hit.surface==='water'){
      mark.burnUntil=this.clock+.65;
      this.quenchAt(hit.point,1.8);
    } else {
      mark.char=Math.min(.94,mark.char+.14);
      const combustible=hit.surface==='wood'||hit.surface==='grass';
      if(combustible && mark.heat>=.73 && mark.burnUntil<=this.clock &&
          this.marks.filter(m=>m.burnUntil>this.clock).length<MAX_PLUMES) {
        mark.burnUntil=this.clock+4.6;mark.nextDamage=this.clock+1.15;this.combustions++;
      }
    }
    this.nextUpdate=0;
    return mark.heat;
  }

  private faceSize(b:OBBCollider,n:THREE.Vector3) {
    const widths=[b.maxX-b.minX,b.maxY-b.minY,b.maxZ-b.minZ];
    const axis=Math.abs(n.x)>.8?0:Math.abs(n.y)>.8?1:2;
    return Math.max(.09,Math.min(1.10,widths[(axis+1)%3]*.78,widths[(axis+2)%3]*.78));
  }
  private quenchAt(point:THREE.Vector3,radius:number) {
    for(const m of this.marks) if(m.surface!=='water' && m.burnUntil>this.clock && m.point.distanceToSquared(point)<radius*radius){
      m.burnUntil=0;m.heat=0;this.quenched++;
    }
  }

  update(dt:number,onBurn:(id:string,p:THREE.Vector3,n:THREE.Vector3)=>boolean) {
    this.clock+=dt;
    this.plumes.material.uniforms.clock.value=this.clock;
    if(!this.marks.length || this.clock<this.nextUpdate)return;
    const tick=this.clock-this.lastUpdate;
    this.lastUpdate=this.clock;
    let active=false;
    let decals=0,flames=0;
    for(let i=this.marks.length-1;i>=0;i--){
      const m=this.marks[i],water=m.surface==='water';
      if(water && m.burnUntil<=this.clock){this.marks.splice(i,1);continue;}
      if(m.id!=='terrain' && m.id!=='ocean'){
        const b=this.world.getBoxById(m.id);
        if(!b || !b.isSolid)continue;
        if(b.tag==='prop'||b.tag==='vehicle'||b.tag==='crate'||b.tag==='debris')active=true;
        m.point.copy(m.anchor).applyQuaternion(b.quat).add(b.origin);
        m.normal.copy(m.facing).applyQuaternion(b.quat);
        if(m.burnUntil>this.clock && m.point.length()<PLANET_RADIUS+SEA_LEVEL-.05 &&
           getPlanetElevation(this.a.copy(m.point).normalize())<SEA_LEVEL){
          m.burnUntil=0;m.heat=0;this.quenched++;
        }
      }
      if(this.clock-m.lastTouch>.14)m.heat=Math.max(0,m.heat-tick*.72);
      if(m.heat>0||m.burnUntil>this.clock)active=true;
      const t=this.transform;
      if(!water) {
        t.position.copy(m.point).addScaledVector(m.normal,.012);
        t.quaternion.setFromUnitVectors(normalZ,m.normal);
        t.scale.setScalar(m.size);t.updateMatrix();
        this.scars.mesh.setMatrixAt(decals,t.matrix);
        this.scars.info.setXYZ(decals++,m.char,m.heat,(i+1)*.79);
      }
      if(m.burnUntil<=this.clock)continue;
      if(!water && this.clock>=m.nextDamage){
        m.nextDamage=this.clock+.80;
        if(onBurn(m.id,m.point,m.normal)){
          const up=this.a.copy(m.point).normalize();
          const elevation=getPlanetElevation(up);
          if(m.point.length()-(PLANET_RADIUS+elevation)<4 && elevation>SEA_LEVEL+.05){
            m.id='terrain';m.surface='grass';m.facing.copy(up);m.normal.copy(up);
            m.point.copy(up).multiplyScalar(PLANET_RADIUS+elevation);
            m.anchor.copy(m.point);m.size=Math.max(.8,m.size);
          } else m.burnUntil=0;
        }
      }
      if(flames===MAX_PLUMES)continue;
      t.position.copy(m.point).addScaledVector(m.normal,.018);
      t.quaternion.identity();
      t.scale.setScalar(water?1.4:Math.max(.47,m.size*1.22));t.updateMatrix();
      this.plumes.mesh.setMatrixAt(flames,t.matrix);
      this.plumes.info.setXYZ(flames++,Math.min(1,(m.burnUntil-this.clock)*2.4),water?1:0,i*1.37);
    }
    this.nextUpdate=this.clock+(active?.075:.42);
    for(const [group,count] of [[this.scars,decals],[this.plumes,flames]] as const){
      group.mesh.count=count;group.mesh.visible=count>0;
      if(count){group.mesh.instanceMatrix.needsUpdate=true;group.info.needsUpdate=true;}
    }
  }

  capture():SavedBurn[] {
    return this.marks.filter(m=>m.surface!=='water').map(m=>({id:m.id,surface:m.surface,anchor:m.anchor.toArray(),
      facing:m.facing.toArray(),world:m.point.toArray(),size:m.size,char:m.char,heat:m.heat,
      remaining:Math.max(0,m.burnUntil-this.clock)}));
  }
  restore(data?:SavedBurn[]) {
    this.clear();
    if(!Array.isArray(data))return;
    for(const row of data.slice(-MAX_SCARS)) {
      if(!row || typeof row.id!=='string' || row.id.length>180 || !surfaces.includes(row.surface) || row.surface==='water' ||
        !tuple(row.anchor)||!tuple(row.facing)||!tuple(row.world)||Math.hypot(...row.facing)<.2 ||
        ![row.size,row.char,row.heat,row.remaining].every(Number.isFinite))continue;
      const facing=new THREE.Vector3(...row.facing).normalize();
      const elapsed=this.marks.filter(m=>m.burnUntil>this.clock).length<MAX_PLUMES ? THREE.MathUtils.clamp(row.remaining,0,4.6):0;
      this.marks.push({id:row.id,surface:row.surface,anchor:new THREE.Vector3(...row.anchor),facing,
        point:new THREE.Vector3(...row.world),normal:facing.clone(),size:THREE.MathUtils.clamp(row.size,.09,1.3),
        char:THREE.MathUtils.clamp(row.char,0,.94),heat:THREE.MathUtils.clamp(row.heat,0,1),
        burnUntil:this.clock+elapsed,nextDamage:this.clock+.8,lastTouch:this.clock});
    }
    this.refresh();
  }
  clear(center?:THREE.Vector3){
    this.marks=center?this.marks.filter(m=>m.point.distanceToSquared(center)>330**2):[];
    this.refresh();
  }
  private refresh(){
    this.scars.mesh.visible=this.plumes.mesh.visible=false;
    this.scars.mesh.count=this.plumes.mesh.count=0;
    this.nextUpdate=0;
  }
  snapshot(){return {marks:this.marks.length,scars:this.scars.mesh.count,plumes:this.plumes.mesh.count,
    burning:this.marks.filter(m=>m.surface!=='water' && m.burnUntil>this.clock).length,
    quenched:this.quenched,combustions:this.combustions};}
}
