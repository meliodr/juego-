import * as T from 'three';
import type { Crater } from '../world/terrainDamage';

let mineralTexture: T.DataTexture | undefined;

/** Tileable breccia. Channels store mineral tone, joints and relief for all excavations. */
export function makeExcavationStone(): T.DataTexture {
  if (mineralTexture) return mineralTexture;
  const size = 192, cells = 10, data = new Uint8Array(size * size * 4);
  let seed = 94127;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const sites = Array.from({ length: cells * cells }, () => ({ x: 0.12 + 0.76 * random(), y: 0.12 + 0.76 * random(), tone: random() }));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = x / size * cells + 0.13 * Math.sin(y / size * Math.PI * 12) + 0.04 * Math.cos(x / size * Math.PI * 16);
    const py = y / size * cells + 0.13 * Math.sin(x / size * Math.PI * 8) + 0.05 * Math.sin(y / size * Math.PI * 16);
    const ix = Math.floor(px), iy = Math.floor(py);
    let first = 5, second = 5, tone = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cy = iy + j;
      const cell = sites[((cy + cells) % cells) * cells + (cx + cells) % cells];
      const dx = px - cx - cell.x, dy = py - cy - cell.y;
      const distance = dx * dx + dy * dy;
      if (distance < first) { second = first; first = distance; tone = cell.tone; }
      else if (distance < second) second = distance;
    }
    const joint = 1 - T.MathUtils.smoothstep(Math.sqrt(second) - Math.sqrt(first), 0.009, 0.125);
    const grain = random(), fleck = grain > 0.985 ? 0.21 : 0;
    const offset = 4 * (y * size + x);
    data[offset] = Math.min(255, 255 * (0.20 + tone * 0.47 + grain * 0.21 + fleck));
    data[offset + 1] = 255 * joint;
    data[offset + 2] = 255 * (0.24 + 0.36 * tone + 0.16 * grain + 0.19 * (1 - joint));
    data[offset + 3] = 255;
  }
  const texture = new T.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.minFilter = T.LinearMipmapLinearFilter; texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = true; texture.needsUpdate = true;
  mineralTexture = texture;
  return texture;
}

export function shadeExcavation(material: T.MeshStandardMaterial, stone: T.Texture, crater: Crater | null): void {
  material.customProgramCacheKey = () => 'excavation-rock-2';
  material.onBeforeCompile = shader => {
    shader.uniforms.uExcavationStone = { value: stone };
    shader.uniforms.uPit = { value: new T.Vector4(crater?.center.x, crater?.center.y, crater?.center.z, crater?.radius ?? 0) };
    shader.uniforms.uPitEast = { value: crater?.east ?? new T.Vector3() };
    shader.uniforms.uPitPhase = { value: crater?.phase ?? 0 };
    shader.fragmentShader = 'uniform float uPitPhase;\n' + shader.fragmentShader;
    shader.uniforms.uPitNorth = { value: crater?.north ?? new T.Vector3() };
    shader.fragmentShader = 'uniform sampler2D uExcavationStone;\nuniform vec4 uPit;\nuniform vec3 uPitEast, uPitNorth;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec3 axisWeight = abs(normalize(cross(dFdx(vCutWorld), dFdy(vCutWorld))));
      axisWeight *= axisWeight * axisWeight;
      axisWeight /= max(.0001, dot(axisWeight, vec3(1.)));
      vec3 p = vCutWorld*.174;
      vec3 grain = texture2D(uExcavationStone, p.zy).rgb*axisWeight.x
        + texture2D(uExcavationStone, p.xz+vec2(.42,.18)).rgb*axisWeight.y
        + texture2D(uExcavationStone, p.xy+vec2(.09,.57)).rgb*axisWeight.z;
      float strata = sin(length(vCutWorld)*3.24 + dot(vCutWorld,vec3(.21,.38,-.08)) + grain.b*2.6
        + .74*sin(dot(vCutWorld,vec3(.31,-.24,.09))));
      float lamina = smoothstep(.79,.99,strata);
      float fissure = 0.;
      float exposed = 1.;
      if (uPit.w > 0.) {
        vec3 offset = vCutWorld-uPit.xyz;
        vec2 local = vec2(dot(offset,uPitEast),dot(offset,uPitNorth))/uPit.w;
        float d = length(local);
        float a = atan(local.y,local.x) + uPitPhase;
        float edge = 1. + .068*sin(3.*a+.84) + .051*sin(5.*a-.8) + .024*cos(9.*a+.23);
        float radius = d/edge;
        exposed = 1.-smoothstep(.72,.98,radius);
        if (radius > .855) {
          vec3 cell = floor(vCutWorld*14.);
          float fleck = fract(sin(dot(mod(cell,317.),vec3(13.713,63.37,47.121)))*43758.5);
          float coverage = smoothstep(.855,.997,radius);
          if (.76*fleck+.24*grain.r < coverage) discard;
        }
        float warped = a*4. + .92*sin(a*3.+.9) + .24*sin(d*13.-a*2.) + .6*(grain.r-.5);
        float width = max(.008, .026*(1.-d*.57));
        fissure = (1.-smoothstep(width,width+fwidth(warped)+.023,abs(sin(warped))))
          * smoothstep(.10,.30,d) * (1.-smoothstep(.79,1.00,d));
        diffuseColor.rgb *= mix(vec3(.72,.66,.60), vec3(1.), smoothstep(.16,.62,d));
      }
      float mineral = .76 + .53*grain.r + .15*lamina;
      diffuseColor.rgb *= mix(1.,mineral * (1.-grain.g*.40) * (1.-.65*fissure),exposed);
      diffuseColor.rgb += vec3(.045,.036,.027)*lamina*(1.-grain.g)*exposed;
      float rockHeight = (grain.b - .51*grain.g - .19*lamina - .63*fissure)*exposed;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 dxRock = dFdx(-vViewPosition), dyRock = dFdy(-vViewPosition);
      vec3 gradX = cross(dyRock, normal), gradY = cross(normal, dxRock);
      float detRock = dot(dxRock,gradX);
      if (abs(detRock) > 1.e-10)
        normal = normalize(normal*abs(detRock) - .038*sign(detRock)*
          (gradX*dFdx(rockHeight) + gradY*dFdy(rockHeight)));
    `);
  };
}
