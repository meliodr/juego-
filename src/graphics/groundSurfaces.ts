import * as T from 'three';

/** Independent layers keep each surface seamless throughout the mip chain. */
export function groundSurfaces() {
  const uniforms = {uGroundSamples:{value:null as T.DataArrayTexture|null}, uGroundReady:{value:0}};
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') return uniforms;
  const image = new Image();
  image.onload = () => {
    const size=image.naturalWidth/2, canvas=document.createElement('canvas');
    canvas.width=canvas.height=size;
    const con=canvas.getContext('2d',{willReadFrequently:true});
    if (!con) return;
    const data=new Uint8Array(4*size*size*4);
    for(let layer=0;layer<4;layer++){
      con.drawImage(image,(layer%2)*size,Math.floor(layer/2)*size,size,size,0,0,size,size);
      const pixels=con.getImageData(0,0,size,size).data, start=layer*size*size*4;
      data.set(pixels,start);
      for(let i=0;i<pixels.length;i+=4) data[start+i+3]=.28*pixels[i]+.57*pixels[i+1]+.15*pixels[i+2];
    }
    const tex=new T.DataArrayTexture(data,size,size,4);
    tex.colorSpace=T.SRGBColorSpace; tex.wrapS=tex.wrapT=T.RepeatWrapping;
    tex.magFilter=T.LinearFilter; tex.minFilter=T.LinearMipmapLinearFilter;
    tex.generateMipmaps=true; tex.anisotropy=4; tex.needsUpdate=true;
    uniforms.uGroundSamples.value=tex; uniforms.uGroundReady.value=1;
  };
  image.src='./assets/terreno/sustratos.webp';
  return uniforms;
}

export const groundShader = `
  uniform highp sampler2DArray uGroundSamples;
  uniform float uGroundReady;
  vec4 groundLayer(vec3 p, vec3 up, float layer) {
    vec3 weights=abs(up); weights*=weights; weights*=weights; weights*=weights;
    weights=max(weights-.025,vec3(0.)); weights/=dot(weights,vec3(1.));
    vec4 texel=vec4(0.);
    if (weights.x>0.) texel+=weights.x*texture(uGroundSamples,vec3(p.zy,layer));
    if (weights.y>0.) texel+=weights.y*texture(uGroundSamples,vec3(p.xz,layer));
    if (weights.z>0.) texel+=weights.z*texture(uGroundSamples,vec3(p.xy,layer));
    return texel;
  }
`;

export const groundColor = `
  float groundHeight=0.;
  if (uGroundReady>.5 && detailFade>.003 && elevation>-.6) {
    vec3 skyward=normalize(vTerrainWorld), p=vTerrainWorld*.53;
    p+=vec3(.16*sin(p.y*.51+p.z*.21),.18*cos(p.x*.22),.14*sin(p.x*.32));
    float grass=smoothstep(1.8,6.4,elevation);
    float moisture=sin(skyward.x*6.+skyward.z*4.)*cos(skyward.y*5.-skyward.z*3.);
    float barren=smoothstep(-.15,.57,-moisture)*.58+vStoneCover*.79;
    float stony=smoothstep(.36,.67,barren+meadow*.12+broad*.07);
    float soil=smoothstep(.04,.53,-meadow*.36-broad*.27+moisture*.24);
    vec4 natural=groundLayer(p,skyward,0.);
    if (soil>.01) natural=mix(natural,groundLayer(p,skyward,1.),soil*.94);
    if (stony>.01) natural=mix(natural,groundLayer(p,skyward,2.),stony);
    if (grass<.995) natural=mix(groundLayer(p,skyward,3.),natural,grass);
    float frost=smoothstep(.72,.94,abs(skyward.y))*smoothstep(8.,29.,elevation);
    float strength=detailFade*(1.-max(frost,smoothstep(108.,153.,elevation)))*smoothstep(-.6,1.2,elevation);
    diffuseColor.rgb=mix(diffuseColor.rgb,natural.rgb*(.87+.11*meadow),strength*.78);
    groundHeight=natural.a*strength*mix(.055,.026,1.-grass);
  }
`;

export const groundNormal = `
  vec3 groundDx=dFdx(-vViewPosition), groundDy=dFdy(-vViewPosition);
  vec3 across=cross(groundDy,normal), along=cross(normal,groundDx);
  float area=dot(groundDx,across);
  normal=normalize(abs(area)*normal-sign(area)*(dFdx(groundHeight)*across+dFdy(groundHeight)*along)+normal*1e-10);
`;
