import * as T from 'three';
import type { RegionId } from '../types';

interface Panel {id:string; matrix:T.Matrix4}
interface Block {
  region:RegionId;
  near:T.InstancedMesh[];
  panels: {tile:number; part:Panel}[];
  homes:Map<string,T.Vector3>;
  far?:T.InstancedMesh;
  detailed:boolean;
}

/** A setback, its upper floor and its foundation share the same house and streaming distance. */
export function shellOwnerId(id:string):string | undefined {
  const end = /_(?:(?:attic_|terrace_)?(?:front|back|left|right|roof)|foundation)_\d+_\d+$/.exec(id)
    ?? /_(?:floor|pier)_\d+_\d+_\d+$/.exec(id);
  return end ? id.slice(0,end.index) : undefined;
}

/** At street distance use recessed windows. Across a district the painted facade takes one draw per sector. */
export class DistantFacades {
  private readonly blocks=new Map<string,Block>();
  private readonly materials:T.MeshStandardMaterial[]=[];
  private readonly slots=new Map<string,{batch:T.InstancedMesh;slot:number}>();
  private readonly camera=new T.Vector3(Infinity,0,0);
  private readonly localClip=new T.Matrix4();
  private readonly frustum=new T.Frustum();
  private nextUpdate=0;

  add(key:string,region:RegionId,batch:T.InstancedMesh,material:T.Material,parts:Panel[]):void {
    if (!(material instanceof T.MeshStandardMaterial)) return;
    let block=this.blocks.get(key);
    if (!block) {
      block={region,near:[],panels:[],homes:new Map(),detailed:true};
      this.blocks.set(key,block);
    }
    let tile=this.materials.indexOf(material);
    if(tile<0) tile=this.materials.push(material)-1;
    block.near.push(batch);
    if(parts.some(part=>part.id.endsWith('_foundation_0_0'))) {
      // Widely spaced foundations can surround the view while every individual lot is offscreen.
      const scale=new T.Vector3();
      const lots=parts.map(({matrix})=>new T.Sphere(new T.Vector3().setFromMatrixPosition(matrix),scale.setFromMatrixScale(matrix).length()*.5));
      const count=batch.count;
      batch.onBeforeRender=(_renderer,_scene,camera)=>{
        this.localClip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(batch.matrixWorld);
        this.frustum.setFromProjectionMatrix(this.localClip,camera.coordinateSystem);
        if(!lots.some(lot=>this.frustum.intersectsSphere(lot))) batch.count=0;
      };
      batch.onAfterRender=()=>{batch.count=count;};
    }
    for (const part of parts) {
      block.panels.push({tile,part});
      const home=shellOwnerId(part.id) ?? part.id;
      if (!block.homes.has(home)) block.homes.set(home,new T.Vector3().setFromMatrixPosition(part.matrix));
    }
  }

  finish(group:T.Group):void {
    if (!this.blocks.size) return;
    const grid=Math.ceil(Math.sqrt(this.materials.length)), cell=256;
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=grid*cell;
    const ctx=canvas.getContext('2d')!;
    this.materials.forEach((mat,i)=>{
      const x=i%grid*cell,y=Math.floor(i/grid)*cell;
      ctx.fillStyle=mat.color.getStyle();ctx.fillRect(x,y,cell,cell);
      const map=mat.map;
      if (map?.image) {
        const img=map.image as HTMLCanvasElement;
        // The atlas must bake the same UV crop used up close, including the buried shop skirt.
        const imageHeight=cell/map.repeat.y;
        const top=y+(map.repeat.y+map.offset.y-1)*imageHeight;
        ctx.save();ctx.beginPath();ctx.rect(x,y,cell,cell);ctx.clip();
        ctx.drawImage(img,x,top,cell,imageHeight);
        if(top>y) ctx.drawImage(img,0,0,img.width,1,x,y,cell,top-y);
        if(top+imageHeight<y+cell) ctx.drawImage(img,0,img.height-1,img.width,1,x,top+imageHeight,cell,y+cell-top-imageHeight);
        ctx.restore();
      }
    });
    const atlas=new T.CanvasTexture(canvas);
    atlas.colorSpace=T.SRGBColorSpace;atlas.anisotropy=4;
    const material=new T.MeshStandardMaterial({map:atlas,roughness:.81});
    material.onBeforeCompile=shader=>{
      shader.vertexShader='attribute vec2 atlasTile;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
        vMapUv=(atlasTile+clamp(vMapUv,.009,.991))/${grid.toFixed(1)};`);
    };
    for(const [key,b] of this.blocks) {
      const geometry=new T.BoxGeometry();
      const tiles=new Float32Array(b.panels.length*2);
      const far=b.far=new T.InstancedMesh(geometry,material,b.panels.length);
      far.name='Fachadas lejanas/'+key;far.visible=false;far.receiveShadow=true;
      far.instanceMatrix.setUsage(T.DynamicDrawUsage);
      b.panels.forEach(({part,tile},i)=>{
        tiles[i*2]=tile%grid;tiles[i*2+1]=grid-1-Math.floor(tile/grid);
        far.setMatrixAt(i,part.matrix);this.slots.set(part.id,{batch:far,slot:i});
      });
      geometry.setAttribute('atlasTile',new T.InstancedBufferAttribute(tiles,2));
      far.computeBoundingSphere();group.add(far);
      b.panels.length=0;
    }
  }

  setPanel(id:string,matrix:T.Matrix4):void {
    const slot=this.slots.get(id);
    if(slot){slot.batch.setMatrixAt(slot.slot,matrix);slot.batch.instanceMatrix.needsUpdate=true;}
  }

  panelStatus(id:string):{active:boolean;drawn:boolean} | undefined {
    const panel=this.slots.get(id);
    if(!panel) return;
    const matrix=new T.Matrix4();
    panel.batch.getMatrixAt(panel.slot,matrix);
    return {active:panel.batch.visible,drawn:panel.batch.visible && matrix.determinant()>.001};
  }

  stream(region:RegionId,loaded:boolean):void {
    for(const b of this.blocks.values()) if (b.region===region && b.far) {
      b.far.visible=loaded && !b.detailed;
      for(const m of b.near) m.visible=loaded && b.detailed;
    }
    this.nextUpdate=0;
  }

  update(dt:number,position:T.Vector3,loaded:Set<RegionId>):void {
    this.nextUpdate-=dt;
    if(this.nextUpdate>0 && this.camera.distanceToSquared(position)<25**2) return;
    this.camera.copy(position);this.nextUpdate=.15;
    for(const b of this.blocks.values()) {
      if(!loaded.has(b.region) || !b.far) continue;
      const range=b.detailed?106:91;
      let close=false;
      for(const center of b.homes.values()) if(center.distanceToSquared(position)<range*range) {close=true;break;}
      if(close===b.detailed) continue;
      b.detailed=close;b.far.visible=!close;
      for(const m of b.near) m.visible=close;
    }
  }
}
