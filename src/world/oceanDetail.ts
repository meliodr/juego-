import * as T from 'three';
import { PLANET_RADIUS, SEA_LEVEL, TERRAIN_WIDTH_SEGMENTS as W, TERRAIN_HEIGHT_SEGMENTS as H } from './planet';
import type { OceanUniforms } from './ocean';

// Refine five existing sea cells around the camera. The border uses the coarse hull's
// actual chords, so the silhouette does not open as the detail patch moves or crosses the date line.
const divisions = 12, cells = 5, steps = divisions*cells, stride = steps + 1;
const grid = new T.Vector3(), coarse = new T.Vector3();
export class OceanDetail {
  readonly mesh: T.Mesh<T.BufferGeometry,T.ShaderMaterial>;
  private x = -1;
  private y = -1;
  private wet = false;
  private readonly pos = new T.BufferAttribute(new Float32Array(stride*stride*3),3);
  private readonly depths = new T.BufferAttribute(new Float32Array(stride*stride),1);
  private readonly uv = new T.BufferAttribute(new Float32Array(stride*stride*2),2);
  constructor(private readonly base: T.Mesh, private readonly uniforms: OceanUniforms) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position',this.pos);
    geometry.setAttribute('aDepth',this.depths);
    geometry.setAttribute('uv',this.uv);
    const indices:number[] = [];
    for(let j=0;j<steps;j++)for(let i=0;i<steps;i++) {
      const b=j*stride+i,a=b+1,c=b+stride,d=c+1;
      indices.push(a,b,d,b,c,d);
    }
    geometry.setIndex(indices);
    const source=base.material as T.ShaderMaterial;
    const material=new T.ShaderMaterial({
      ...{vertexShader:source.vertexShader,fragmentShader:source.fragmentShader,uniforms:source.uniforms},
      defines:{LOCAL_SEA:1},fog:true,side:T.DoubleSide,forceSinglePass:true,transparent:true,depthWrite:false,
    });
    this.mesh=new T.Mesh(geometry,material);
    this.mesh.name='Olas locales';
    this.mesh.renderOrder=base.renderOrder;
    this.mesh.frustumCulled=false;
    this.mesh.visible=false;
  }
  update(camera:T.Vector3,enabled:boolean):void {
    const radius=camera.length();
    if(!enabled || Math.abs(radius-PLANET_RADIUS-SEA_LEVEL)>85 || Math.abs(camera.y/radius)>.996) {
      this.mesh.visible=false;this.uniforms.uPatchActive.value=0;return;
    }
    const x=Math.floor(T.MathUtils.euclideanModulo(Math.atan2(camera.z,-camera.x),2*Math.PI)*W/(2*Math.PI));
    const y=T.MathUtils.clamp(Math.floor(Math.acos(camera.y/radius)*H/Math.PI),2,H-3);
    if(x!==this.x || y!==this.y) {
      this.x=x;this.y=y;
      const source=this.base.geometry.attributes.position, depth=this.base.geometry.attributes.aDepth;
      const startX=x-2,startY=y-2;
      this.wet=false;
      // Reject distant inland patches without populating or uploading the fine grid.
      for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++)
        if(depth.getX((startY+j)*(W+1)+T.MathUtils.euclideanModulo(startX+i,W))>-.19)this.wet=true;
      if(this.wet)for(let j=0;j<stride;j++)for(let i=0;i<stride;i++) {
        const gx=i/divisions,gy=j/divisions;
        const ix=Math.min(cells-1,Math.floor(gx)),iy=Math.min(cells-1,Math.floor(gy));
        const sx=gx-ix,sy=gy-iy;
        const b=(startY+iy)*(W+1)+T.MathUtils.euclideanModulo(startX+ix,W),d=b+W+2;
        const mid=sx>=sy?b+1:b+W+1;
        const wb=1-Math.max(sx,sy),wm=Math.abs(sx-sy),wd=Math.min(sx,sy);
        grid.fromBufferAttribute(source,b).multiplyScalar(wb);
        grid.addScaledVector(coarse.fromBufferAttribute(source,mid),wm).addScaledVector(coarse.fromBufferAttribute(source,d),wd);
        const distanceToEdge=Math.min(gx,gy,cells-gx,cells-gy);
        grid.lerp(coarse.copy(grid).setLength(PLANET_RADIUS+SEA_LEVEL),T.MathUtils.smoothstep(distanceToEdge,0,.75));
        const k=j*stride+i;
        this.pos.setXYZ(k,grid.x,grid.y,grid.z);
        this.depths.setX(k,depth.getX(b)*wb+depth.getX(mid)*wm+depth.getX(d)*wd);
        this.uv.setXY(k,(startX+gx)/W,1-(startY+gy)/H);
      }
      if(this.wet)this.pos.needsUpdate=this.depths.needsUpdate=this.uv.needsUpdate=true;
    }
    this.mesh.visible=this.wet;
    this.uniforms.uPatchActive.value=Number(this.wet);
    this.uniforms.uPatchCenter.value.set(x+.5,y+.5);
  }
}
