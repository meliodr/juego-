import * as T from 'three';
import { PLANET_RADIUS, getPlanetElevation, getRegionDef, latLonToDir, placeOnSphere } from './planet';

type Species = 'vencejos'|'gaviotas'|'milanos';
type Point = [number,number,number];

function birdGeometry(species:Species) {
  const positions:number[]=[],flex:number[]=[],colors:number[]=[];
  const pale=species==='gaviotas'?0xdeddd1:species==='milanos'?0x987153:0x686658;
  const dark=species==='gaviotas'?0x555859:0x352f2b;
  const wing=species==='milanos'?.48:species==='gaviotas'?.42:.32;
  const tri=(a:Point,b:Point,c:Point,color:number,moving=false)=>{
    const tint=new T.Color(color);
    for(const p of [a,b,c]){positions.push(...p);colors.push(tint.r,tint.g,tint.b);flex.push(moving?1:0);}
  };
  const beak:Point=[0,.018,.30], tail:Point=[0,.025,-.29], belly:Point=[0,-.075,-.01],back:Point=[0,.073,.02];
  for(const side of [-1,1]){
    const shoulder:Point=[side*.06,.028,.125],hip:Point=[side*.062,.012,-.15];
    tri(shoulder,beak,back,pale);tri(beak,shoulder,belly,pale);tri(shoulder,back,hip,dark);
    tri(hip,belly,shoulder,pale);tri(hip,back,tail,dark);tri(tail,belly,hip,pale);
    tri(hip,[side*(species==='milanos'?.19:.12),.008,-.41],tail,dark);
    const elbow:Point=[side*wing,.075,.085],tip:Point=[side*.77,.00,species==='vencejos'?-.30:-.18];
    const wrist:Point=[side*(wing+.09),.045,-.095], root:Point=[side*.045,.03,-.13];
    tri(shoulder,elbow,root,pale,true);tri(root,elbow,wrist,pale,true);tri(elbow,tip,wrist,dark,true);
    if(species==='milanos')for(let i=0;i<3;i++)tri(wrist,[side*(.68-i*.036),.0,-.21-i*.037],elbow,dark,true);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.setAttribute('wing',new T.Float32BufferAttribute(flex,1));g.computeVertexNormals();
  return g;
}

function habitat(city:'central'|'puerto_delta',x:number,z:number) {
  const p=new T.Vector3();
  placeOnSphere(getRegionDef(city).frame,x,0,z,p);
  return p.normalize();
}

export class BirdFlocks {
  private readonly time={value:0};
  private readonly dummy=new T.Object3D();
  private readonly flocks: {mesh:T.InstancedMesh;birds:number;species:Species;spread:number;height:number;pace:number;scale:number;center:T.Vector3;up:T.Vector3}[]=[];
  private lastCall=-20;
  readonly visible={birds:0,species:''};
  snapshot() {
    const flock=this.flocks.find(f=>f.mesh.visible);
    const position=new T.Vector3();
    if(flock) {
      flock.mesh.getMatrixAt(0,this.dummy.matrix);
      position.setFromMatrixPosition(this.dummy.matrix).applyQuaternion(flock.mesh.quaternion).add(flock.center);
    }
    return {...this.visible,position:flock?position.toArray():null,seconds:this.time.value};
  }

  constructor(scene:T.Scene){
    const material=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.94});
    material.onBeforeCompile=shader=>{
      shader.uniforms.uBirdTime=this.time;
      shader.vertexShader='attribute float wing, birdPhase; uniform float uBirdTime;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        float wave=uBirdTime*(7.8+fract(birdPhase)*2.)+birdPhase;
        float glide=smoothstep(-.52,.55,sin(uBirdTime*.63+birdPhase*.63));
        float span=abs(position.x);
        float stroke=.17+glide*(sin(wave)*.58+.14*sin(wave-1.5)*span);
        transformed.y+=wing*span*sin(stroke);
        transformed.x*=mix(1.,cos(stroke),wing);
      `);
    };
    const add=(dir:T.Vector3,species:Species,birds:number,spread:number,height:number,pace:number,scale:number)=>{
      const mesh=new T.InstancedMesh(birdGeometry(species),material,birds);
      const east=new T.Vector3(dir.z,0,-dir.x).normalize(), south=east.clone().cross(dir);
      mesh.position.copy(dir).multiplyScalar(PLANET_RADIUS+getPlanetElevation(dir));
      mesh.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(east,dir,south));
      const phases=Float32Array.from({length:birds},(_,i)=>(i*5.734+1.11)%15);
      mesh.geometry.setAttribute('birdPhase',new T.InstancedBufferAttribute(phases,1));
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.boundingSphere=new T.Sphere(new T.Vector3(0,height,0),spread*1.8+20);
      mesh.name=species;mesh.visible=false;scene.add(mesh);
      this.flocks.push({mesh,birds,species,spread,height,pace,scale,center:mesh.position,up:dir});
    };
    add(habitat('central',7,-114),'vencejos',12,17,24,.19,.64);
    add(habitat('puerto_delta',16,-72),'gaviotas',9,27,13,.105,1.35);
    add(latLonToDir(9,19),'milanos',4,26,29,.087,1.58);
    add(latLonToDir(11.4,16.4),'milanos',3,31,26,.078,1.62);
  }

  update(time:number,eye:T.Vector3,sun:T.Vector3,rain:number,hidden:boolean,onCall:(seabird:boolean)=>void) {
    this.time.value=time;this.visible.birds=0;this.visible.species='';
    for(const flock of this.flocks){
      const distance=eye.distanceToSquared(flock.center);
      const day=T.MathUtils.smoothstep(flock.up.dot(sun),-.07,.13);
      flock.mesh.visible=!hidden && distance<230**2 && day>.04;
      if(!flock.mesh.visible)continue;
      const {spread,height,mesh}=flock;
      for(let i=0;i<flock.birds;i++){
        const a=time*flock.pace+i*.43+Math.sin(i*7.311)*.16, r=spread*(.73+.19*Math.sin(i*6.94));
        const lift=Math.sin(a*1.8+i)*1.7+Math.sin(a*.51+i*1.3)*1.2;
        this.dummy.position.set(Math.cos(a)*r, height+lift+rain*5+2*Math.sin(i*9.3),Math.sin(a)*r*.74+i*.37);
        this.dummy.rotation.set(.05*Math.cos(a),Math.atan2(-Math.sin(a),.74*Math.cos(a)),-.18-.13*Math.sin(a+i),'YXZ');
        this.dummy.scale.setScalar(flock.scale*(.94+.08*Math.sin(i*2.123))*day);
        this.dummy.updateMatrix();mesh.setMatrixAt(i,this.dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate=true;
      this.visible.birds+=flock.birds;this.visible.species=flock.species;
      if(rain<.37 && distance<80**2 && time-this.lastCall>8.4+2*Math.sin(flock.birds+this.lastCall)){
        onCall(flock.species==='gaviotas');this.lastCall=time;
      }
    }
  }
}
