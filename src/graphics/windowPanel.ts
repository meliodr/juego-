import * as THREE from 'three';

let cached: THREE.BufferGeometry | undefined;

/** One outward-facing, closed wall module. Window glass sits 31 cm behind its stone jambs. */
export function makeWindowPanel(): THREE.BufferGeometry {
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
  // The existing 512x384 street material has three windows in each of its two floors.
  for (const sourceY of [219,27]) {
    const bottom=1-(sourceY+127)/384,top=1-sourceY/384;
    plane(0,previousTop,1,bottom,outer);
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
  cached = g;
  return g;
}
