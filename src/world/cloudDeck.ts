import * as THREE from 'three';
import { PLANET_RADIUS, latLonToDir } from './planet';

type Bank = { center: THREE.Vector3; direction: THREE.Vector3; altitude: number; width: number; height: number; variant: number; distance: number; disturbed: number };
const clamp = THREE.MathUtils.clamp;

/** Each bank uses two offline-integrated views of the same density field. All visible banks share one draw. */
export class CloudDeck {
  readonly group = new THREE.Group();
  private readonly banks: Bank[] = [];
  private readonly visible: Bank[] = [];
  private readonly centers: THREE.InstancedBufferAttribute;
  private readonly forms: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly ray = new THREE.Vector3();
  private readonly drifted = new THREE.Vector3();
  private readonly playerUp = new THREE.Vector3();
  private timer = 0;
  private windTime = 0;
  private sampledDensity = 0;
  private shade = 0;
  private readonly lastCamera = new THREE.Vector3(Infinity,0,0);

  constructor() {
    let seed = 30293;
    const random = () => ((seed = seed*16807 % 2147483647)-1)/2147483646;
    const add = (direction: THREE.Vector3, altitude: number, width: number, height: number) => {
      this.banks.push({direction,center:direction.clone().multiplyScalar(PLANET_RADIUS+altitude),altitude,width,height,variant:Math.floor(random()*4),distance:0,disturbed:0});
    };
    // Low banks over Central's bay; the taller summits and open space in between give a fly-through route.
    add(latLonToDir(8.4,3.8),217,385,174);
    add(latLonToDir(14.7,-5.5),296,460,230);
    add(latLonToDir(-9.7,-4.9),182,310,140);
    add(latLonToDir(1.9,-12.7),242,405,161);
    const count=114;
    for(let i=0;i<count;i++) {
      const y=1-2*(i+.5)/count, r=Math.sqrt(1-y*y), phi=i*2.399963+random()*.19;
      const dir=new THREE.Vector3(r*Math.cos(phi),y,r*Math.sin(phi));
      if(this.banks.some(bank=>bank.direction.dot(dir)>.994)) continue;
      const width=215+random()*265;
      add(dir,165+random()*185,width,width*(.34+random()*.21));
    }
    const plane = new THREE.PlaneGeometry(1,1);
    this.geometry.index=plane.index;
    this.geometry.setAttribute('position',plane.attributes.position);
    this.geometry.setAttribute('uv',plane.attributes.uv);
    this.centers=new THREE.InstancedBufferAttribute(new Float32Array(this.banks.length*3),3).setUsage(THREE.DynamicDrawUsage);
    this.forms=new THREE.InstancedBufferAttribute(new Float32Array(this.banks.length*4),4).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('bankCenter',this.centers);
    this.geometry.setAttribute('bankForm',this.forms);
    this.geometry.instanceCount=0;
    const atlas=new THREE.TextureLoader().load('./assets/sky/cumulus.webp');
    this.material=new THREE.ShaderMaterial({
      transparent:true, depthWrite:false, side:THREE.DoubleSide, forceSinglePass:true,
      uniforms:{uAtlas:{value:atlas},uSun:{value:new THREE.Vector3(1,0,0)}},
      vertexShader:`
        attribute vec3 bankCenter; attribute vec4 bankForm;
        uniform vec3 uSun;
        varying vec2 vCloudUv; varying vec4 vWeather; varying float vDay;
        void main(){
          vec3 radial=normalize(bankCenter), eye=normalize(cameraPosition-bankCenter);
          vec3 tangent=cross(radial,eye);
          if(dot(tangent,tangent)<.00001) tangent=cross(eye,abs(eye.y)<.8?vec3(0,1,0):vec3(1,0,0));
          vec3 right=normalize(tangent), vertical=normalize(cross(eye,right));
          float elevation=abs(dot(eye,radial));
          float overhead=smoothstep(.26,.94,elevation);
          vec3 wp=bankCenter+right*position.x*bankForm.x+vertical*position.y*mix(bankForm.y,bankForm.x*.74,overhead);
          vCloudUv=uv; if(dot(right,uSun)>0.)vCloudUv.x=1.-uv.x;
          vWeather=vec4(bankForm.z,overhead,dot(uSun,radial),bankForm.w);
          vDay=smoothstep(-.15,.23,vWeather.z);
          gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
        }`,
      fragmentShader:`
        uniform sampler2D uAtlas; varying vec2 vCloudUv; varying vec4 vWeather; varying float vDay;
        void main(){
          vec2 base=vec2((vWeather.x+clamp(vCloudUv.x,.003,.997))*.25,clamp(vCloudUv.y,.005,.995)*.5);
          vec4 side=texture2D(uAtlas,base+vec2(0.,.5)), top=texture2D(uAtlas,base);
          float alpha=mix(side.a,top.a,vWeather.y);
          float lighting=mix(side.r*side.a,top.r*top.a,vWeather.y)/max(.001,alpha);
          float twilight=smoothstep(-.16,.02,vWeather.z)*(1.-smoothstep(.03,.38,vWeather.z));
          vec3 shadow=mix(vec3(.085,.115,.19),vec3(.47,.56,.68),vDay);
          vec3 lit=mix(vec3(.32,.38,.50),vec3(.99,.985,.955),vDay);
          lit=mix(lit,vec3(1.,.72,.49),twilight*.85);
          vec3 color=mix(shadow,lit,smoothstep(.26,1.,lighting));
          vec2 edge=min(vCloudUv,1.-vCloudUv);
          alpha*=smoothstep(.012,.074,min(edge.x,edge.y));
          alpha*=1.-vWeather.w*.68*(1.-smoothstep(.08,.48,length(vCloudUv-.5)));
          if(alpha<.012)discard;
          gl_FragColor=vec4(color,alpha*.96);
        }`
    });
    const mesh=new THREE.Mesh(this.geometry,this.material);
    mesh.frustumCulled=false;
    mesh.renderOrder=2;
    this.group.name='Cúmulos de la atmósfera';
    this.group.add(mesh);
  }

  update(dt:number,player:THREE.Vector3,camera:THREE.Vector3,sun:THREE.Vector3,speed:number,underwater:boolean) {
    this.group.visible=!underwater;
    this.windTime+=dt;
    if (underwater) {
      this.visible.length=0;this.sampledDensity=0;this.shade=0;this.timer=0;
      return;
    }
    this.timer-=dt;
    this.material.uniforms.uSun.value.copy(sun);
    if(this.timer>0 && this.lastCamera.distanceToSquared(camera)<18*18) return;
    const step=Math.max(.016,.12-this.timer);
    this.timer=.12;
    this.lastCamera.copy(camera);
    this.playerUp.copy(player).normalize();
    this.visible.length=0;
    this.sampledDensity=0;this.shade=0;
    const cos=Math.cos(this.windTime*.00027), sin=Math.sin(this.windTime*.00027);
    const sunHeight=sun.dot(this.playerUp);
    for(const bank of this.banks) {
      const d=bank.direction;
      bank.center.set(d.x*cos-d.z*sin,d.y,d.x*sin+d.z*cos).multiplyScalar(PLANET_RADIUS+bank.altitude);
      this.ray.subVectors(bank.center,camera);
      bank.distance=this.ray.lengthSq();
      const t=clamp(-camera.dot(this.ray)/Math.max(1,bank.distance),0,1);
      if(this.ray.multiplyScalar(t).add(camera).lengthSq()>(PLANET_RADIUS-bank.width*.20)**2) this.visible.push(bank);
      bank.disturbed=Math.max(0,bank.disturbed-step*.22);
      if(bank.center.dot(this.playerUp)<PLANET_RADIUS-70) continue;
      const density=Math.max(this.densityAt(player,bank),this.densityAt(camera,bank)*.85);
      this.sampledDensity=Math.max(this.sampledDensity,density);
      if(speed>68 && density>.15) bank.disturbed=Math.min(1,bank.disturbed+step*2);
      const height=this.ray.subVectors(bank.center,player).dot(this.playerUp);
      if(height>0 && sunHeight>.13) {
        const distance=this.ray.addScaledVector(sun,-height/sunHeight).length()/(bank.width*.48);
        this.shade=Math.max(this.shade,1-THREE.MathUtils.smoothstep(distance,.16,1));
      }
    }
    this.visible.sort((a,b)=>b.distance-a.distance);
    for(let i=0;i<this.visible.length;i++) {
      const b=this.visible[i];this.centers.setXYZ(i,b.center.x,b.center.y,b.center.z);
      this.forms.setXYZW(i,b.width,b.height,b.variant,b.disturbed);
    }
    this.centers.needsUpdate=this.forms.needsUpdate=true;
    this.geometry.instanceCount=this.visible.length;
  }

  private densityAt(point:THREE.Vector3,bank:Bank) {
    const delta=this.drifted.subVectors(point,bank.center);
    const radial=delta.dot(bank.center)/(PLANET_RADIUS+bank.altitude);
    const dist=(delta.lengthSq()-radial*radial)/((bank.width*.39)**2)+radial*radial/((bank.height*.35)**2);
    return 1-THREE.MathUtils.smoothstep(dist,.12,1);
  }
  get density() {return this.sampledDensity;}
  get shadow() {return this.shade;}
  get count() {return this.banks.length;}
  get visibleCount() {return this.visible.length;}
  get entry(){return this.banks[0].center;}
}
