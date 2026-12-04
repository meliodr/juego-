import * as THREE from 'three';

/** A small, shared mesh budget for billowing flame fronts. Smoke and sparks use the particle batches. */
export class ExplosionFlashes {
  private readonly age = new Float32Array(4);
  private readonly slots: THREE.Mesh<THREE.SphereGeometry,THREE.ShaderMaterial>[] = [];
  private readonly up = new THREE.Vector3();
  private readonly axis = new THREE.Vector3(0,1,0);
  private next=0;

  constructor(group: THREE.Group) {
    const sphere=new THREE.SphereGeometry(1,38,22);
    const voxels=new Uint8Array(32**3);
    let seed=43904;
    for(let i=0;i<voxels.length;i++) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      voxels[i]=seed>>>24;
    }
    const density=new THREE.Data3DTexture(voxels,32,32,32);
    density.format=THREE.RedFormat;
    density.wrapS=density.wrapT=density.wrapR=THREE.RepeatWrapping;
    density.minFilter=density.magFilter=THREE.LinearFilter;
    density.needsUpdate=true;
    const material=new THREE.ShaderMaterial({
      transparent:true, depthWrite:false, uniforms:{phase:{value:0},variant:{value:0},density:{value:density}},
      vertexShader:`
        uniform float phase, variant;
        varying vec3 samplePos, eye, surfaceNormal;
        void main() {
          samplePos=position;
          float lobe=sin(position.x*5.+variant)*cos(position.z*4.-phase*1.8)
            + sin(position.y*6.+position.x*2.+variant*.7);
          vec3 p=position*(.84+.12*lobe);
          p.y+=.13*sin(p.x*4.+phase*2.);
          vec4 mv=modelViewMatrix*vec4(p,1.);
          surfaceNormal=normalMatrix*normal;
          eye=-mv.xyz;
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader:`
        uniform float phase,variant;
        uniform highp sampler3D density;
        varying vec3 samplePos, eye, surfaceNormal;
        void main(){
          vec3 p=samplePos*.123 + vec3(variant*.13,-phase*.052,variant*.093);
          p.xz+=sin(p.y*42.+variant+phase*1.5)*.019;
          float field=texture(density,p).r*.54 + texture(density,p.zxy*2.17+.28).r*.30
            + texture(density,p.yzx*4.61-phase*.04).r*.16;
          float cell=smoothstep(.28,.73,field);
          float facing=max(0.,dot(normalize(eye),normalize(surfaceNormal)));
          float tear=smoothstep(.04 + phase*.52, .26 + phase*.57,cell);
          float edge=smoothstep(.04,.50,facing+(cell-.60)*.43);
          float hot=clamp(cell*.83+facing*.13+.23-phase*.85,0.,1.);
          vec3 color=mix(vec3(.055,.031,.022),vec3(.78,.105,.012),smoothstep(.09,.57,hot));
          color=mix(color,vec3(1.,.55,.095),smoothstep(.45,.80,hot));
          color=mix(color,vec3(1.,.88,.52),smoothstep(.80,.98,hot));
          float alpha=tear*edge*(1.-smoothstep(.60,1.,phase))*.90;
          gl_FragColor=vec4(color,alpha);
          #include <colorspace_fragment>
        }`,
    });
    for (let i=0;i<this.age.length;i++) {
      const mesh=new THREE.Mesh(sphere,i===0?material:material.clone());
      mesh.material.uniforms.density.value=density;
      mesh.name='Frente de llama';
      mesh.visible=false;
      group.add(mesh); this.slots.push(mesh);
    }
  }

  emit(point:THREE.Vector3):void {
    const i=this.next++%this.slots.length,mesh=this.slots[i];
    this.age[i]=0;this.up.copy(point).normalize();
    mesh.position.copy(point).addScaledVector(this.up,.27);
    mesh.quaternion.setFromUnitVectors(this.axis,this.up);
    mesh.material.uniforms.variant.value=(this.next%19)*2.31;
    mesh.material.uniforms.phase.value=0;
    mesh.scale.setScalar(.44);mesh.visible=true;
  }

  update(dt:number):void {
    for(let i=0;i<this.slots.length;i++){
      const mesh=this.slots[i]; if(!mesh.visible) continue;
      const t=this.age[i]+=dt/.58;
      if(t>=1){mesh.visible=false;continue;}
      const radius=.44+2.3*(1-(1-t)**3);
      mesh.scale.set(radius,radius*(.82+.48*t),radius);
      mesh.position.addScaledVector(this.up.copy(mesh.position).normalize(),2.1*dt);
      mesh.material.uniforms.phase.value=t;
    }
  }

  get active():number {return this.slots.reduce((count,mesh)=>count+Number(mesh.visible),0);}
}
