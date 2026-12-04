import * as T from 'three';
import type { GameSettings } from '../types';
import { PLANET_RADIUS, getPlanetElevation, getUpAt } from './planet';
import { calderaUp,calderaEast,calderaNorth } from './volcanicRelief';

const ASH_CAP=88, BOMB_CAP=20, yAxis=new T.Vector3(0,1,0);
type Puff={pos:T.Vector3;velocity:T.Vector3;age:number;life:number;size:number;seed:number;kind:number};
type Bomb={pos:T.Vector3;velocity:T.Vector3;age:number;size:number};

function ashMesh() {
  const geometry=new T.InstancedBufferGeometry();
  const quad=new T.PlaneGeometry(1,1);
  geometry.index=quad.index;geometry.setAttribute('position',quad.attributes.position);geometry.setAttribute('uv',quad.attributes.uv);
  const centres=new T.InstancedBufferAttribute(new Float32Array(ASH_CAP*3),3).setUsage(T.DynamicDrawUsage);
  const traits=new T.InstancedBufferAttribute(new Float32Array(ASH_CAP*4),4).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('aCentre',centres);geometry.setAttribute('aTraits',traits);geometry.instanceCount=0;
  const material=new T.ShaderMaterial({
    fog:true,uniforms:T.UniformsUtils.clone(T.UniformsLib.fog),transparent:true,depthWrite:false,
    vertexShader:`attribute vec3 aCentre;attribute vec4 aTraits;varying vec2 vUv;varying vec4 vCloud;
      #include <fog_pars_vertex>
      void main(){vUv=uv-.5;vCloud=aTraits;vec4 mvPosition=viewMatrix*vec4(aCentre,1.);
      mvPosition.xy+=position.xy*aTraits.x;gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader:`varying vec2 vUv;varying vec4 vCloud;
      #include <fog_pars_fragment>
      float hash(vec2 v){return fract(sin(dot(v,vec2(61.7,157.3)))*4384.54);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
      void main(){vec2 p=vUv*2.;if(dot(p,p)>1.)discard;float age=vCloud.y,seed=vCloud.z;
        vec2 scroll=vec2(seed+age*.74,seed*.73-age*.82);
        float field=noise(p*3.7+scroll)*.57+noise(p*7.3-scroll*.6)*.29+noise(p*16.2+scroll)*.14;
        float edge=1.-smoothstep(.45,1.,length(p)+(field-.53)*.57);
        float fade=smoothstep(0.,.12,age)*(1.-smoothstep(.50,1.,age));
        float opacity=edge*fade*mix(.43,.77,field);
        if(opacity<.009)discard;
        vec3 ash=mix(vec3(.065,.058,.062),vec3(.40,.35,.32),field+.12*p.y-.08*p.x);
        vec3 steam=mix(vec3(.28,.30,.30),vec3(.67,.69,.67),field);
        vec3 trail=mix(vec3(.34,.22,.15),vec3(.75,.67,.53),field);
        vec3 col=vCloud.w<.5?steam:(vCloud.w<1.5?ash:trail);
        gl_FragColor=vec4(col,opacity*(vCloud.w<.5?.58:.91));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh=new T.Mesh(geometry,material);mesh.name='Ceniza y estela de ablación';mesh.frustumCulled=false;mesh.renderOrder=3;
  return {mesh,centres,traits};
}

function createMeteor() {
  const group=new T.Group(),rock=new T.Mesh(new T.IcosahedronGeometry(2.8,1),
    new T.MeshStandardMaterial({color:0x3b2725,emissive:0xff7a26,emissiveIntensity:1.9,roughness:.82,flatShading:true}));
  rock.scale.set(1.08,1,.86);
  group.add(rock);
  const material=new T.ShaderMaterial({transparent:true,blending:T.AdditiveBlending,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    vertexShader:`varying float h;varying vec3 p;void main(){p=position;h=clamp(position.y/48.+.5,0.,1.);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying float h;varying vec3 p;void main(){float f=.70+.30*sin(h*28.+p.z*1.4+p.x);
      vec3 c=mix(vec3(1.,.87,.53),vec3(1.,.22,.026),smoothstep(0.,.54,h));
      gl_FragColor=vec4(c,(1.-h)*(1.-h)*f);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  const tail=new T.Mesh(new T.ConeGeometry(5,48,12,1,true),material);tail.position.y=24;group.add(tail);
  group.visible=false;group.name='Bólido atmosférico';return group;
}

function basaltBomb():T.BufferGeometry {
  const g=new T.IcosahedronGeometry(1,1), a=g.attributes.position;
  const colors=new Float32Array(a.count*3),dir=new T.Vector3(),tint=new T.Color();
  for(let i=0;i<a.count;i++){
    dir.fromBufferAttribute(a,i);
    const fissure=.5+.5*Math.sin(dir.x*6+dir.z*5)*Math.cos(dir.y*7-dir.x*2);
    const radius=.87+.21*fissure;
    a.setXYZ(i,dir.x*radius,dir.y*radius*.84,dir.z*radius);
    tint.setRGB(.17+fissure*.79,.095+fissure*.42,.052+fissure*.09).toArray(colors,i*3);
  }
  g.setAttribute('color',new T.BufferAttribute(colors,3));g.computeVertexNormals();return g;
}

export class NaturalEventEffects {
  private readonly ash=ashMesh();
  private readonly meteor=createMeteor();
  private readonly bombs=new T.InstancedMesh(basaltBomb(),
    new T.MeshStandardMaterial({vertexColors:true,emissive:0xc6400c,emissiveIntensity:.74,roughness:.94,flatShading:true}),BOMB_CAP);
  private readonly smoke:Puff[]=[];
  private readonly ejected:Bomb[]=[];
  private smokePool:Puff[]=[];
  private bombPool:Bomb[]=[];
  private readonly obj=new T.Object3D();
  private readonly dir=new T.Vector3();
  private readonly drift=new T.Vector3();
  private rng=12773;
  private maxAsh=ASH_CAP;
  private maxBombs=BOMB_CAP;
  private ashDelay=0;
  private bombDelay=0;
  private trailDelay=0;
  constructor(scene:T.Scene){
    this.bombs.count=0;this.bombs.frustumCulled=false;this.bombs.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.ash.mesh.visible=this.bombs.visible=false;
    scene.add(this.ash.mesh,this.meteor,this.bombs);
  }
  setQuality(quality:GameSettings['particles']):void {
    this.maxAsh=quality==='baja'?28:quality==='media'?58:ASH_CAP;
    this.maxBombs=quality==='baja'?7:quality==='media'?14:BOMB_CAP;
    while(this.smoke.length>this.maxAsh)this.smokePool.push(this.smoke.shift()!);
    while(this.ejected.length>this.maxBombs)this.bombPool.push(this.ejected.shift()!);
  }
  private sample():number {this.rng=(Math.imul(this.rng,1664525)+1013904223)>>>0;return this.rng/4294967296;}
  private puff(point:T.Vector3,velocity:T.Vector3,size:number,life:number,kind:number):void {
    if(this.smoke.length>=this.maxAsh)return;
    const p=this.smokePool.pop()??{pos:new T.Vector3(),velocity:new T.Vector3(),size:0,age:0,life:0,seed:0,kind:0};
    p.pos.copy(point);p.velocity.copy(velocity);p.size=size;p.life=life;p.age=0;p.kind=kind;p.seed=this.sample()*42;
    this.smoke.push(p);
  }
  impact(point:T.Vector3):void {
    const up=getUpAt(point,this.dir);
    const east=new T.Vector3(up.z,0,-up.x);
    if(east.lengthSq()<.001)east.set(1,0,0);
    east.normalize();
    const north=new T.Vector3().crossVectors(up,east);
    for(let i=0;i<13;i++){
      const a=(i+this.sample()*.45)*Math.PI*2/13;
      const outward=this.drift.copy(east).multiplyScalar(Math.cos(a)).addScaledVector(north,Math.sin(a));
      this.obj.position.copy(point).addScaledVector(up,1).addScaledVector(outward,5+this.sample()*4);
      this.puff(this.obj.position,outward.multiplyScalar(3+this.sample()*6).addScaledVector(up,1+this.sample()*5),
        5+this.sample()*3,2.4+this.sample()*2.4,2);
    }
  }
  clear():void {
    this.smokePool.push(...this.smoke);this.bombPool.push(...this.ejected);
    this.smoke.length=this.ejected.length=this.bombs.count=this.ash.mesh.geometry.instanceCount=0;
    this.meteor.visible=this.bombs.visible=this.ash.mesh.visible=false;
    this.ashDelay=this.trailDelay=this.bombDelay=0;
  }
  update(dt:number,observer:T.Vector3,vent:T.Vector3,eruption:number,meteor:T.Vector3|null,tail:T.Vector3):void {
    const near=observer.distanceToSquared(vent)<1150**2;
    this.meteor.visible=!!meteor && observer.distanceToSquared(meteor)<1400**2;
    if(this.meteor.visible && meteor){
      this.meteor.position.copy(meteor);this.meteor.quaternion.setFromUnitVectors(yAxis,tail);
      this.trailDelay-=dt;
      if(this.trailDelay<=0){this.trailDelay=.089;this.puff(meteor,this.drift.copy(tail).multiplyScalar(1.3),7.1,4.1,2);}
    }
    if(near){
      this.ashDelay-=dt;this.bombDelay-=dt;
      if(this.ashDelay<=0){
        this.ashDelay=T.MathUtils.lerp(1.14,.115,eruption)*Math.sqrt(ASH_CAP/this.maxAsh);
        const a=this.sample()*Math.PI*2,r=1+this.sample()*5;
        this.obj.position.copy(vent).addScaledVector(calderaEast,r*Math.cos(a)).addScaledVector(calderaNorth,r*Math.sin(a));
        const vel=this.drift.copy(calderaUp).multiplyScalar(5+eruption*14+this.sample()*4)
          .addScaledVector(calderaEast,2.6+this.sample()*2).addScaledVector(calderaNorth,this.sample()*3-1);
        this.puff(this.obj.position,vel,4.5+8*eruption+this.sample()*3,6.2+2.6*eruption,eruption>.22?1:0);
      }
      if(eruption>.36 && this.bombDelay<=0 && this.ejected.length<this.maxBombs){
        this.bombDelay=(.21+this.sample()*.18)*Math.sqrt(BOMB_CAP/this.maxBombs);
        const b=this.bombPool.pop()??{pos:new T.Vector3(),velocity:new T.Vector3(),age:0,size:0};
        const a=this.sample()*Math.PI*2,side=6+this.sample()*18;
        b.pos.copy(vent);b.velocity.copy(calderaUp).multiplyScalar(27+this.sample()*25)
          .addScaledVector(calderaEast,side*Math.cos(a)).addScaledVector(calderaNorth,side*Math.sin(a));
        b.age=0;b.size=.9+this.sample()*1.7;this.ejected.push(b);
      }
    }
    for(let i=this.ejected.length-1;i>=0;i--){
      const b=this.ejected[i];b.age+=dt;b.velocity.addScaledVector(calderaUp,-12*dt);b.pos.addScaledVector(b.velocity,dt);
      if(!near || b.age>10 || (b.velocity.dot(calderaUp)<0 && b.pos.length()<=PLANET_RADIUS+getPlanetElevation(getUpAt(b.pos,this.dir))+b.size)){
        if(near)this.puff(b.pos,this.drift.copy(calderaUp).multiplyScalar(2.2),b.size*2.4,2.3,1);
        this.bombPool.push(b);this.ejected.splice(i,1);continue;
      }
    }
    // Removing a middle element shifts indices. Write compact matrices after all removals.
    for(let i=0;i<this.ejected.length;i++){
      const b=this.ejected[i];this.obj.position.copy(b.pos);this.obj.rotation.set(b.age*1.8,i,b.age*1.3);
      this.obj.scale.setScalar(b.size);this.obj.updateMatrix();this.bombs.setMatrixAt(i,this.obj.matrix);
    }
    this.bombs.count=this.ejected.length;this.bombs.visible=this.bombs.count>0;
    if(this.bombs.visible)this.bombs.instanceMatrix.needsUpdate=true;
    for(let i=this.smoke.length-1;i>=0;i--){
      const p=this.smoke[i];p.age+=dt;
      if(p.age>=p.life || observer.distanceToSquared(p.pos)>1450**2){this.smokePool.push(p);this.smoke.splice(i,1);continue;}
      p.pos.addScaledVector(p.velocity,dt);
    }
    for(let i=0;i<this.smoke.length;i++){
      const p=this.smoke[i],t=p.age/p.life;
      this.ash.centres.setXYZ(i,p.pos.x,p.pos.y,p.pos.z);
      this.ash.traits.setXYZW(i,p.size*(1+t*(p.kind===1?4.9:2.6)),t,p.seed,p.kind);
    }
    this.ash.mesh.geometry.instanceCount=this.smoke.length;this.ash.mesh.visible=this.smoke.length>0;
    if(this.smoke.length)this.ash.centres.needsUpdate=this.ash.traits.needsUpdate=true;
  }
  stats(){return {puffBudget:this.maxAsh,bombBudget:this.maxBombs,puffs:this.smoke.length,bombs:this.ejected.length,fireball:this.meteor.visible,
    draws:Number(this.ash.mesh.visible)+Number(this.bombs.visible)+2*Number(this.meteor.visible)};}
}
