import * as THREE from 'three';

const cache = new Map<number, THREE.BufferGeometry>();

/** One outward-facing, closed wall module. Window glass sits 31 cm behind its stone jambs. */
export function makeWindowPanel(rows: 1 | 2 = 2): THREE.BufferGeometry {
  const cached = cache.get(rows);
  if (cached) return cached;
  const xyz: number[] = [], uv: number[] = [], indices: number[] = [];
  type Point = [number,number,number];
  function quad(a: Point,b: Point,c: Point,d: Point) {
    const i = xyz.length / 3;
    for (const [u,v,z] of [a,b,c,d]) {xyz.push(u-.5,v-.5,z); uv.push(u,v);}
    indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  function plane(x: number, y: number, right: number, top: number, z: number) {
    quad([x,y,z],[right,y,z],[right,top,z],[x,top,z]);
  }
  function ring(x: number,y: number,r: number,t: number,front: number,back: number) {
    const a:Point=[x,y,front],b:Point=[r,y,front],c:Point=[r,t,front],d:Point=[x,t,front];
    const e:Point=[x,y,back],f:Point=[r,y,back],g:Point=[r,t,back],h:Point=[x,t,back];
    quad(a,b,f,e); quad(b,c,g,f); quad(c,d,h,g); quad(d,a,e,h);
  }
  const outer=.5, glass=.02;
  let previousTop=0;
  // Each storey samples one row of apartments from the 512 × 384 atlas.
  for (let floor=0;floor<rows;floor++) {
    const bottom=(floor+38/192)/rows, top=(floor+165/192)/rows;
    plane(0,previousTop,1,bottom,outer);
    // A sloped stone course carries rain clear of the wall. Ends and underside remain visible after a breach.
    const lip = outer + .20, edge = bottom - .014 / rows, foot = bottom - .031 / rows;
    quad([0,bottom,outer],[0,edge,lip],[1,edge,lip],[1,bottom,outer]);
    plane(0,foot,1,edge,lip);
    quad([0,foot,lip],[0,foot,outer],[1,foot,outer],[1,foot,lip]);
    quad([0,bottom,outer],[0,foot,outer],[0,foot,lip],[0,edge,lip]);
    quad([1,bottom,outer],[1,edge,lip],[1,foot,lip],[1,foot,outer]);
    let previousRight=0;
    for (let bay=0;bay<3;bay++) {
      const left=(28+166*bay)/512,right=left+118/512;
      plane(previousRight,bottom,left,top,outer);
      ring(left,bottom,right,top,outer,glass);
      plane(left,bottom,right,top,glass);
      previousRight=right;
    }
    plane(previousRight,bottom,1,top,outer);
    previousTop=top;
  }
  plane(0,previousTop,1,1,outer);
  // Endcaps and backing remain visible when an adjoining wall is destroyed.
  ring(0,0,1,1,-.5,outer);
  quad([0,1,-.5],[1,1,-.5],[1,0,-.5],[0,0,-.5]);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(indices); g.computeVertexNormals();
  cache.set(rows, g);
  return g;
}
