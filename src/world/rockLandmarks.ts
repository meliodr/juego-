import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DestructibleItem, DestructibleSystem } from './destructibles';
import type { RegionManager } from './regionManager';
import { getRegionDef, placeOnSphere } from './planet';

export type ReliefRoute = 'canon' | 'archipielago';

export const ROCK_LANDMARKS = {
  canon: { region: 'canon_oeste', x: -100, z: 100, name: 'Gradas de la Quebrada' },
  archipielago: { region: 'archipielago_este', x: -80, z: -120, name: 'Dique de las Agujas' },
} as const;

const locations = new Map<ReliefRoute,THREE.Vector3>();
export function getNearbyRockLandmark(position: THREE.Vector3): string | undefined {
  for (const [id,center] of locations) if(center.distanceToSquared(position)<38**2) return ROCK_LANDMARKS[id].name;
}

function stoneSurface() {
  // Periodic mineral grain in metres. The same small texture colours the stone and catches grazing light.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(256, 256);
  let seed = 7941;
  const noise = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const i = (y * 256 + x) * 4;
    const grain = 207 + 33 * noise() + 8 * Math.cos((x + y) * Math.PI / 32) * Math.sin(y * Math.PI / 16);
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = grain;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  // Shallow mineral pockets and joint lines break up the broad faces at walking distance.
  for (let i=0;i<240;i++) {
    const x=noise()*256,y=noise()*256, radius=1+noise()*15;
    const speck=ctx.createRadialGradient(x,y,0,x,y,radius);
    speck.addColorStop(0,'rgba(65,56,53,.13)');speck.addColorStop(1,'rgba(65,56,53,0)');
    ctx.fillStyle=speck;ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
  }
  for (let i = 0; i < 80; i++) {
    let x = noise() * 256, y = noise() * 256;
    ctx.beginPath(); ctx.moveTo(x,y);
    for (let j = 0; j < 4; j++) { x += (noise() - .42) * 9; y += noise() * 5; ctx.lineTo(x,y); }
    ctx.lineWidth = .4 + noise(); ctx.strokeStyle = 'rgba(55,46,44,.27)'; ctx.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: .055, vertexColors: true, roughness: .96 });
}

/** Clipped corners, eroded bedding planes and a level cap. The load-bearing face follows the collider. */
function rockGeometry(w: number, h: number, d: number, tint: number, basalt: boolean, seed: number, shelf: boolean) {
  const x = w / 2, z = d / 2;
  const bevel = Math.min(shelf ? .55 : .78, w * .23, d * .25);
  const corners = [[-x + bevel,z],[x-bevel*.76,z],[x,z-bevel*1.2],[x,-z+bevel],
    [x-bevel*1.16,-z],[-x+bevel*.67,-z],[-x,-z+bevel],[-x,z-bevel*.8]];
  const outline: number[][]=[];
  for(let i=0;i<corners.length;i++) {
    const [a,b]=corners[i],[c,d]=corners[(i+1)%corners.length],span=Math.hypot(c-a,d-b);
    const cuts=Math.ceil(span/(basalt?1.1:1.35));
    for(let j=0;j<cuts;j++) outline.push([a+(c-a)*j/cuts,b+(d-b)*j/cuts]);
  }
  const n = basalt ? Math.max(2,Math.ceil(h / 3)) : Math.max(2,Math.ceil(h / .55));
  const band = new THREE.Color(tint), shade = new THREE.Color();
  const positions: number[] = [], colors: number[] = [], uv: number[] = [];
  const vertex = (point: THREE.Vector3, light: number, face: number) => {
    positions.push(point.x,point.y,point.z);
    shade.copy(band).multiplyScalar(light).toArray(colors,colors.length);
    const next=(face+1)%outline.length;
    uv.push((face < 0 || Math.abs(outline[face][0]-outline[next][0]) > Math.abs(outline[face][1]-outline[next][1]) ? point.x : point.z) / 2.3,
      (face < 0 ? point.z : point.y) / 2.3);
  };
  const ring = (level: number) => outline.map(([rx,rz],i) => {
    const t=level/n, irregular=.5+.5*Math.sin(seed+i*3.1+level*.9);
    const lip = level === n ? .07+irregular*(shelf?.12:.27) : .025+irregular*(basalt?.16:.21);
    const wave = level > 0 && level < n ? Math.min(h / n * .28,.27) * Math.sin(seed + i * 1.7 + level) :
      level === n ? -.085*irregular : 0;
    return new THREE.Vector3(rx * (1-lip/x), -h / 2 + h*t + wave, rz * (1-lip/z));
  });
  let lower = ring(0);
  for (let j = 0; j < n; j++) {
    const upper = ring(j + 1);
    for (let side = 0; side < outline.length; side++) {
      const next = (side + 1) % outline.length;
      const variation = basalt ? .83 + .13 * Math.sin(seed + side * 1.7) :
        .79 + .20 * Math.sin(seed + j * 2.3) + .085 * Math.cos(side);
      for (const [a,b,c] of [[lower[side],lower[next],upper[next]],[lower[side],upper[next],upper[side]]]) {
        vertex(a,variation,side); vertex(b,variation,side); vertex(c,variation,side);
      }
    }
    lower = upper;
  }
  const peak = new THREE.Vector3(0,h/2,0);
  for (let side = 0; side < outline.length; side++) {
    vertex(lower[side],1.02,-1); vertex(lower[(side+1)%outline.length],1.02,-1); vertex(peak,1.09,-1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  return geometry;
}

/** One opaque mesh for each site. Breaking a section degenerates only its own triangle range. */
function batchSections(items: DestructibleItem[], center: THREE.Vector3, parent: THREE.Group, material: THREE.Material) {
  const geometries = items.map(item => {
    const visual = item.mesh.children[0] as THREE.Mesh;
    const geometry = visual.geometry as THREE.BufferGeometry;
    geometry.applyQuaternion(item.baseQuat);
    const delta = item.position.clone().sub(center);
    geometry.translate(delta.x,delta.y,delta.z);
    item.mesh.remove(visual);
    return geometry;
  });
  const merged = mergeGeometries(geometries);
  const position = merged.getAttribute('position') as THREE.BufferAttribute;
  position.setUsage(THREE.DynamicDrawUsage);
  const vertices = position.array as Float32Array, original = vertices.slice();
  let offset=0;
  for(let i=0;i<items.length;i++) {
    const begin=offset, count=geometries[i].getAttribute('position').count*3;
    offset+=count;
    items[i].batchedStone={
      setVisible: visible => {
        if(visible) vertices.set(original.subarray(begin,begin+count),begin);
        else vertices.fill(0,begin,begin+count);
        position.addUpdateRange(begin,count);
        position.needsUpdate=true;
      },
      isVisible: () => vertices[begin]!==vertices[begin+3] || vertices[begin+1]!==vertices[begin+4] || vertices[begin+2]!==vertices[begin+5],
    };
    geometries[i].dispose();
  }
  merged.computeBoundingSphere();
  const mesh=new THREE.Mesh(merged,material);
  mesh.position.copy(center);mesh.castShadow=mesh.receiveShadow=true;
  parent.add(mesh);
}

export function buildRockLandmarks(destruction: DestructibleSystem, regions: RegionManager) {
  const mat = stoneSurface();
  for (const key of ['canon','archipielago'] as const) {
    const site = ROCK_LANDMARKS[key], basalt = key === 'archipielago';
    const reg = getRegionDef(site.region);
    const center = new THREE.Vector3();
    placeOnSphere(reg.frame,site.x,0,site.z,center);
    locations.set(key,center);
    const sections: DestructibleItem[]=[];
    const palette = basalt ? [0x444d54,0x515a60,0x3f464e,0x62666a] : [0xac7050,0xb98158,0xa3664c,0xc08c6b];
    let sequence = 0;
    const section = (id: string,x: number,z: number,w: number,d: number,base: number,top: number,yaw = 0) => {
      const q = new THREE.Quaternion(), position = new THREE.Vector3();
      placeOnSphere(reg.frame,site.x+x,(base+top)/2,site.z+z,position,q,yaw,true);
      const color = palette[sequence % palette.length], h = top-base;
      const geometry = rockGeometry(w,h,d,color,basalt,++sequence,id.startsWith('grada') || id.startsWith('banco'));
      const itemId = 'piedra_' + key + '_' + id;
      destruction.addWallModuleOnFrame(reg.frame,reg.id,itemId,reg.cityId,0,0,0,w,h,d,color,'reinforced_concrete',mat,
        {position,quaternion:q,geometry});
      const item = destruction.items.get(itemId)!;
      item.mesh.userData.rockColor = color;
      sections.push(item);
      return item;
    };
    if (!basalt) {
      // A footpath runs south along overlapping, increasingly wide strata between the two escarpments.
      let edge=-9;
      for (let i=0;i<9;i++) {
        const tread=[2.7,1.45,2.1,1.2,3.1,1.6,1.2,2.7,2.6][i];
        section('grada_'+i,.86*Math.sin(i*.94),edge+tread/2,5.3+1.24*Math.sin(i*.65),tread+.44,-.65,.22+.28*i,.03*Math.sin(i*2.5));
        edge+=tread;
      }
      for (let i=0;i<5;i++) {
        const x=-6.9+.38*Math.cos(i), z=-7+i*4.1, h=2.2+i*.85;
        section('farallon_'+i,x,z,6.4+Math.sin(i),4.35,-.85,h,.045*Math.sin(i));
      }
      for (let i=0;i<3;i++) section('espolon_'+i,6.2+i*.36,1+i*4,5.35,4.3,-.8,3.7+i*1.02,.04*i);
      for(let i=0;i<9;i++) {
        const side=i%2?1:-1;
        section('derrubio_'+i,side*(5.4+1.8*Math.sin(i*1.24)),-10+i*1.76,1.6+.6*Math.cos(i),
          1.24+.52*Math.sin(i*2),-.32,.32+Math.abs(Math.sin(i*1.6))*.7,i*.69);
      }
    } else {
      // Six low basalt benches form the accessible mouth of the dyke. Each adjacent column has a rooted base.
      for (let i=0;i<6;i++) section('banco_'+i,.67*Math.cos(i),i*1.85-8,3.65+.55*Math.sin(i*1.3),2.15,-.65,.2+.27*i,.055*Math.sin(i*.8));
      const needles = [[-4.8,-4.5,2.9,3.5,4.6],[-5.1,-.6,3.1,3.55,7.8],[-5.4,3.5,3.4,4,12.7],
        [-5.2,8.1,3.65,4.4,9.1],[-1.4,7.1,3.4,3.8,6.3],[3.1,5.5,3.15,3.5,10.2],[5,-1.9,2.9,3.2,5.6]];
      needles.forEach(([x,z,w,d,top],i) => {
        const joint=top*(.42+.10*Math.cos(i)), yaw=.19*Math.sin(i);
        const root=section('colada_'+i,x,z,w,d,-.75,joint,yaw);
        const cap=section('aguja_'+i,x,z,w-.15,d-.15,joint-.16,top,yaw);
        root.mesh.userData.carriedPieces=[cap.id];
      });
      for (let i=0;i<12;i++) {
        const x=(i%2?1:-1)*(5.25+2.65*Math.sin(i*1.3)),z=-7+i*1.35;
        section('prisma_'+i,x,z,1.3+.5*Math.cos(i*2),1.34+.36*Math.sin(i),-.46,
          .72+1.45*Math.abs(Math.sin(i*1.52)),.46*i);
      }
    }
    batchSections(sections,center,regions.getRegion(reg.id).group,mat);
  }
}
