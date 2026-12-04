import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type Habitat = 'templado'|'montano'|'costero'|'seco';
type Crown = 'round'|'spire'|'column'|'weeping'|'umbrella'|'palm'|'layered'|'vase';
type TreeRow = [name:string, crown:Crown, height:number, spread:number, forks:number, color:number];
export interface TreeSpecies { name:string; crown:Crown; height:number; spread:number; forks:number; color:number }
const TREE_ROWS: Record<Habitat,TreeRow[]> = {
  templado: [
    ['Roble pedunculado','round',16,.40,9,0x608449], ['Abedul','vase',13,.23,7,0x9aa75e],
    ['Arce común','round',11,.41,7,0x829349], ['Sauce llorón','weeping',12,.45,11,0x91a665],
    ['Aliso','vase',14,.31,8,0x648351], ['Álamo lombardo','column',17,.17,7,0x799254],
    ['Haya','layered',18,.38,9,0x708747], ['Cerezo silvestre','umbrella',8,.43,6,0xbba498],
  ],
  montano: [
    ['Abeto blanco','spire',20,.23,7,0x567b6a], ['Pícea azul','spire',15,.27,6,0x789a98],
    ['Pino negro','layered',15,.29,6,0x597648], ['Alerce','spire',20,.21,5,0x83984e],
    ['Cedro del Atlas','layered',19,.39,8,0x6c8a7e], ['Serbal','vase',8,.32,5,0x9b9758],
    ['Abedul de montaña','vase',10,.28,7,0x9eae76], ['Enebro alto','column',6,.21,6,0x72907a],
  ],
  costero: [
    ['Cocotero','palm',15,.34,9,0x6d914d], ['Palmera real','palm',21,.25,11,0x528d60],
    ['Palmito','palm',4,.50,8,0x90a460], ['Uva de playa','round',6,.52,6,0x83a15e],
    ['Mangle rojo','vase',7,.48,9,0x5f8951], ['Almendro de playa','layered',12,.43,6,0x799246],
    ['Casuarina','weeping',18,.23,8,0x708c72], ['Ceiba','umbrella',18,.51,9,0x688d54],
  ],
  seco: [
    ['Olivo','round',6,.47,7,0x98a583], ['Algarrobo','umbrella',8,.49,8,0x6d894a],
    ['Encina','round',10,.42,9,0x748661], ['Acacia de sabana','umbrella',10,.58,6,0x7e964f],
    ['Ciprés','column',15,.13,7,0x5f8059], ['Pino piñonero','umbrella',16,.42,7,0x6e8b54],
    ['Madroño','vase',5,.41,5,0x8b984e], ['Árbol de Judas','vase',6,.43,6,0xac899e],
  ],
};
type Herb = 'grass'|'spike'|'flower'|'fern'|'rosette'|'shrub'|'reed'|'cushion'|'bracken'|'torch'|'dune'|'thistle';
type HerbRow=[name:string,form:Herb,height:number,width:number,leaves:number,hue:number,accent:number];
export const GROUND_FLORA: Record<Habitat,HerbRow[]> = {
  templado:[
    ['Festuca de prado','grass',.67,.46,14,0x7b984f,0xc0aa6c],['Helecho común','fern',.78,.58,9,0x5b904a,0x8ca75c],
    ['Margarita','flower',.36,.22,6,0x798e47,0xe6dfbb],['Dedalera','spike',.94,.28,7,0x68864c,0xb887a1],
    ['Arándano','shrub',.67,.46,10,0x638551,0x62678d],['Campánula','flower',.48,.20,5,0x759946,0x9ca1d5],
    ['Trébol','cushion',.19,.39,12,0x699749,0xd4b2aa],['Juncia','reed',.89,.37,13,0x91a35f,0x98814c],
    ['Helecho águila','bracken',1.08,.68,7,0x588346,0x98a861],
  ],montano:[
    ['Festuca azul','grass',.37,.39,17,0x859a95,0xaebda5],['Brezo','spike',.51,.39,13,0x758374,0xaf81ad],
    ['Edelweiss','flower',.27,.22,8,0x96a995,0xe6dfc5],['Genciana','flower',.28,.19,5,0x6e8a59,0x607bc3],
    ['Helecho alpino','fern',.49,.42,7,0x78944f,0x9cae64],['Saxífraga','cushion',.16,.30,11,0x79976f,0xe2c0af],
    ['Enebro rastrero','shrub',.46,.61,9,0x677f76,0x798398],['Pasto de altura','grass',.79,.46,11,0x92966a,0xc6b780],
    ['Altramuz alpino','torch',.75,.30,6,0x7f997f,0x8985c8],
  ],costero:[
    ['Grama marina','grass',.38,.50,16,0x91a958,0xb7ac70],['Uña de gato','rosette',.25,.36,11,0x84a177,0xc68da0],
    ['Lirio de mar','flower',.63,.39,6,0x8eaa83,0xf0e7c8],['Esparto de playa','reed',1.05,.37,11,0x96a365,0xc8b887],
    ['Bromelia','rosette',.64,.59,10,0x789652,0xc37557],['Helecho cuero','fern',.87,.65,8,0x5b8963,0x92a461],
    ['Verdolaga','cushion',.15,.49,9,0x7ba277,0xe5bf6f],['Lantana','shrub',.82,.56,9,0x738f53,0xd79561],
    ['Barrón de duna','dune',1.14,.47,12,0xa1aa74,0xcfbd83],
  ],seco:[
    ['Esparto','grass',.94,.53,18,0x9e9c63,0xc1ac6d],['Lavanda','spike',.55,.37,9,0x859283,0xa08ab8],
    ['Agave','rosette',.92,.77,12,0x8aa294,0xbab796],['Romero','shrub',.68,.45,11,0x7b8967,0xa4a0c0],
    ['Amapola','flower',.48,.22,4,0x849562,0xd87559],['Tomillo','cushion',.24,.41,10,0x939677,0xc19cb0],
    ['Salvia','spike',.83,.37,8,0x8d987f,0xac82b5],['Yuca','rosette',1.19,.72,16,0x83946b,0xe1ce9a],
    ['Cardo corredor','thistle',.75,.41,7,0x8a986e,0xc2ad82],
  ],
};
export const TREE_FLORA=Object.fromEntries(Object.entries(TREE_ROWS).map(([zone,rows])=>[zone,
  rows.map(([name,crown,height,spread,forks,color])=>({name,crown,height,spread,forks,color}))])) as Record<Habitat,TreeSpecies[]>;

export function habitatAt(latitude:number, elevation:number, moisture:number):Habitat {
  if (elevation>42 || Math.abs(latitude)>48) return 'montano';
  if (elevation<8 && Math.abs(latitude)<40 && moisture>-.26) return 'costero';
  return moisture<-.03 ? 'seco' : 'templado';
}

// Double-sided folded leaf ribbons keep individual blades legible without alpha cards or textures.
type Surface = { positions:number[]; colors:number[] };
function tri(s:Surface,a:T.Vector3,b:T.Vector3,c:T.Vector3,tint:T.Color,light:number) {
  for(const [point,gain] of [[a,.86],[b,1],[c,.94]] as const) {
    s.positions.push(point.x,point.y,point.z);
    s.colors.push(tint.r*light*gain,tint.g*light*gain,tint.b*light*gain);
  }
}
function leaf(s:Surface,start:T.Vector3,end:T.Vector3,w:number,bend:number,tint:T.Color) {
  const dx=end.x-start.x,dz=end.z-start.z,length=Math.hypot(dx,dz) || 1;
  const lateral=new T.Vector3(-dz/length,0,dx/length).multiplyScalar(w);
  const mid=start.clone().lerp(end,.54);mid.y+=bend;
  const left=mid.clone().add(lateral),right=mid.clone().sub(lateral);
  mid.y+=w*.32;
  tri(s,start,left,mid,tint,.83); tri(s,start,mid,right,tint,.97);
  tri(s,mid,left,end,tint,.92);tri(s,mid,end,right,tint,1.05);
}
function buffer(s:Surface) {
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(s.positions,3));
  geometry.setAttribute('color',new T.Float32BufferAttribute(s.colors,3));
  geometry.computeVertexNormals();return geometry;
}
const crownCache=new Map<TreeSpecies,T.BufferGeometry>();
const sphere=new T.IcosahedronGeometry(1,1);
export function speciesCrown(tree:TreeSpecies) {
  const existing=crownCache.get(tree);if(existing)return existing;
  const parts:T.BufferGeometry[]=[];
  const surface:Surface={positions:[],colors:[]};
  for(let i=0;i<tree.forks;i++) {
    const az=i*2.39996, t=(i+.5)/tree.forks, dx=Math.sin(az),dz=Math.cos(az);
    if(tree.crown==='palm') {
      const origin=new T.Vector3(0,.18,0),tip=new T.Vector3(dx*1.25,-.67+.24*t,dz*1.25);
      leaf(surface,origin,tip,.027,.65,new T.Color(0xc7bb79));
      for(let j=1;j<=12;j++) {
        const along=j/14,p=origin.clone().lerp(tip,along);p.y+=.62*Math.sin(Math.PI*along);
        const spread=.21*Math.sin(Math.PI*along);
        for(const side of [-1,1]) leaf(surface,p,p.clone().add(new T.Vector3(
          dx*.16+side*dz*spread,-.25-along*.13,dz*.16-side*dx*spread)),.036,.035,new T.Color(0xe4ebd1));
      }
      continue;
    }
    const cone=tree.crown==='spire';
    const y=cone ? -1+1.7*t : tree.crown==='umbrella' ? .15+t*.36 : -1+1.7*t;
    const radial=cone ? 0 : tree.crown==='umbrella' ? Math.sqrt(t)*.75 : (.75+.25*Math.sin(az))*(1-t*.7)*.62;
    let sx=cone ? (1.09-.83*t) : .52+(1-t)*.22;
    let sy=cone ? .75-.2*t : .55;
    if(tree.crown==='layered') {sx*=1.12;sy=.25;}
    if(tree.crown==='vase') {sx*=.82;sy=.69;}
    if(tree.crown==='column') {sx*=.90;sy=.68;}
    if(tree.crown==='umbrella') {sx*=.86;sy=.42;}
    const lobe=cone ? new T.ConeGeometry(1,1,9).toNonIndexed() : sphere.clone();
    lobe.deleteAttribute('uv');
    lobe.scale(sx,sy,sx*(.82+.13*Math.sin(az))).rotateY(az).translate(dx*radial,y,dz*radial);
    const p=lobe.getAttribute('position'), tones:number[]=[];
    for(let j=0;j<p.count;j++) {const v=.76+.13*p.getY(j)+.055*Math.sin(p.getX(j)*11+p.getZ(j)*6);tones.push(v,v*1.04,v*.92);}
    lobe.setAttribute('color',new T.Float32BufferAttribute(tones,3));parts.push(lobe);
    if(tree.crown==='weeping') for(let j=0;j<9;j++) {
      const a=j*.61+az, root=new T.Vector3(dx*radial+Math.sin(a)*.46,y,dz*radial+Math.cos(a)*.43);
      leaf(surface,root,root.clone().add(new T.Vector3(Math.sin(a)*.19,-.85,Math.cos(a)*.19)),.054,.14,new T.Color(0xd4dfb8));
    }
  }
  if(surface.positions.length) parts.push(buffer(surface));
  const combined=mergeGeometries(parts)!;
  for(const part of parts) part.dispose();
  crownCache.set(tree,combined); return combined;
}

let palmSilhouette:T.BufferGeometry | undefined;
export function distantPalmCrown() {
  if (palmSilhouette) return palmSilhouette;
  const surface:Surface={positions:[],colors:[]};
  for(let i=0;i<9;i++) {
    const angle=i*2.39996, reach=.87+.12*(i%3);
    leaf(surface,new T.Vector3(0,.12,0),new T.Vector3(Math.sin(angle)*reach,-.6+i%3*.13,Math.cos(angle)*reach),
      .15,.64,new T.Color(0xd5e3bd));
  }
  palmSilhouette=buffer(surface);return palmSilhouette;
}

const leafForms = new Map<TreeSpecies,T.BufferGeometry>();
/** Bend the scanned twig distribution into each species' branching habit. Keep its photographed UVs. */
export function scanCrownForSpecies(tree:TreeSpecies, source:T.BufferGeometry):T.BufferGeometry {
  const existing=leafForms.get(tree);
  if(existing) return existing;
  const shape=source.clone(), pos=shape.getAttribute('position');
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
    const radial=Math.hypot(x,z), top=T.MathUtils.clamp((y+1.2)/2.4,0,1);
    const phase=Math.atan2(z,x)*tree.forks+tree.height;
    let spread=1+.07*Math.sin(phase+top*2), rise=y;
    switch(tree.crown) {
      case 'vase': spread*=.54+.69*top;rise+=radial*.19;break;
      case 'column': spread*=.76+.20*Math.sin(top*Math.PI);rise*=1.12;break;
      case 'weeping': rise-=radial*radial*.78;spread*=.98+.1*top;break;
      case 'umbrella': rise=rise*.62+.23-radial*.12;spread*=1.22;break;
      case 'layered': rise=rise*.84+.12*Math.sin(top*14);spread*=1+.15*Math.sin(top*14+.5);break;
    }
    pos.setXYZ(i,x*spread,rise,z*spread);
  }
  shape.computeBoundingSphere();leafForms.set(tree,shape);return shape;
}

const meadowCache=new Map<Habitat,T.BufferGeometry>();
export function meadowGeometry(zone:Habitat) {
  const existing=meadowCache.get(zone); if(existing)return existing;
  const s:Surface={positions:[],colors:[]};
  GROUND_FLORA[zone].forEach(([,type,h,w,n,hex,accent],species)=>{
    const tint=new T.Color(hex),petal=new T.Color(accent);
    for(let clump=0;clump<(type==='bracken'?2:4);clump++) {
      const phase=species*2.4+clump*.69,rad=1+species%3+Math.sqrt(clump)*.32;
      const base=new T.Vector3(Math.sin(phase)*rad,0,Math.cos(phase)*rad);
      for(let i=0;i<n;i++) {
        const a=i*2.399+phase,dx=Math.sin(a),dz=Math.cos(a),growth=.6+.4*((i*7+3)%11)/10;
        const bloom=type==='spike'||type==='flower', grass=type==='grass'||type==='reed';
        const height=h*growth, spread=w*growth;
        if(type==='bracken' || type==='torch' || type==='dune' || type==='thistle') {
          const reach=type==='bracken' ? spread*1.32 : type==='dune' ? spread : spread*.72;
          const tip=base.clone().add(new T.Vector3(dx*reach,height,dz*reach));
          const tangent=new T.Vector3(dz,0,-dx);
          const root=base.clone().addScaledVector(tangent,.14*Math.sin(i*7));
          leaf(s,root,tip,type==='bracken' ? .021 : .012,height*.13,tint);
          for(let row=1;row<=7;row++) {
            const t=row/8,mid=root.clone().lerp(tip,t);
            mid.y+=Math.sin(t*Math.PI)*height*.10;
            const radius=(1-t)*spread;
            if(type==='bracken') for(const hand of [-1,1]) {
              const edge=mid.clone().addScaledVector(tangent,radius*.69*hand);
              edge.add(new T.Vector3(dx*.10,-.04,dz*.10));
              leaf(s,mid,edge,.008,.018,tint);
              for(let k=1;k<=4;k++) {
                const joint=mid.clone().lerp(edge,k/5);
                const l=(1-k/5.6)*(.047+radius*.26);
                for(const side of [-1,1]) {
                  const tip=joint.clone().add(new T.Vector3(dx*l*side,.012+l*.15,dz*l*side))
                    .addScaledVector(tangent,l*.42*hand);
                  leaf(s,joint,tip,.005+l*.15,.011,k===4?petal:tint);
                }
              }
            }
            if((type==='torch' && row>=4) || (type==='dune' && row>=6) || (type==='thistle' && row===7)) {
              for(let k=0;k<5;k++) {
                const az=k*2.4+row,span=type==='torch' ? .059 : type==='dune' ? .038 : .088;
                const end=mid.clone().add(new T.Vector3(Math.sin(az)*span, type==='thistle' ? .049 : .073,Math.cos(az)*span));
                leaf(s,mid,end,type==='dune' ? .009 : .025,.012,petal);
              }
            } else if(type!=='bracken') {
              const end=mid.clone().addScaledVector(tangent,radius*.65*(row%2?1:-1));
              end.y+=type==='thistle' ? .014 : .17;
              leaf(s,mid,end,type==='thistle' ? .039 : .014,.023,tint);
            }
          }
          continue;
        }
        const target=base.clone().add(new T.Vector3(dx*spread,height*(type==='rosette'?.65:1),dz*spread));
        const breadth=grass?.024:type==='rosette'?.085:bloom?.021:.068;
        leaf(s,base,target,breadth*growth,height*(type==='grass'?.2:.13),tint);
        if(type==='fern') for(let j=1;j<=6;j++) {
          const t=j/8,at=base.clone().lerp(target,t);at.y+=.12*Math.sin(Math.PI*t);
          for(const sign of [-1,1]) leaf(s,at,at.clone().add(new T.Vector3(dx*.06+dz*sign*w*(1-t)*.52,.055,
            dz*.06-dx*sign*w*(1-t)*.52)),.023,.018,tint);
        }
        if(type==='flower'||type==='cushion'||type==='shrub') {
          for(let j=0;j<(type==='flower'?6:3);j++) {
            const az=j*Math.PI/(type==='flower'?3:1.5),r=type==='flower'?.052:.034;
            leaf(s,target,target.clone().add(new T.Vector3(Math.sin(az)*r,.02,Math.cos(az)*r)),r*.42,.01,petal);
          }
        } else if(type==='spike'||type==='reed') for(let j=0;j<5;j++) {
          const p=target.clone();p.y-=j*.04;
          leaf(s,p,p.clone().add(new T.Vector3(Math.cos(a+j)*.04,.063,Math.sin(a+j)*.04)),.025,.012,petal);
        }
      }
    }
  });
  const geo=buffer(s);meadowCache.set(zone,geo);return geo;
}
