import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionWorld } from './collision';
import { PLANET_RADIUS, placeOnSphere } from './planet';
import { getHighwayProfiles, makeRoadCell } from './roads';
import type { RegionManager } from './regionManager';
import type { FrontageStyle } from '../graphics/frontage';

type Plot = readonly [id:string,x:number,z:number,width:number,depth:number,height:number,style:FrontageStyle,entrance:1|-1];
export const CENTRAL_LOW_BLOCKS: readonly Plot[] = [
  ['loma',-151,-85,18,20,9.8,'limestone',1], ['hilera',-118,-119,16,24,13.4,'brick',-1],
  ['taller_lino',-149,-145,17,26,9.8,'slate',1], ['azulejo',-103,-149,24,13.8,16.4,'terracotta',-1],
  ['claustro',-106,-182,29,20,9.8,'limestone',-1],
  ['esquina',151,-85,18,19,13.4,'terracotta',-1], ['casa_olmo',151,-122,17,17,9.8,'brick',-1],
  ['cooperativa',113,-143,23,16,16.4,'slate',1], ['patio',89,-158,21,19,9.8,'terracotta',1],
  ['almendra',110,-199,25,19,13.4,'limestone',1],
];

// Footprints in the local city plan. The trunks begin inside the existing east-west street's kerb.
// Sidewalks end at each branch, so neither a vehicle nor the hero must cross a raised slab at the mouth.
export const CENTRAL_SIDE_STREETS = [
  {name:'talleres', x0:-136,x1:-128,z0:-167.05,z1:-58.60},
  {name:'patio_oeste', x0:-128.10,x1:-82,z0:-167,z1:-159},
  {name:'olmos', x0:130,x1:138,z0:-181.15,z1:-58.60},
  {name:'patio_este', x0:65,x1:130.10,z0:-181.1,z1:-173.1},
] as const;
const walks: readonly [number,number,number,number][] = [
  [-138.6,-136,-169.3,-59.2],[-128,-125.4,-159,-59.2],[-128,-82,-169.6,-167],[-128,-82,-159,-156.4],
  [138,140.6,-183.6,-59.2],[127.4,130,-173.1,-59.2],[65,130,-183.7,-181.1],[65,130,-173.1,-170.5],
  // Short paved courts and walks link the shop thresholds to the main pavements.
  [-142.1,-138.5,-92,-78],[-125.5,-124,-128,-109],[-140.6,-138.5,-152,-139],
  [-115,-94,-156.5,-155.9],[-117,-95,-172.2,-169.5],[140.5,142.1,-91,-77],
  [140.5,142.6,-129,-115],[124.4,127.5,-149,-136],[84,97,-170.6,-167.4],[102,119,-189.6,-183.6],
];

/** Scale the streets to the sphere with short, grounded, physically walkable paving tiles. */
export function addCentralSideStreets(regions: RegionManager, asphalt: THREE.Material, paving: THREE.Material, highway:THREE.Material) {
  const region=regions.getRegion('central');
  const frame=region.def.frame, surfaces=[asphalt,paving,highway];
  const geometry: THREE.BufferGeometry[][]=[[],[],[]];
  function surfacePoint(x:number,z:number,sidewalk:boolean) {
    const p=new THREE.Vector3();
    placeOnSphere(frame,x,sidewalk?.265:.185,z,p);
    return p;
  }
  function rectangle(id:string, x0:number,x1:number,z0:number,z1:number,sidewalk:boolean) {
    const width=x1-x0, depth=z1-z0, nx=Math.ceil(width/7), nz=Math.ceil(depth/7);
    const dx=width/nx,dz=depth/nz,height=sidewalk?.21:.13;
    for(let i=0;i<nx;i++) for(let j=0;j<nz;j++) {
      const x=x0+(i+.5)*dx,z=z0+(j+.5)*dz;
      const a=surfacePoint(x-dx/2,z-dz/2,sidewalk),b=surfacePoint(x+dx/2,z-dz/2,sidewalk);
      const c=surfacePoint(x+dx/2,z+dz/2,sidewalk),e=surfacePoint(x-dx/2,z+dz/2,sidewalk);
      const sx=b.clone().sub(a).add(c.clone().sub(e)).normalize();
      const sz=e.clone().sub(a).add(c.clone().sub(b)).normalize();
      const up=sz.clone().cross(sx).normalize();sz.crossVectors(sx,up);
      const q=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(sx,up,sz));
      const p=a.clone().add(b).add(c).add(e).multiplyScalar(.25);
      const w=2*Math.max(...[a,b,c,e].map(v=>Math.abs(v.clone().sub(p).dot(sx))))+.045;
      const d=2*Math.max(...[a,b,c,e].map(v=>Math.abs(v.clone().sub(p).dot(sz))))+.045;
      p.addScaledVector(up,-height/2);
      geometry[sidewalk?1:0].push(new THREE.BoxGeometry(w,height,d).applyQuaternion(q).translate(p.x,p.y,p.z));
      regions.addStaticCollider('central',CollisionWorld.makeOrientedBox({id:'central_barrio_via_'+id+'_'+i+'_'+j,
        center:p,quat:q,hx:w/2,hy:height/2,hz:d/2,surface:sidewalk?'concrete':'asphalt',tag:'road',isSolid:true}));
    }
  }
  for(const s of CENTRAL_SIDE_STREETS) rectangle(s.name,s.x0,s.x1,s.z0,s.z1,false);
  // Two older radial highways formerly stopped in the grass. Their coordinates and IDs
  // remain stable. Short urban approaches splice their actual deck edges into the historic streets.
  const highwayLinks = [
    {to:'forja_sur', path:[[-105,108],[-92,108],[-82,110],[-75,115],[-74.8,122],[-77.8,129.8]]},
    {to:'cumbre_alta', path:[[-138,-50],[-138,-39],[-139,-31],[-143,-25.2],[-149,-22.4]]},
  ];
  for(const {to,path} of highwayLinks) {
    const end=getHighwayProfiles().find(p=>p.from==='central'&&p.to===to)!.stations[0];
    const scale=PLANET_RADIUS/end.center.dot(frame.up);
    const points=path.map(([x,z])=>new THREE.Vector3(x,0,z));
    points.push(new THREE.Vector3(end.center.dot(frame.right)*scale,0,end.center.dot(frame.forward)*scale));
    const curve=new THREE.CatmullRomCurve3(points,false,'centripetal');
    const slices=Math.ceil(curve.getLength()/3), verts:number[]=[], uv:number[]=[], ix:number[]=[];
    const edges:THREE.Vector3[][]=[];
    for(let i=0;i<=slices;i++) {
      const t=i/slices,center=curve.getPointAt(t),axis=curve.getTangentAt(t);
      const radius=THREE.MathUtils.lerp(4,7.5,THREE.MathUtils.smoothstep(t,.42,1));
      const edge=[-1,1].map((sign,k)=>{
        const p=surfacePoint(center.x+axis.z*radius*sign,center.z-axis.x*radius*sign,false);
        // Edge and crown meet the original highway without a bump or a height seam.
        if(i===slices) p.copy(k ? end.right : end.left);
        else if(t>.65) {
          const level=THREE.MathUtils.lerp(p.length(),(k?end.right:end.left).length(),THREE.MathUtils.smoothstep(t,.65,1));
          p.setLength(level);
        }
        verts.push(p.x,p.y,p.z);uv.push(k,(t-1)*curve.getLength()/28);
        return p;
      });
      edges.push(edge);
      if(i) {
        const [a,b]=edges[i-1],[c,d]=edge,v=(i-1)*2;
        ix.push(v,v+2,v+1,v+2,v+3,v+1);
        regions.addStaticCollider('central',makeRoadCell('central_barrio_empalme_'+to+'_'+i,a,b,c,d));
      }
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(ix);g.computeVertexNormals();
    geometry[2].push(g);
  }
  walks.forEach((r,i)=>rectangle('acera_'+i,...r,true));
  geometry.forEach((parts,i)=>{
    const mesh=new THREE.Mesh(mergeGeometries(parts),surfaces[i]);
    parts.forEach(g=>g.dispose());
    mesh.name=['Calles del barrio','Aceras del barrio','Accesos a la carretera'][i];
    mesh.receiveShadow=true;
    region.group.add(mesh);
  });
}
