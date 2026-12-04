import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionWorld } from './collision';
import { placeOnSphere } from './planet';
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
export function addCentralSideStreets(regions: RegionManager, asphalt: THREE.Material, paving: THREE.Material) {
  const region=regions.getRegion('central');
  const frame=region.def.frame, surfaces=[asphalt,paving];
  const geometry: THREE.BufferGeometry[][]=[[],[]];
  const links = [-132,134].map(x=>{
    const probe=new THREE.Vector3();placeOnSphere(frame,x,.2,-53,probe);
    const street=region.staticColliders.find(b=>{
      if(b.tag!=='road'||b.surface!=='asphalt') return false;
      const point=probe.clone().sub(b.origin).applyQuaternion(b.invQuat);
      return Math.abs(point.x)<b.maxX && Math.abs(point.z)<b.maxZ;
    });
    if(!street) throw Error('Falta el cruce de Central en x='+x);
    return street;
  });
  function surfacePoint(x:number,z:number,sidewalk:boolean) {
    const p=new THREE.Vector3();
    placeOnSphere(frame,x,sidewalk?.25:.15,z,p);
    if(z < -79) return p;
    // The long cross street uses the tangent plane of its own slab. The branch blends
    // to that exact sloping plane over 18 m, including at both edges of its mouth.
    const b=links[x<0?0:1], up=p.clone().normalize();
    const local=p.clone().sub(b.origin).applyQuaternion(b.invQuat);
    const radial=up.clone().applyQuaternion(b.invQuat);
    const lift=(b.maxY-local.y)/radial.y + (sidewalk?.105:.006);
    return p.addScaledVector(up,lift*THREE.MathUtils.smoothstep(z,-79,-60.5));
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
  walks.forEach((r,i)=>rectangle('acera_'+i,...r,true));
  geometry.forEach((parts,i)=>{
    const mesh=new THREE.Mesh(mergeGeometries(parts),surfaces[i]);
    parts.forEach(g=>g.dispose());
    mesh.name=i?'Aceras del barrio':'Calles del barrio';
    mesh.receiveShadow=true;
    region.group.add(mesh);
  });
}
