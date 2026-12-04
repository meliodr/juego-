import * as THREE from 'three';

/** Dispose entity-owned GPU resources while retaining the world's shared assets. */
export function disposeOwnedHierarchy(root:THREE.Object3D,
  sharedGeometry:ReadonlySet<THREE.BufferGeometry>=new Set(),
  sharedMaterials:ReadonlySet<THREE.Material>=new Set()):void {
  const geometry=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();
  root.traverse(o=>{
    if(!(o instanceof THREE.Mesh))return;
    if(o instanceof THREE.InstancedMesh)o.dispose();
    if(!sharedGeometry.has(o.geometry))geometry.add(o.geometry);
    for(const m of Array.isArray(o.material)?o.material:[o.material])if(!sharedMaterials.has(m))materials.add(m);
  });
  geometry.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());
  // Material maps belong to the shared procedural texture cache.
}
