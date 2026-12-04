import * as T from 'three';
import { getPlanetElevation, PLANET_RADIUS, SEA_LEVEL } from './planet';

interface FishSchool {
  anchor: T.Vector3;
  east: T.Vector3;
  north: T.Vector3;
  up: T.Vector3;
  column: number;
  seed: number;
}
const perSchool = 7;
const limit = 20;
const surfaceRadius = PLANET_RADIUS + SEA_LEVEL;

function fishGeometry(): T.BufferGeometry {
  // Model faces +Z. A dark back, silver flanks and a forked tail read at swimming distance.
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [];
  const rings = [[-.52,.024,.04],[-.23,.11,.18],[.10,.15,.21],[.37,.105,.14],[.49,.025,.038]];
  for (const [z,width,height] of rings) for(let j=0;j<8;j++) {
    const angle = Math.PI*j/4, y = Math.cos(angle);
    vertices.push(Math.sin(angle)*width,y*height,z);
    const light = .6 - .29*y;
    colors.push(light*.78,light*.94,light);
  }
  for(let i=0;i<rings.length-1;i++) for(let j=0;j<8;j++) {
    const a=8*i+j, b=8*i+(j+1)%8;
    indices.push(a,b,b+8,a,b+8,a+8);
  }
  function fin(points: number[], triangles: number[]) {
    const first=vertices.length/3; vertices.push(...points);
    for(let i=0;i<points.length;i+=3) colors.push(.26,.46,.48);
    indices.push(...triangles.map(v=>first+v));
  }
  fin([0,0,-.43,0,.22,-.83,0,.035,-.72,0,-.035,-.72,0,-.22,-.83],[0,1,2,0,2,3,0,3,4]);
  fin([0,.12,.20,0,.30,-.13,0,.14,-.21],[0,1,2]);
  for (const s of [-1,1]) fin([.10*s,.005,.14,.30*s,-.09,-.16,.12*s,-.055,-.05],[0,1,2]);
  const geo = new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);geo.computeVertexNormals();return geo;
}

/** Shoals occupy geographic water columns. A single animated mesh draws all nearby fish. */
export class FishSchools {
  private readonly clock = {value:0};
  private readonly schools: FishSchool[] = [];
  private readonly fish: T.InstancedMesh;
  private readonly dummy = new T.Object3D();
  private readonly heading = new T.Vector3();
  private readonly right = new T.Vector3();
  private readonly away = new T.Vector3();
  private readonly basis = new T.Matrix4();
  private readonly tint = new T.Color();
  private lastUpdate = -1;
  private readonly rays: T.InstancedMesh;
  private readonly nearest = new T.Vector3();
  private nearestDistance=Infinity;

  constructor(scene:T.Scene) {
    const material = new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.53,metalness:.16});
    material.onBeforeCompile = shader => {
      shader.uniforms.schoolTime=this.clock;
      shader.vertexShader='uniform float schoolTime;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        transformed.x += max(0., -position.z)*.23*sin(schoolTime*8.5 + position.z*5. + float(gl_InstanceID));`);
    };
    this.fish=new T.InstancedMesh(fishGeometry(),material,perSchool*limit*3);
    this.fish.name='Bancos de peces';
    this.fish.count=0;this.fish.frustumCulled=false;
    this.fish.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(this.fish);
    const rayGeometry=new T.BufferGeometry();
    rayGeometry.setAttribute('position',new T.Float32BufferAttribute([
      0,.13,.55, -.34,0,.20, -1.45,0,-.16, -.51,0,-.38, 0,.09,-.44,
      .51,0,-.38, 1.45,0,-.16, .34,0,.20, 0,.02,-1.7, -.065,.05,-.40,.065,.05,-.40
    ],3));
    rayGeometry.setIndex([0,1,4,1,2,3,1,3,4,0,4,7,7,4,5,7,5,6,8,9,10]);
    rayGeometry.computeVertexNormals();
    const skin=new T.MeshStandardMaterial({color:0x738b92,side:T.DoubleSide,roughness:.77});
    skin.onBeforeCompile=shader=>{
      shader.uniforms.rayTime=this.clock;
      shader.vertexShader='uniform float rayTime;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        transformed.y+=pow(abs(position.x),1.7)*.26*sin(rayTime*2.5+position.z*2.+float(gl_InstanceID));`);
    };
    this.rays=new T.InstancedMesh(rayGeometry,skin,limit);
    this.rays.name='Rayas del fondo';this.rays.frustumCulled=false;this.rays.count=0;
    this.rays.instanceMatrix.setUsage(T.DynamicDrawUsage);scene.add(this.rays);
  }

  clear(): void { this.schools.length=0; this.lastUpdate=-1; }

  add(direction:T.Vector3,bed:number,seed:number): void {
    if (this.schools.length>=limit || bed>SEA_LEVEL-4) return;
    const up=direction.clone(), east=new T.Vector3(-up.z,0,up.x).normalize();
    if (east.lengthSq()<.5) east.set(1,0,0);
    this.schools.push({anchor:up.clone().multiplyScalar(surfaceRadius),up,east,
      north:new T.Vector3().crossVectors(up,east),column:SEA_LEVEL-bed,seed});
  }

  update(time:number,hero:T.Vector3,camera:T.Vector3,active:boolean,detail:boolean): void {
    this.fish.visible=this.rays.visible=active;
    if (!active) { this.fish.count=this.rays.count=0; this.lastUpdate=-1; return; }
    this.clock.value=time;
    if (time-this.lastUpdate<1/24 && time>=this.lastUpdate) return;
    this.lastUpdate=time;
    const depth=surfaceRadius-camera.length();
    let count=0, rayCount=0; this.nearestDistance=Infinity;
    for (const s of this.schools) {
      const angle=time*.23+s.seed, cx=3.4*Math.cos(angle),cz=2.7*Math.sin(angle);
      const maxLayer=Math.max(0,Math.floor((s.column-3)/12));
      const nearestLayer=T.MathUtils.clamp(Math.round((depth-3)/12),0,maxLayer);
      if (s.seed%4===0 && Math.abs(s.column-depth)<32) {
        this.dummy.position.copy(s.anchor).addScaledVector(s.up,-s.column+2.5)
          .addScaledVector(s.east,cx*1.35).addScaledVector(s.north,cz*1.35);
        const rayFloor=getPlanetElevation(this.away.copy(this.dummy.position).normalize());
        if(rayFloor<SEA_LEVEL-3) {
          this.dummy.position.setLength(PLANET_RADIUS+rayFloor+1.6+.35*Math.sin(angle));
          this.heading.copy(s.east).multiplyScalar(-Math.sin(angle)).addScaledVector(s.north,Math.cos(angle)).normalize();
          this.right.crossVectors(s.up,this.heading).normalize();
          this.dummy.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.right,s.up,this.heading));
          this.dummy.scale.setScalar(.74+.14*Math.cos(s.seed));this.dummy.updateMatrix();
          this.rays.setMatrixAt(rayCount++,this.dummy.matrix);
        }
      }
      // Neighbouring depth bands coexist. Swimming across their boundary does not move a school.
      for(let layer=Math.max(0,nearestLayer-1);layer<=Math.min(maxLayer,nearestLayer+1);layer++) {
        const deep=T.MathUtils.clamp(2.2+layer*12+1.3*Math.sin(s.seed),1,s.column-1);
        const center=this.dummy.position.copy(s.anchor).addScaledVector(s.east,cx)
          .addScaledVector(s.north,cz).addScaledVector(s.up,-deep);
        const distance=center.distanceToSquared(camera);
        if (distance>38*38) continue;
        // Recheck the moving school centre at shoals, where a short swim can take it ashore.
        if (s.column < 16 && center.length()-PLANET_RADIUS-getPlanetElevation(this.away.copy(center).normalize())<1.5) continue;
        if(distance<this.nearestDistance) {this.nearest.copy(center);this.nearestDistance=distance;}
        this.away.subVectors(center,hero).projectOnPlane(s.up);
        const flee=1-T.MathUtils.smoothstep(this.away.length(),1,8);
        this.away.normalize();
        this.heading.copy(s.east).multiplyScalar(-Math.sin(angle)).addScaledVector(s.north,Math.cos(angle))
          .addScaledVector(this.away,flee*1.9).normalize();
        this.right.crossVectors(s.up,this.heading).normalize();
        this.dummy.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.right,s.up,this.heading));
        for(let k=0;k<(detail?perSchool:4);k++) {
          const phase=s.seed+k*2.39996;
          this.dummy.position.copy(s.anchor).addScaledVector(s.east,cx+1.45*Math.sin(phase))
            .addScaledVector(s.north,cz+1.13*Math.cos(phase)).addScaledVector(s.up,-deep+.34*Math.sin(phase+time))
            .addScaledVector(this.away,flee*2.4);
          this.dummy.scale.setScalar(.42+.48*(.5+.5*Math.sin(phase*2.7)));
          this.dummy.updateMatrix();this.fish.setMatrixAt(count,this.dummy.matrix);
          this.tint.setHSL(.12+.43*(.5+.5*Math.sin(s.seed)),.31,.63+k*.016);
          this.fish.setColorAt(count++,this.tint);
        }
      }
    }
    this.rays.count=rayCount;this.rays.instanceMatrix.needsUpdate=true;
    this.fish.count=count;this.fish.instanceMatrix.needsUpdate=true;
    if(this.fish.instanceColor)this.fish.instanceColor.needsUpdate=true;
  }
  get rayCount():number { return this.rays.count; }
  get nearestSchool():number[] | null {return this.fish.count ? this.nearest.toArray() : null;}
  get count():number { return this.fish.count; }
}
