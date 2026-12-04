import * as THREE from 'three';

// The last two values are the half axes of a cross section normal to the centreline.
export type CrossSection = readonly [number, number, number, number, number];
export type KaijuSpecies = 'saurio' | 'nacar' | 'quebrantacumbres' | 'dorsal';

/** Imbricated dermal plates follow the cross sections of the torso instead of floating off its sides. */
export function flankScutes(species: KaijuSpecies, body: readonly number[][]): THREE.BufferGeometry {
  const pos:number[]=[],uv:number[]=[],idx:number[]=[];
  const outline=[[0,-1.13],[.62,-.57],[.90,.02],[.77,.51],[.35,.83],[-.34,.85],[-.77,.47],[-.91,.02],[-.59,-.57]];
  const broad=species==='quebrantacumbres', aquatic=species==='nacar'||species==='dorsal';
  const columns=broad ? 5 : 7, rows=broad ? 6 : 7;
  for(const side of [-1,1])for(let row=0;row<rows;row++)for(let c=0;c<columns;c++){
    const y=7.58+row*(broad?1.46:1.19)+.16*Math.sin(c*1.9);
    const hi=body.findIndex(r=>r[0]>=y),a=body[hi-1],b=body[hi],blend=(y-a[0])/(b[0]-a[0]);
    const rx=THREE.MathUtils.lerp(a[2],b[2],blend),rz=THREE.MathUtils.lerp(a[3],b[3],blend);
    const cz=THREE.MathUtils.lerp(a[1],b[1],blend),angle=side*(.23*Math.PI+(c+.42*(row%2))*.62*Math.PI/columns);
    const sx=Math.sin(angle),sz=Math.cos(angle), nx=sx/rx,nz=sz/rz,n=Math.hypot(nx,nz);
    const size=.9+.12*Math.sin(row*2.37+c*4.19),w=(broad?.87:.60)*size,h=(aquatic?.58:broad?.89:.74)*size;
    const ridge=(broad?.41:aquatic?.21:.32)*size;
    const start=pos.length/3;
    const vertex=(u:number,v:number,lift:number)=>{
      pos.push(sx*rx+sz*u+nx/n*lift,y+v,cz+sz*rz-sx*u+nz/n*lift);
      uv.push(angle/(2*Math.PI)+u*.035,(y-5.4+v)/14);
    };
    for(const [u,v] of outline)vertex(u*w,v*h,-.055);
    for(const [u,v] of outline)vertex(u*w*.70,(v*.67+.08)*h,ridge*.76);
    vertex(0,.16*h,ridge);
    const count=outline.length;
    for(let i=0;i<count;i++){
      const next=(i+1)%count;
      idx.push(start+i,start+next,start+i+count,start+next,start+next+count,start+i+count,
        start+i+count,start+next+count,start+2*count);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);g.computeVertexNormals();return g;
}

export function ceratopsianFrill(): THREE.BufferGeometry {
  // Both surfaces of the shallow, fluted nuchal shield meet along a scalloped rim.
  const p:number[]=[],uv:number[]=[],index:number[]=[], sectors=42,rings=7;
  for(let face=0;face<2;face++) for(let ring=0;ring<=rings;ring++) for(let i=0;i<=sectors;i++){
    const a=(i/sectors-.5)*4.54, r=.04+.96*ring/rings;
    const flute=(.5+.5*Math.cos(a*17)), scallop=1+(1-flute)*.074*r*r;
    const x=Math.sin(a)*4.12*r*scallop, y=2.04+Math.cos(a)*3.84*r*scallop;
    const thickness=(.46-.39*r)*(face ? -1 : 1);
    const z=-.48-1.99*r*r-.45*r*Math.cos(a)+thickness+.16*r*flute;
    p.push(x,y,z);uv.push(i/sectors,ring/rings);
    if(ring<rings&&i<sectors){
      const base=(face*(rings+1)+ring)*(sectors+1)+i,b=base+sectors+1;
      if(face) index.push(base,b,base+1,b,b+1,base+1);
      else index.push(base,base+1,b,b,base+1,b+1);
    }
  }
  const offset=(rings+1)*(sectors+1), rim=rings*(sectors+1);
  for(let i=0;i<sectors;i++)index.push(rim+i,rim+i+offset,rim+i+1,rim+i+1,rim+i+offset,rim+i+1+offset);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(index);g.computeVertexNormals();return g;
}

export const sailRoots=[[6.4,-2.65],[7.5,-3.39],[8.8,-3.80],[10,-3.84],[11.2,-3.48],[12.45,-3.22],
    [13.7,-2.99],[14.9,-2.55],[16.1,-1.84],[17.2,-.95],[18.0,.33]];
export const sailHeights=[.50,1.72,3.30,4.53,5.35,5.67,5.63,5.23,4.22,2.66,.67];
export function dorsalSail(): THREE.BufferGeometry {
  // Alternating high spines and low webs give the sail a serrated upper edge.
  const bases=sailRoots,heights=sailHeights;
  const pos:number[]=[],uv:number[]=[],idx:number[]=[];
  const levels=[0,.28,.67,1];
  for(let i=0;i<bases.length*2-1;i++) {
    const j=Math.floor(i/2), next=Math.min(j+1,bases.length-1), mix=i%2*.5;
    const y=THREE.MathUtils.lerp(bases[j][0],bases[next][0],mix), z=THREE.MathUtils.lerp(bases[j][1],bases[next][1],mix);
    const h=THREE.MathUtils.lerp(heights[j],heights[next],mix)*(i%2 ? .83 : 1);
    for(const s of [-1,1]) for(let k=0;k<levels.length;k++){
      const t=levels[k], thickness=(.57*(1-t)+.037)*(i%2 ? .60 : 1);
      pos.push(s*thickness,y+t*(.57+h*.10)-.47*t*t,z+.20-h*t);
      uv.push(i/(bases.length*2-2),t);
    }
    if(i===0) continue;
    const a=(i-1)*8,b=i*8;
    for(let k=0;k<3;k++) {
      idx.push(a+k,b+k,a+k+1, b+k,b+k+1,a+k+1);
      idx.push(a+4+k,a+5+k,b+4+k, b+4+k,a+5+k,b+5+k);
    }
    idx.push(a+3,b+3,a+7,a+7,b+3,b+7);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);g.computeVertexNormals();return g;
}

export function sweptForm(sections: readonly CrossSection[], sides = 14, steps = 3): THREE.BufferGeometry {
  const path = new THREE.CatmullRomCurve3(sections.map(([x,y,z]) => new THREE.Vector3(x,y,z)), false, 'catmullrom', .4);
  const radii = new THREE.CatmullRomCurve3(sections.map(s => new THREE.Vector3(s[3],s[4],0)), false, 'catmullrom', .4);
  const positions: number[] = [], indices: number[] = [], uv: number[] = [];
  const tangent = path.getTangent(0);
  const width = new THREE.Vector3(Math.abs(tangent.x) < .93 ? 1 : 0, 0, Math.abs(tangent.x) < .93 ? 0 : 1);
  width.projectOnPlane(tangent).normalize();
  const previous = tangent.clone(), height = new THREE.Vector3(), turn = new THREE.Quaternion();
  const point = new THREE.Vector3(), radius = new THREE.Vector3(), vertex = new THREE.Vector3();
  const rings = (sections.length - 1) * steps;
  for (let j=0; j<=rings; j++) {
    const t = j/rings;
    path.getPoint(t,point); path.getTangent(t,tangent); radii.getPoint(t,radius);
    width.applyQuaternion(turn.setFromUnitVectors(previous,tangent));
    height.crossVectors(tangent,width).normalize();
    previous.copy(tangent);
    for (let i=0; i<=sides; i++) {
      const angle = i/sides * Math.PI * 2;
      vertex.copy(point).addScaledVector(width, Math.cos(angle)*Math.max(.015,radius.x))
        .addScaledVector(height, Math.sin(angle)*Math.max(.015,radius.y));
      positions.push(vertex.x,vertex.y,vertex.z); uv.push(i/sides,t);
      if (j<rings && i<sides) {
        const a = j*(sides+1)+i, b = a+sides+1;
        indices.push(a,a+1,b, a+1,b+1,b);
      }
    }
  }
  for (let i=1; i<sides-1; i++) {
    const end = rings*(sides+1);
    indices.push(0,i+1,i,end,end+i,end+i+1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(indices); geo.computeVertexNormals();
  // UVs split at the seam, but the volume is continuous there.
  const normal = geo.getAttribute('normal'), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let j=0; j<=rings; j++) {
    const first = j*(sides+1), last = first+sides;
    a.fromBufferAttribute(normal,first).add(b.fromBufferAttribute(normal,last)).normalize();
    normal.setXYZ(first,a.x,a.y,a.z); normal.setXYZ(last,a.x,a.y,a.z);
  }
  return geo;
}
