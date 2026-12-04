import * as THREE from 'three';

/** Broken cross-section with a flat bearing face for rubble that can be picked up. */
export function fractureGeometry(width: number, height: number, depth: number): THREE.BufferGeometry {
  const outline = [[-.50,-.22],[-.15,-.50],[.40,-.42],[.50,.13],[.18,.50],[-.43,.35]];
  const bottom = outline.map(([x,z]) => new THREE.Vector3(x*width,-height*.5,z*depth));
  const top = outline.map(([x,z],i) => new THREE.Vector3(x*width*(.63 + .22*Math.random()),
    height*(i===0 ? .5 : .22 + .27*Math.random()),z*depth*(.70 + .20*Math.random())));
  const vertices: number[] = [], uv: number[] = [];
  const face = (a: THREE.Vector3,b: THREE.Vector3,c: THREE.Vector3) => {
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const axis = Math.abs(normal.y) > Math.max(Math.abs(normal.x),Math.abs(normal.z)) ? 'y'
      : Math.abs(normal.z)>Math.abs(normal.x) ? 'z' : 'x';
    for (const v of [a,b,c]) {
      vertices.push(v.x,v.y,v.z);
      uv.push((axis === 'x' ? v.z : v.x)*.9+.5,(axis === 'y' ? v.z : v.y)*.9+.5);
    }
  };
  for (let i=0;i<outline.length;i++) {
    const j = (i+1)%outline.length;
    face(bottom[i],top[i],bottom[j]);
    face(top[i],top[j],bottom[j]);
    if (i>0 && j>0) { face(bottom[0],bottom[i],bottom[j]); face(top[0],top[j],top[i]); }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  geometry.computeVertexNormals();
  return geometry;
}
