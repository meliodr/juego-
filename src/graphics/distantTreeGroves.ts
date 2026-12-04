import * as THREE from 'three';

interface Trees {
  group:THREE.Group; trunk:THREE.InstancedMesh; crown:THREE.InstancedMesh;
  distantWood:THREE.BufferGeometry; distantCanopy:THREE.BufferGeometry;
  canopyMaterials:{far:THREE.Material};
  grove?:DistantTreeGrove;
}

/** Species retain their own nearby geometry. Matching far impostors share a draw in each spatial cell. */
export function groupDistantTrees(trees:(Partial<Trees> & {group:THREE.Group;species?:unknown})[],scene:THREE.Scene):DistantTreeGrove[] {
  const cells=new Map<string,Trees[]>(),center=new THREE.Vector3();
  for(const t of trees.filter((t): t is Trees=>!!t.species && !!t.trunk && !!t.crown && !!t.distantCanopy && !!t.distantWood && !!t.canopyMaterials)){
    center.copy(t.trunk.boundingSphere!.center).add(t.group.position);
    const key=[t.distantWood.id,t.distantCanopy.id,(t.trunk.material as THREE.Material).id,t.canopyMaterials.far.id,
      Math.floor(center.x/72),Math.floor(center.y/72),Math.floor(center.z/72)].join('/');
    const cell=cells.get(key);
    if(cell)cell.push(t);else cells.set(key,[t]);
  }
  const result:DistantTreeGrove[]=[];
  for(const cell of cells.values()) if(cell.length>1) result.push(new DistantTreeGrove(cell,scene));
  return result;
}

export class DistantTreeGrove {
  private readonly group=new THREE.Group();
  private readonly body:THREE.InstancedMesh;
  private readonly canopy:THREE.InstancedMesh;
  private readonly states:{trees:Trees;enabled:boolean;wood:number;leaves:number}[];
  private readonly matrix=new THREE.Matrix4();
  private readonly tint=new THREE.Color();

  constructor(cell:Trees[],scene:THREE.Scene) {
    this.group.name='Arboleda distante';
    this.group.position.copy(cell[0].group.position);
    const capacity=cell.reduce((n,t)=>n+t.trunk.count,0);
    const t=cell[0];
    this.body=new THREE.InstancedMesh(t.distantWood,t.trunk.material,capacity);
    this.canopy=new THREE.InstancedMesh(t.distantCanopy,t.canopyMaterials.far,capacity);
    for(const mesh of [this.body,this.canopy]){
      mesh.count=0;mesh.receiveShadow=true;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
    }
    this.group.visible=false;scene.add(this.group);
    this.states=cell.map(trees=>{trees.grove=this;return {trees,enabled:false,wood:-1,leaves:-1};});
  }

  sync():void {
    let dirty=false,shadow=false;
    for(const state of this.states){
      const t=state.trees;
      const enabled=t.group.visible && t.crown.geometry===t.distantCanopy && t.trunk.geometry===t.distantWood;
      t.crown.visible=t.trunk.visible=!enabled;
      if(enabled)shadow ||= t.trunk.castShadow;
      const wood=t.trunk.instanceMatrix.version, leaves=t.crown.instanceMatrix.version;
      if(enabled!==state.enabled || (enabled && (state.wood!==wood || state.leaves!==leaves)))dirty=true;
      state.enabled=enabled;state.wood=wood;state.leaves=leaves;
    }
    this.canopy.castShadow=this.body.castShadow=shadow;
    if(!dirty)return;
    let count=0;
    for(const {trees:t,enabled} of this.states) {
      if(!enabled)continue;
      const dx=t.group.position.x-this.group.position.x,dy=t.group.position.y-this.group.position.y,dz=t.group.position.z-this.group.position.z;
      for(let i=0;i<t.trunk.count;i++){
        t.trunk.getMatrixAt(i,this.matrix);
        if(this.matrix.elements[0]===0 && this.matrix.elements[1]===0 && this.matrix.elements[2]===0)continue;
        this.matrix.elements[12]+=dx;this.matrix.elements[13]+=dy;this.matrix.elements[14]+=dz;
        this.body.setMatrixAt(count,this.matrix);
        t.crown.getMatrixAt(i,this.matrix);
        this.matrix.elements[12]+=dx;this.matrix.elements[13]+=dy;this.matrix.elements[14]+=dz;
        this.canopy.setMatrixAt(count,this.matrix);
        t.crown.getColorAt(i,this.tint);this.canopy.setColorAt(count,this.tint);
        count++;
      }
    }
    this.group.visible=count>0;
    for(const mesh of [this.body,this.canopy]){
      mesh.count=count;mesh.instanceMatrix.needsUpdate=true;if(count)mesh.computeBoundingSphere();
    }
    if(this.canopy.instanceColor)this.canopy.instanceColor.needsUpdate=true;
  }
}
