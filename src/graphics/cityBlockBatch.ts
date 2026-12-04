import * as THREE from 'three';

type Slice = {
  surface: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  firstVertex: number; vertexCount: number; firstIndex: number; indexCount: number;
  originalIndices?: Uint16Array | Uint32Array;
};

/** Intact lots share district draw calls. Only the lot in motion gets geometry of its own. */
export class CityBlockBatch {
  readonly group = new THREE.Group();
  private readonly slices: Slice[] = [];
  private state: 'intact'|'falling'|'rubble' = 'intact';
  private readonly worldToBuilding: THREE.Matrix4;

  constructor(origin:THREE.Vector3,orientation:THREE.Quaternion) {
    this.group.position.copy(origin);
    this.group.quaternion.copy(orientation);
    this.group.updateMatrix();
    this.worldToBuilding=this.group.matrix.clone().invert();
  }

  bind(surface:Slice['surface'],firstVertex:number,vertexCount:number,firstIndex:number,indexCount:number) {
    this.slices.push({surface,firstVertex,vertexCount,firstIndex,indexCount});
  }

  sync = (next:'intact'|'falling'|'rubble') => {
    if(next===this.state)return;
    for(const child of [...this.group.children]) {
      (child as THREE.Mesh).geometry.dispose();
      this.group.remove(child);
    }
    for(const slice of this.slices) {
      const source=slice.surface.geometry;
      const index=source.index!;
      const array=index.array as Uint16Array|Uint32Array;
      const start=slice.firstIndex,end=start+slice.indexCount;
      if(next==='intact') {
        if(slice.originalIndices)array.set(slice.originalIndices,start);
        slice.originalIndices=undefined;
      } else {
        slice.originalIndices ??= array.slice(start,end);
        if(next==='falling') {
          const geometry=new THREE.BufferGeometry();
          for(const [name,attribute] of Object.entries(source.attributes)) {
            const size=attribute.itemSize;
            const part=attribute.array.slice(slice.firstVertex*size,(slice.firstVertex+slice.vertexCount)*size);
            geometry.setAttribute(name,new THREE.BufferAttribute(part,size,attribute.normalized));
          }
          geometry.setIndex(new THREE.BufferAttribute(slice.originalIndices.map(i=>i-slice.firstVertex),1));
          geometry.applyMatrix4(this.worldToBuilding);
          const mesh=new THREE.Mesh(geometry,slice.surface.material);
          mesh.castShadow=mesh.receiveShadow=true;
          this.group.add(mesh);
        }
        array.fill(slice.firstVertex,start,end);
      }
      if(this.state==='intact'||next==='intact') {
        index.addUpdateRange(start,slice.indexCount);
        index.needsUpdate=true;
      }
    }
    this.state=next;
  };
}
