import type { ShaderMaterialParameters, Vector3 } from 'three';
import { calderaUp,calderaEast,calderaNorth,volcanicHeat } from './volcanicRelief';
import { PLANET_RADIUS } from './planet';

const vec=(v:Vector3)=>'vec3('+v.toArray().map(n=>n.toFixed(8)).join(',')+')';
export function applyVolcanoTerrain(shader:Pick<Required<ShaderMaterialParameters>,'fragmentShader'|'uniforms'>):void {
  shader.uniforms.uVolcanicHeat=volcanicHeat;
  shader.fragmentShader='uniform float uVolcanicHeat;\n'+shader.fragmentShader;
  shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
    vec3 volcanoDir=normalize(vTerrainWorld);
    if(dot(volcanoDir,${vec(calderaUp)})>.985) {
      vec2 p=vec2(dot(volcanoDir,${vec(calderaEast)}),dot(volcanoDir,${vec(calderaNorth)}))*${PLANET_RADIUS.toFixed(1)};
      float distM=length(p);
      if(distM<281.) {
        float noise=texture2D(uTerrainGrain,p*.031).r;
        float rough=texture2D(uTerrainGrain,p*.114+noise*.067).r;
        float basalt=(1.-smoothstep(168.,281.,distM+noise*18.));
        vec3 rock=mix(vec3(.039,.029,.029),vec3(.116,.085,.072),smoothstep(.24,.76,noise*.65+rough*.35));
        diffuseColor.rgb=mix(diffuseColor.rgb,rock,basalt*.96);
        float angle=atan(p.y,p.x);
        float pool=1.-smoothstep(14.,18.,distM+noise*3.-uVolcanicHeat*2.);
        vec2 drift=p*.052+vec2(.013,-.018)*uTideTime;
        vec2 crust=texture2D(uTerrainGrain,drift+rough*.068).rg;
        float jet=abs(p.y+(.48*p.x)-7.*sin(p.x*.086)-7.*sin(p.x*.029));
        float channel=(1.-smoothstep(1.1,3.9,jet+noise*.9))*smoothstep(8.,25.,p.x)
          *(1.-smoothstep(92.,133.+uVolcanicHeat*74.,p.x))*(.16+.84*uVolcanicHeat);
        float molten=max(pool*(.25+crust.g*.82+smoothstep(.52,.82,crust.r)*.38),channel);
        totalEmissiveRadiance+=mix(vec3(.95,.048,.003),vec3(2.8,.66,.033),crust.g)*molten*(.51+.77*uVolcanicHeat);
      }
    }`);
}
