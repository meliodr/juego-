import * as T from 'three';
import { PLANET_RADIUS, latLonToDir, smoothstep } from './planet';

export type WeatherMode = 'auto' | 'despejado' | 'bruma' | 'lluvia';
const {lerp, clamp} = T.MathUtils;
const eastPole=new T.Vector3(0,1,0);

/** Centres move along parallels. The dot product blends neighbouring climates across the globe seam. */
function front(up:T.Vector3, latitude:number, longitude:number, width:number, center?:T.Vector3):number {
  const lat=latitude*Math.PI/180;
  const x=Math.cos(lat)*Math.sin(longitude),y=Math.sin(lat),z=Math.cos(lat)*Math.cos(longitude);
  center?.set(x,y,z);
  const dot=up.x*x+up.y*y+up.z*z;
  return smoothstep(Math.cos(width),Math.cos(width*.32),dot);
}

const orbitalWeatherGLSL = `
  float sphericalNoise(vec3 p,vec3 weights){
    return texture2D(uGrain,p.yz).r*weights.x + texture2D(uGrain,p.zx+.27).r*weights.y
         + texture2D(uGrain,p.xy-.18).r*weights.z;
  }
  float vapor(vec3 n,float t){
    vec3 weights=n*n;weights*=weights;weights/=dot(weights,vec3(1.));
    vec3 p=n*vec3(1.15,1.65,1.12);
    p+=.15*vec3(sin(n.z*6.+n.y*3.+t),sin(n.x*4.-n.z*3.-t*.4),cos(n.y*5.+n.x*4.+t*.6));
    vec3 flow=vec3(t,-.24*t,.62*t);
    float broad=sphericalNoise(p+flow,weights);
    return uFine<.5?broad:broad*.63+sphericalNoise(p*2.15+flow*1.38,weights)*.37;
  }`;

export class RegionalWeather {
  mode:WeatherMode='auto';
  regional:Exclude<WeatherMode,'auto'>='despejado';
  rain=0; mist=0; wind=.24; windBearing=0; air=1; orbit=0;
  private rainField=0;
  private mistField=0;
  private fieldReady=false;
  private previousTime=0;
  private readonly up=new T.Vector3();
  private readonly east=new T.Vector3();
  private readonly south=new T.Vector3();
  private readonly travel=new T.Vector3();
  private readonly previous=new T.Vector3();
  private readonly basis=new T.Matrix4();
  private readonly bruma=latLonToDir(9,19);
  private readonly fronts=Array.from({length:4},()=>new T.Vector3());
  private readonly rainUniforms={
    uRain:{value:0},uTime:{value:0},uDay:{value:1},uShift:{value:new T.Vector3()},uWind:{value:new T.Vector2()},uDrift:{value:new T.Vector2()},
  };
  private readonly orbitalUniforms;
  readonly rainMesh:T.LineSegments;
  readonly cloudTop:T.Mesh;

  constructor(grain:T.Texture) {
    // Both ends have the same seed. Moving the camera subtracts its travel so the drops stay in the world.
    const count=600, points=new Float32Array(count*6), ends=new Float32Array(count*2);
    let seed=3867;
    const sample=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
    for(let i=0;i<count;i++){
      const x=sample(),y=sample(),z=sample();
      points.set([x,y,z,x,y,z],i*6);ends[i*2+1]=1;
    }
    const rainGeometry=new T.BufferGeometry();
    rainGeometry.setAttribute('position',new T.BufferAttribute(points,3));
    rainGeometry.setAttribute('aHead',new T.BufferAttribute(ends,1));
    this.rainMesh=new T.LineSegments(rainGeometry,new T.ShaderMaterial({
      uniforms:this.rainUniforms,transparent:true,depthWrite:false,
      vertexShader:`
        attribute float aHead;uniform float uRain,uTime,uDay;uniform vec3 uShift;uniform vec2 uWind,uDrift;
        varying float opacity;
        void main(){
          vec3 volume=vec3(30.,22.,30.);
          vec3 velocity=vec3(uWind.x,-mix(12.,17.,position.z),uWind.y);
          vec3 start=mod(position*volume+vec3(uDrift.x,velocity.y*uTime,uDrift.y)-uShift,volume)-volume*.5;
          vec3 local=start-velocity*(.014+.009*position.x)*aHead;
          vec4 mv=modelViewMatrix*vec4(local,1.);
          opacity=(.44-.37*aHead)*(.38+.62*uDay)*uRain
            *smoothstep(.8,3.,-mv.z)*(1.-smoothstep(11.,17.,length(local)));
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader:`varying float opacity;void main(){gl_FragColor=vec4(.73,.83,.89,opacity);}`,
    }));
    this.rainMesh.name='Lluvia local';this.rainMesh.renderOrder=8;this.rainMesh.frustumCulled=false;
    this.rainMesh.visible=false;
    this.orbitalUniforms={uGrain:{value:grain},uTime:{value:0},uSun:{value:new T.Vector3()},uHeight:{value:0},uFronts:{value:this.fronts},uFine:{value:1}};
    this.cloudTop=new T.Mesh(new T.SphereGeometry(PLANET_RADIUS+119,96,48),new T.ShaderMaterial({
      uniforms:this.orbitalUniforms,transparent:true,depthWrite:false,
      vertexShader:`varying vec3 vRadial;void main(){vRadial=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`
        uniform sampler2D uGrain;uniform vec3 uSun,uFronts[4];uniform float uTime,uHeight,uFine;varying vec3 vRadial;
        ${orbitalWeatherGLSL}
        void main(){
          vec3 n=normalize(vRadial);float v=vapor(n,uTime);
          float band=.5+.5*sin(n.y*16.+n.x*3.+2.*sin(n.z*4.+uTime*.8)-uTime*2.);
          float front=max(smoothstep(.87,.98,dot(n,uFronts[0])),max(smoothstep(.81,.98,dot(n,uFronts[1])),smoothstep(.84,.99,dot(n,uFronts[2]))));
          front=max(front,smoothstep(.93,.99,dot(n,uFronts[3])));
          float density=smoothstep(.48,.69,v+band*.065+front*.13-.025);
          float light=dot(n,uSun),day=smoothstep(-.08,.32,light);
          vec3 color=mix(vec3(.14,.19,.27),mix(vec3(.63,.73,.81),vec3(.96,.965,.94),density),day);
          color=mix(color,vec3(.94,.61,.44),(1.-smoothstep(.0,.23,abs(light)))*.57);
          vec3 toEye=normalize(cameraPosition-n*${(PLANET_RADIUS+119).toFixed(1)});
          float grazing=smoothstep(.065,.36,dot(n,toEye));
          gl_FragColor=vec4(color,density*.60*uHeight*grazing);
        }`,
    }));
    this.cloudTop.name='Frentes vistos desde la órbita';this.cloudTop.renderOrder=2.5;this.cloudTop.visible=false;
  }

  setMode(mode:string):WeatherMode {
    this.mode=mode==='despejado'||mode==='bruma'||mode==='lluvia'?mode:'auto';
    return this.mode;
  }

  setDetail(fine:boolean):void {
    const vertices=this.rainMesh.geometry.getAttribute('position').count;
    this.rainMesh.geometry.setDrawRange(0,fine?vertices:vertices/2);
    this.orbitalUniforms.uFine.value=Number(fine);
  }

  update(dt:number,time:number,camera:T.Vector3,sun:T.Vector3,day:number,submerged:boolean,sheltered:boolean):void {
    const height=camera.length()-PLANET_RADIUS;
    this.up.copy(camera).normalize();
    const storm=Math.max(front(this.up,-36,.245+time*.00135,.52,this.fronts[0]),front(this.up,-38,-1.59+time*.0018,.63,this.fronts[1]),
      front(this.up,49,2.42+time*.00165,.57,this.fronts[2]),
      front(this.up,5+11*Math.sin(time*.004),1.24-time*.0033,.40,this.fronts[3]));
    const coast=smoothstep(.945,.995,this.up.dot(this.bruma));
    const maritime=front(this.up,-20,1.29+Math.sin(time*.005)*.22,.64);
    const fieldRain=smoothstep(.18,.95,storm)*(.77+.23*Math.cos(time*.022+this.up.x*4.));
    const fieldMist=Math.max(.88*coast*(.85+.15*Math.cos(time*.017)),maritime*.82,fieldRain*.42);
    this.regional=fieldRain>.45?'lluvia':fieldMist>.38?'bruma':'despejado';
    const targetRain=this.mode==='auto'?fieldRain:Number(this.mode==='lluvia');
    const targetMist=this.mode==='auto'?fieldMist:this.mode==='bruma'?1:this.mode==='lluvia'?.53:0;
    const blend=this.fieldReady?1-Math.exp(-Math.max(0,dt)*.85):1;
    this.fieldReady=true;
    this.rainField=lerp(this.rainField,targetRain,blend);
    this.mistField=lerp(this.mistField,targetMist,blend);
    this.air=1-smoothstep(135,345,height);
    this.orbit=smoothstep(175,810,height);
    this.rain=this.rainField*this.air;
    this.mist=this.mistField*(1-smoothstep(30,235,height));
    this.wind=clamp(.22+.53*this.rain+.11*this.mist+.105*Math.sin(time*.31+this.up.z*5.)+.055*Math.sin(time*.77+this.up.x*8.),0,1);
    this.windBearing=.45+.85*this.up.z+.42*Math.sin(time*.015+this.up.x*3.);
    this.cloudTop.visible=this.orbit>.001 && !submerged;
    this.orbitalUniforms.uTime.value=time*.00052;this.orbitalUniforms.uSun.value.copy(sun);
    this.orbitalUniforms.uHeight.value=smoothstep(175,505,height);
    this.rainMesh.visible=this.rain>.025 && !submerged && !sheltered;
    if(this.rainMesh.visible) {
      this.east.crossVectors(eastPole,this.up);
      if(this.east.lengthSq()<1e-9)this.east.set(1,0,0);
      this.east.normalize();this.south.crossVectors(this.east,this.up).normalize();
      if(this.previous.lengthSq()>0){
        this.travel.subVectors(camera,this.previous);
        const s=this.rainUniforms.uShift.value;
        s.set((s.x+this.travel.dot(this.east))%30,(s.y+this.travel.dot(this.up))%22,(s.z+this.travel.dot(this.south))%30);
      }
      this.basis.makeBasis(this.east,this.up,this.south);this.rainMesh.quaternion.setFromRotationMatrix(this.basis);
      this.rainMesh.position.copy(camera);
      this.rainUniforms.uRain.value=this.rain;this.rainUniforms.uDay.value=day;this.rainUniforms.uTime.value=time;
      const velocity=this.rainUniforms.uWind.value.set(Math.cos(this.windBearing),-Math.sin(this.windBearing)).multiplyScalar(2+this.wind*4);
      const drift=this.rainUniforms.uDrift.value.addScaledVector(velocity,clamp(time-this.previousTime,0,.25));
      drift.set(drift.x%30,drift.y%30);
    }
    this.previous.copy(camera);
    this.previousTime=time;
  }

  snapshot() {
    return {mode:this.mode,regional:this.regional,rain:this.rain,mist:this.mist,wind:this.wind,windBearing:this.windBearing,
      air:this.air,orbit:this.orbit,precipitationVisible:this.rainMesh.visible,orbitalClouds:this.cloudTop.visible};
  }
}
