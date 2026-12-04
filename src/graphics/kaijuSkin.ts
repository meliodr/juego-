import * as T from 'three';
import type { KaijuSpecies } from './colossusForms';

const filenames: Record<KaijuSpecies,string> = {
  saurio:'central', nacar:'nacar', quebrantacumbres:'forja', dorsal:'escarcha',
};

/** Converts the ridges in a painted skin tile to a tangent-space normal map. */
function surfaceRelief(image: HTMLImageElement) {
  const size=384, canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.drawImage(image,0,0,size,size);
  const source=ctx.getImageData(0,0,size,size).data, heights=new Float32Array(size*size);
  let sum=0;
  for(let i=0;i<heights.length;i++){
    const j=i*4, value=(.2126*source[j]+.7152*source[j+1]+.0722*source[j+2])/255;
    heights[i]=value;
    sum+=value<=.04045 ? value/12.92 : ((value+.055)/1.055)**2.4;
  }
  const normalBytes=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const i=y*size+x;
    const dx=(heights[y*size+(x+1)%size]-heights[y*size+(x+size-1)%size])*4.5;
    const dy=(heights[((y+1)%size)*size+x]-heights[((y+size-1)%size)*size+x])*4.5;
    const scale=127.5/Math.hypot(dx,dy,1);
    const j=i*4;
    normalBytes[j]=127.5-dx*scale;normalBytes[j+1]=127.5+dy*scale;
    normalBytes[j+2]=127.5+scale;normalBytes[j+3]=255;
  }
  const normal=new T.DataTexture(normalBytes,size,size);
  normal.flipY=true;normal.generateMipmaps=true;normal.minFilter=T.LinearMipmapLinearFilter;
  normal.magFilter=T.LinearFilter;normal.needsUpdate=true;
  return {normal,mean:Math.max(.035,sum/heights.length)};
}

function growthLayers(material:T.MeshStandardMaterial,belly:boolean,textures:T.Texture[]) {
  const width=128,height=256,data=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const u=x/width*Math.PI*2,v=y/(height-1);
    const noise=Math.sin(x*127.1+y*311.7)*43758.545;
    const fold=v*(belly?13:21)+.17*Math.cos(u)+.05*Math.sin(3*u+v*8);
    const valley=Math.exp(-((fold-Math.round(fold))**2)/(belly?.015:.005));
    const fibres=.5+.5*Math.sin(39*u+1.9*Math.sin(3*u+2*v)+.3*Math.sin(27*v));
    const depth=belly? .84-.21*valley+.045*fibres : .63+.31*Math.sqrt(v)-(.15-.10*v)*valley+.045*fibres;
    const shade=255*depth+8*(noise-Math.floor(noise));
    const j=(y*width+x)*4;
    data[j]=data[j+1]=data[j+2]=shade;data[j+3]=255;
  }
  const texture=new T.DataTexture(data,width,height);
  texture.wrapS=T.RepeatWrapping;texture.generateMipmaps=true;texture.minFilter=T.LinearMipmapLinearFilter;
  texture.magFilter=T.LinearFilter;texture.needsUpdate=true;
  material.map=material.bumpMap=texture;material.bumpScale=belly?.16:.10;material.roughness=belly?.72:.53;
  textures.push(texture);
}

export function dressKaiju(species: KaijuSpecies, skin: T.MeshStandardMaterial, plate: T.MeshStandardMaterial,
  dark: T.MeshStandardMaterial, under:T.MeshStandardMaterial, edge:T.MeshStandardMaterial, textures: T.Texture[]) {
  growthLayers(under,true,textures);
  growthLayers(edge,false,textures);
  const finishes=[skin,plate,dark];
  const imageReady={value:0}, imageMean={value:.25};
  for(const material of finishes){
    material.onBeforeCompile = shader => {
      shader.uniforms.kaijuImageReady=imageReady;shader.uniforms.kaijuImageMean=imageMean;
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vHidePosition;')
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvHidePosition=position;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
        '#include <common>\nvarying vec3 vHidePosition;\nuniform float kaijuImageReady;\nuniform float kaijuImageMean;')
        .replace('#include <map_fragment>',`#ifdef USE_MAP
          vec3 paint=texture2D(map,vMapUv).rgb;
          float luminance=dot(paint,vec3(.2126,.7152,.0722));
          vec3 chroma=clamp((paint+.035)/(luminance+.035),vec3(.66),vec3(1.48));
          float relief=clamp(pow((luminance+.015)/(kaijuImageMean+.015),.70),.37,1.70);
          vec3 p=vHidePosition;
          float veil=sin(p.y*1.22+p.z*.44)+.60*sin(p.z*1.9+p.x*.46);
          float band=.86+.14*smoothstep(-.48,.70,sin(1.80*p.y-.72*p.z+veil));
          diffuseColor.rgb*=mix(paint,relief*mix(vec3(1.),chroma,.58),kaijuImageReady)*band;
        #endif`);
    };
  }

  let released=false;
  if(typeof window!=='undefined' && typeof Image!=='undefined') {
    // The body is already visible with the procedural grain while the image decodes.
    new T.TextureLoader().load('./assets/kaijus/'+filenames[species]+'.webp', albedo=>{
      if(released){albedo.dispose();return;}
      const {normal,mean}=surfaceRelief(albedo.image);
      const repeats=species==='quebrantacumbres' ? 2.45 : species==='nacar' ? 2.7 : 3.05;
      for(const tex of [albedo,normal]){
        tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.repeat.set(repeats,repeats*.62);tex.anisotropy=4;
      }
      albedo.colorSpace=T.SRGBColorSpace; albedo.name='Piel · '+filenames[species];
      normal.name='Relieve · '+filenames[species];
      textures.push(albedo,normal);imageMean.value=mean;imageReady.value=1;
      for(const m of finishes) {
        m.map=albedo;m.bumpMap=null;m.normalMap=normal;m.normalScale.setScalar(m===plate?.72:.54);
        m.needsUpdate=true;
      }
    },undefined,()=>{ /* The procedural surface remains available offline. */ });
  }
  return ()=>{released=true;};
}
