import * as T from 'three';
import { getPlanetElevation, PLANET_RADIUS, SEA_LEVEL } from './planet';

import { FishSchools } from './fishSchools';

const rows = 300;
const capacity = 75;
const north = new T.Vector3(0, 1, 0);
function noise(n: number): number {
  const value = Math.sin(n * 78.233 + 4.134) * 43758.5453;
  return value - Math.floor(value);
}

function seaGrass(): T.BufferGeometry {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  for (let blade = 0; blade < 8; blade++) {
    const a = blade * 2.4, h = .58 + noise(blade) * .98;
    const color = new T.Color().setHSL(.18 + noise(blade + 2) * .07, .36, .34);
    const first = positions.length / 3;
    for (let j = 0; j <= 5; j++) {
      const t=j/5, bend=.14+t*t*(.28+.68*noise(blade+27));
      const width=(.035+.055*noise(blade+13))*(1.02-t*t);
      for (const sign of [-1, 1]) {
        positions.push(Math.cos(a) * bend + Math.sin(a) * width * sign, h * t,
          Math.sin(a) * bend - Math.cos(a) * width * sign);
        const light = .46 + t * .87;
        colors.push(color.r * light, color.g * light, color.b * light);
      }
      if (j) { const k = first + j * 2; indices.push(k-2,k-1,k,k,k-1,k+1); }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function seabedRock(): T.BufferGeometry {
  const g=new T.IcosahedronGeometry(1,1), pos=g.attributes.position, normals=g.attributes.normal;
  const dir=new T.Vector3(), colors=new Float32Array(pos.count*3);
  for(let i=0;i<pos.count;i++) {
    dir.fromBufferAttribute(pos,i);
    const grain=Math.sin(dir.x*3.5+dir.z*3)*Math.cos(dir.y*4-dir.z);
    const rounding=.87+.14*grain+.09*Math.sin(dir.x*7-dir.y*3.3);
    pos.setXYZ(i,dir.x*rounding+.11*dir.y,dir.y*rounding*.82,dir.z*rounding);
    // Shared directions on the unindexed icosphere receive the same smoothed normal.
    normals.setXYZ(i,dir.x,dir.y*1.2,dir.z);
    const tint=.67+.12*grain+.12*dir.y;
    colors.set([tint*.79,tint*.96,tint*.89],i*3);
  }
  g.setAttribute('color',new T.BufferAttribute(colors,3));
  return g;
}

/** Scenery is fixed to geographic cells. Only nearby seabed cells have instances. */
export class MarineLife {
  private readonly clock = { value: 0 };
  private readonly schools: FishSchools;
  private readonly grass: T.InstancedMesh;
  private readonly rocks = new T.InstancedMesh(seabedRock(),
    new T.MeshStandardMaterial({ color: 0xffffff, roughness: .98, vertexColors: true }), capacity);
  private readonly bubbles = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0),
    new T.MeshPhongMaterial({ color: 0x9edcdb, specular: 0xffffff, shininess: 100, transparent: true, opacity: .44, depthWrite: false }), 36);
  private readonly trails: { pos: T.Vector3; up: T.Vector3; start: number; size: number }[] = [];
  private readonly dummy = new T.Object3D();
  private readonly dir = new T.Vector3();
  private readonly tint = new T.Color();
  private cell = '';
  private nextBubble = 0;
  private prevTime = 0;
  private sequence = 0;

  constructor(scene: T.Scene) {
    this.schools = new FishSchools(scene);
    const material = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: .83 });
    material.onBeforeCompile = shader => {
      shader.uniforms.uSwayTime = this.clock;
      shader.vertexShader = 'uniform float uSwayTime;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.x += position.y*position.y*.105*sin(uSwayTime*1.1 + dot(instanceMatrix[3].xyz,vec3(.31,.14,.22)) + position.y);`);
    };
    this.grass = new T.InstancedMesh(seaGrass(), material, capacity);
    for (const mesh of [this.grass, this.rocks, this.bubbles]) {
      mesh.count = 0; mesh.frustumCulled = false;
      scene.add(mesh);
    }
    this.bubbles.instanceMatrix.setUsage(T.DynamicDrawUsage);
  }

  private populate(latIndex: number, longitude: number, detail: boolean): void {
    this.schools.clear();
    let rocks = 0, grass = 0;
    for (let j = -2; j <= 2; j++) {
      const row = latIndex + j;
      if (row < 0 || row >= rows) continue;
      const lat = (row + .5) * Math.PI / rows - Math.PI / 2;
      const cols = Math.max(1, Math.round(2 * rows * Math.cos(lat)));
      const origin = Math.floor(longitude * cols);
      for (let i = -Math.min(2, Math.floor((cols-1)/2)); i <= Math.min(2, Math.floor(cols/2)); i++) {
        const col = (origin + i + cols) % cols;
        for (let k = 0; k < (detail ? 3 : 1); k++) {
          const seed = (row * 600 + col) * 9 + k;
          const a = (row + noise(seed)) * Math.PI / rows - Math.PI / 2;
          const b = (col + noise(seed + 1)) / cols * Math.PI * 2 - Math.PI;
          const dir = this.dir.set(Math.cos(a)*Math.sin(b), Math.sin(a), Math.cos(a)*Math.cos(b));
          const elevation = getPlanetElevation(dir);
          if (elevation >= SEA_LEVEL - 1.1) continue;
          if (k === 0 && noise(seed+9) > .48) this.schools.add(dir,elevation,seed);
          const obj = this.dummy;
          obj.quaternion.setFromUnitVectors(north, dir);
          obj.rotateY(seed);
          const size = .55 + 1.45 * noise(seed + 15);
          obj.position.copy(dir).multiplyScalar(PLANET_RADIUS + elevation - size * .22);
          obj.scale.set(size * (.88 + noise(seed+14)), size * (.42 + .48*noise(seed+22)), size);
          obj.updateMatrix();
          this.rocks.setMatrixAt(rocks, obj.matrix);
          this.rocks.setColorAt(rocks++, this.tint.setHSL(.12 + noise(seed + 8)*.10, .13, .10 + .14*noise(seed + 6)));
          if (elevation < SEA_LEVEL - 49 || noise(seed+39)<.19) continue;
          obj.translateX(.3+noise(seed+77)*2.6);
          obj.scale.setScalar(.84 + 1.4 * noise(seed + 13));
          obj.updateMatrix();
          this.grass.setMatrixAt(grass++, obj.matrix);
        }
      }
    }
    this.rocks.count = rocks; this.grass.count = grass;
    this.rocks.instanceMatrix.needsUpdate = this.grass.instanceMatrix.needsUpdate = true;
    if (this.rocks.instanceColor) this.rocks.instanceColor.needsUpdate = true;
  }

  update(time: number, hero: T.Vector3, camera: T.Vector3, depth: number, speed: number, detail: boolean, overSea=false): void {
    this.clock.value = time;
    const dt = Math.max(0, Math.min(.1, time - this.prevTime)); this.prevTime = time;
    const visible = depth>.02 || (overSea && camera.length() < PLANET_RADIUS+SEA_LEVEL+5);
    this.grass.visible = this.rocks.visible = this.bubbles.visible = visible;
    if (!visible) { this.schools.update(time,hero,camera,false,detail); this.trails.length = this.bubbles.count = 0; return; }
    const lat = Math.asin(T.MathUtils.clamp(camera.y / camera.length(),-1,1));
    const row = Math.min(rows-1, Math.floor((lat / Math.PI + .5) * rows));
    const lon = (Math.atan2(camera.x,camera.z) + Math.PI) / (2*Math.PI);
    const cols = Math.max(1, Math.round(2*rows*Math.cos((row+.5)*Math.PI/rows - Math.PI/2)));
    const key = row + '/' + Math.floor(lon*cols) + '/' + detail;
    if (key !== this.cell) { this.populate(row,lon,detail); this.cell = key; }
    this.schools.update(time,hero,camera,true,detail);
    if (time >= this.nextBubble && hero.length() < PLANET_RADIUS + SEA_LEVEL - .7 && this.trails.length < 36) {
      const up = hero.clone().normalize(), pos = hero.clone().addScaledVector(up, .8);
      const n = ++this.sequence;
      pos.x += (noise(n)-.5)*.68; pos.z += (noise(n+5)-.5)*.68;
      this.trails.push({ pos, up, start: time, size: .026 + .047*noise(n+11) });
      this.nextBubble = time + T.MathUtils.clamp(.34 - speed*.012, .07, .34);
    }
    let count = 0;
    for (let i = this.trails.length-1; i >= 0; i--) {
      const b = this.trails[i], age = time-b.start;
      b.pos.addScaledVector(b.up, dt*(1.4 + b.size*9));
      if (age > 3.2 || b.pos.length() > PLANET_RADIUS + SEA_LEVEL || b.pos.distanceToSquared(camera)>10000) {
        this.trails.splice(i,1); continue;
      }
      this.dummy.position.copy(b.pos); this.dummy.scale.setScalar(b.size*(1+age*.19));
      this.dummy.updateMatrix(); this.bubbles.setMatrixAt(count++, this.dummy.matrix);
    }
    this.bubbles.count = count; this.bubbles.instanceMatrix.needsUpdate = true;
  }
  stats() { return { fish: this.schools.count, rays: this.schools.rayCount, nearestSchool: this.schools.nearestSchool, vegetation: this.grass.visible ? this.grass.count : 0, rocks: this.rocks.visible ? this.rocks.count : 0, bubbles: this.bubbles.count }; }
}
