import * as THREE from 'three';
import { getPlanetElevation, PLANET_RADIUS, SEA_LEVEL } from './planet';

interface SurfaceTile {
  mesh: THREE.Mesh<THREE.BufferGeometry>;
  axis: THREE.Vector3;
  angularReach: number;
  cursor: number;
  changed: boolean;
}

/** Render the original indexed sphere in angular patches. All positions, normals and shader attributes stay shared. */
export class PlanetSurfaceTiles {
  private readonly tiles: SurfaceTile[];
  private readonly owners: Uint8Array;
  private readonly source: THREE.BufferGeometry;
  private readonly innerRadius: number;
  private readonly outerRadius: number;
  private readonly direction = new THREE.Vector3();
  private indexVersion = -1;
  private candidates = 0;
  private visibleTiles = 0;

  constructor(planet: THREE.Mesh<THREE.SphereGeometry>) {
    const geometry = this.source = planet.geometry, index = geometry.getIndex()!;
    const {widthSegments:w,heightSegments:h} = geometry.parameters;
    const positions = geometry.getAttribute('position');
    const columns=12, rows=6, count=columns*rows;
    const boxes = Array.from({length:count},()=>new THREE.Box3());
    const sizes = new Uint32Array(count), minDot = new Float64Array(count).fill(1), maxRadius = new Float64Array(count);
    const scratch = new THREE.Vector3();
    const axes = Array.from({length:count},(_,i)=>{
      const lat = (Math.floor(i/columns)+.5)/rows*Math.PI, lon = (i%columns+.5)/columns*Math.PI*2;
      return new THREE.Vector3(-Math.cos(lon)*Math.sin(lat),Math.cos(lat),Math.sin(lon)*Math.sin(lat));
    });
    this.owners = new Uint8Array(positions.count);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)
      this.owners[y*(w+1)+x]=Math.floor(y*rows/h)*columns+Math.floor(x*columns/w);
    // Vertices added by local terrain refinement have no coarse-grid index. Assign their true
    // geographic sector, keeping the polar patch small and horizon culling effective.
    for(let i=(w+1)*(h+1);i<positions.count;i++){
      scratch.fromBufferAttribute(positions,i).normalize();
      const lon=(Math.atan2(scratch.z,-scratch.x)+Math.PI*2)%(Math.PI*2);
      const col=Math.min(columns-1,Math.floor(lon/(2*Math.PI)*columns));
      const row=Math.min(rows-1,Math.floor(Math.acos(scratch.y)/Math.PI*rows));
      this.owners[i]=row*columns+col;
    }
    let minimum=Infinity, maximum=0;
    for(let i=0;i<index.count;i+=3) {
      const a=index.array[i],b=index.array[i+1],c=index.array[i+2];
      // Both source triangles of a lat/lon cell contain its upper-left vertex (the lowest index).
      const id=this.owners[Math.min(a,b,c)];
      sizes[id]+=3;
      for(let j=i;j<i+3;j++) {
        scratch.fromBufferAttribute(positions,index.array[j]);
        boxes[id].expandByPoint(scratch);
        const r=scratch.length();
        minimum=Math.min(minimum,r);maximum=Math.max(maximum,r);maxRadius[id]=Math.max(maxRadius[id],r);
        minDot[id]=Math.min(minDot[id],scratch.dot(axes[id])/r);
      }
    }
    // A ray to the rear of the planet is occluded by its interior. Discount an entire cell diagonal
    // and the excavation depth, so neither chords of the triangulated sphere nor cuts leak through the test.
    this.innerRadius=minimum*Math.cos(Math.PI/h+2*Math.PI/w)-12;
    this.outerRadius=maximum+3;
    const IndexArray=index.array instanceof Uint32Array ? Uint32Array : Uint16Array;
    this.tiles=axes.map((axis,id)=>{
      const patch=new THREE.BufferGeometry();
      for(const [key,attribute] of Object.entries(geometry.attributes))patch.setAttribute(key,attribute);
      patch.setIndex(new THREE.BufferAttribute(new IndexArray(sizes[id]),1).setUsage(THREE.DynamicDrawUsage));
      patch.boundingBox=boxes[id];
      patch.boundingSphere=boxes[id].getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(patch,planet.material);
      mesh.name='Superficie planetaria '+id;
      mesh.receiveShadow=planet.receiveShadow;mesh.castShadow=planet.castShadow;
      planet.add(mesh);
      // Include the farthest angular vertex and the horizon of the highest sample in the patch.
      const angularReach=Math.acos(THREE.MathUtils.clamp(minDot[id],-1,1))+
        Math.acos(this.innerRadius/(maxRadius[id]+3))+.012;
      return {mesh,axis,angularReach,cursor:0,changed:false};
    });
    // Keep the mesh as owner of the canonical index and of the independently rendered craters and tunnel linings.
    // Layers, unlike visible=false, exclude the parent draw while allowing children in the normal camera and shadow passes.
    planet.layers.disableAll();
    this.refreshIndices();
  }

  private refreshIndices() {
    const index=this.source.getIndex()!;
    if(index.version===this.indexVersion)return;
    this.indexVersion=index.version;
    const clean=index.array,length=Math.min(index.count,this.source.drawRange.count);
    for(const tile of this.tiles){tile.cursor=0;tile.changed=false;}
    // Only intact faces remain in this draw range after an excavation. Their cell ownership
    // is independent of index ordering. Unchanged patches retain their existing GPU buffers.
    for(let i=0;i<length;i+=3) {
      const tile=this.tiles[this.owners[Math.min(clean[i],clean[i+1],clean[i+2])]];
      const output=tile.mesh.geometry.index!.array,j=tile.cursor;
      if(output[j]!==clean[i] || output[j+1]!==clean[i+1] || output[j+2]!==clean[i+2]) {
        output[j]=clean[i];output[j+1]=clean[i+1];output[j+2]=clean[i+2];tile.changed=true;
      }
      tile.cursor+=3;
    }
    for(const tile of this.tiles) {
      const patch=tile.mesh.geometry;
      patch.setDrawRange(0,tile.cursor);
      if(tile.changed){patch.index!.addUpdateRange(0,tile.cursor);patch.index!.needsUpdate=true;}
    }
  }

  update(camera: THREE.Vector3) {
    this.refreshIndices();
    const distance=camera.length();
    this.direction.copy(camera).divideScalar(distance||1);
    // From a tunnel or underwater, use only Three's ordinary camera/shadow frustum culling.
    const inside=distance<=PLANET_RADIUS+SEA_LEVEL || (distance<this.outerRadius &&
      distance<PLANET_RADIUS+getPlanetElevation(this.direction)+.08);
    const horizon=inside?Math.PI:Math.acos(Math.min(1,this.innerRadius/distance));
    this.candidates=0;this.visibleTiles=0;
    for(const tile of this.tiles) {
      const visible=tile.cursor>0 && (inside || this.direction.dot(tile.axis)>=Math.cos(Math.min(Math.PI,horizon+tile.angularReach)));
      tile.mesh.visible=visible;
      if(visible){this.visibleTiles++;this.candidates+=tile.cursor/3;}
    }
  }

  stats() {
    return { tiles:this.tiles.length, horizonTiles:this.visibleTiles, horizonTriangles:this.candidates,
      cleanTriangles:Math.min(this.source.drawRange.count,this.source.index!.count)/3 };
  }
}
