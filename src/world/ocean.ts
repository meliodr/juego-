import * as THREE from 'three';
import {
  getPlanetElevation,
  PLANET_RADIUS,
  SEA_LEVEL,
  TERRAIN_HEIGHT_SEGMENTS,
  TERRAIN_WIDTH_SEGMENTS,
} from './planet';

export interface OceanUniforms {
  [name: string]: THREE.IUniform;
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uCameraPos: { value: THREE.Vector3 };
}

// A small land margin lets the surf die at the shoreline without exposing mesh seams.
const COAST_MARGIN_M = 0.19;

export function buildSphericalOcean(uniforms: OceanUniforms): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(
    PLANET_RADIUS + SEA_LEVEL,
    TERRAIN_WIDTH_SEGMENTS,
    TERRAIN_HEIGHT_SEGMENTS,
  );
  const positions = geometry.attributes.position;
  const direction = new THREE.Vector3();
  const depths = new Float32Array(positions.count);
  for (let i = 0; i < positions.count; i++) {
    direction.fromBufferAttribute(positions, i).normalize();
    depths[i] = SEA_LEVEL - getPlanetElevation(direction);
  }
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

  // Use the same angular mesh as the terrain and remove faces the shader would always discard.
  const surfaceIndex = geometry.getIndex()!;
  const oceanTriangles: number[] = [];
  for (let i = 0; i < surfaceIndex.count; i += 3) {
    const a = surfaceIndex.getX(i), b = surfaceIndex.getX(i + 1), c = surfaceIndex.getX(i + 2);
    if (Math.max(depths[a], depths[b], depths[c]) >= -COAST_MARGIN_M) oceanTriangles.push(a, b, c);
  }
  geometry.setIndex(oceanTriangles);

  const material = new THREE.ShaderMaterial({
    name: 'Ocean with depth attenuation',
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms },
    fog: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float aDepth;
      uniform float uTime;
      varying vec3 vOceanPosition;
      varying float vDepth;
      #include <fog_pars_vertex>

      void main() {
        float swell = sin(dot(position, vec3(.071, .048, .032)) - uTime * 1.02) * .13
                    + sin(dot(position, vec3(-.046, .027, .065)) - uTime * .73) * .10;
        vec3 displaced = position + normalize(position) * swell * smoothstep(.15, 6.0, aDepth);
        vec4 world = modelMatrix * vec4(displaced, 1.0);
        vOceanPosition = world.xyz;
        vDepth = aDepth;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uCameraPos;
      varying vec3 vOceanPosition;
      varying float vDepth;
      #include <fog_pars_fragment>

      float waveSlope(vec3 p, vec3 direction, float speed) {
        float phase = dot(p, direction) - uTime * speed;
        float filterWeight = 1.0 - smoothstep(.36, 2.4, fwidth(phase));
        return cos(phase) * filterWeight;
      }

      void main() {
        if (vDepth < -${COAST_MARGIN_M.toFixed(2)}) discard;
        vec3 up = normalize(vOceanPosition);
        vec3 V = normalize(uCameraPos - vOceanPosition);
        vec3 L = normalize(uSunDir);
        float viewDistance = distance(uCameraPos, vOceanPosition);
        float day = smoothstep(-.13, .24, dot(up, L));
        float warmHorizon = (1.0 - smoothstep(.03, .40, abs(dot(up, L))))
                          * smoothstep(-.25, -.035, dot(up, L));

        // Swells carry the silhouette. Finer crossing waves only perturb the normal.
        vec3 swellA = vec3(.071, .048, .032);
        vec3 swellB = vec3(-.046, .027, .065);
        vec3 chopA = vec3(.95, -.29, .67);
        vec3 chopB = vec3(-.67, .77, 1.77);
        vec3 chopC = vec3(.38, .99, -.94);
        float detail = 1.0 - smoothstep(38.0, 165.0, viewDistance);
        vec3 broadDrift = sin(vOceanPosition.yzx * vec3(.026, .041, .037) + uTime * .18);
        vec3 swellPosition = vOceanPosition + 17.0 * broadDrift;
        vec3 slope = swellA * waveSlope(swellPosition, swellA, 1.02) * .29
                   + swellB * waveSlope(swellPosition, swellB, .73) * .25;
        if (detail > 0.0) {
          // Groups of waves turn and fade so highlights do not form a periodic grid.
          vec3 drift = sin(vOceanPosition.yzx * vec3(.071, .109, .063) + uTime * .24);
          vec3 choppyPosition = vOceanPosition + 4.4 * drift;
          float breeze = .55 + .45 * sin(dot(vOceanPosition, vec3(.096, .035, -.078)) + uTime * .19);
          slope += (chopA * waveSlope(choppyPosition, chopA, 1.83) * .033
                 + chopB * waveSlope(choppyPosition, chopB, 2.36) * .024
                 + chopC * waveSlope(choppyPosition, chopC, 1.47) * .022) * detail * (.32 + .68 * breeze);
        }
        slope -= up * dot(up, slope);
        vec3 normal = normalize(up - slope);
        if (!gl_FrontFacing) {
          if (length(uCameraPos) > ${(PLANET_RADIUS + SEA_LEVEL + .24).toFixed(2)}) discard;
          float incidence = max(0.,dot(-V,normal));
          float windowLight = smoothstep(.62,.71,incidence);
          float sunDisc = pow(max(0.,dot(normalize(-V + slope*.45), L)), 76.);
          vec3 ceiling = mix(vec3(.008,.12,.14),vec3(.33,.69,.79),windowLight);
          ceiling += vec3(.86,.81,.48) * sunDisc * windowLight;
          gl_FragColor = vec4(ceiling * mix(.10,1.,day),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
          return;
        }

        // Average unresolved wave normals at distance and at grazing incidence.
        // Otherwise steep Fresnel changes resolve the crossed swell into bands.
        float facingWater = clamp(dot(up, V), 0.0, 1.0);
        float opticsDetail = .09 + .55 * detail * smoothstep(.13, .57, facingWater);
        vec3 reflectedNormal = normalize(mix(up, normal, opticsDetail));
        float cosine = clamp(dot(reflectedNormal, V), 0.0, 1.0);
        float fresnel = .0204 + .9796 * pow(1.0 - cosine, 5.0);
        vec3 reflected = reflect(-V, reflectedNormal);
        float reflectedElevation = max(dot(reflected, up), 0.0);
        vec3 horizon = mix(vec3(.040, .066, .12), vec3(.43, .64, .78), day);
        vec3 zenith = mix(vec3(.007, .017, .044), vec3(.11, .31, .57), day);
        horizon = mix(horizon, vec3(.65, .37, .22), warmHorizon * .53);
        vec3 sky = mix(horizon, zenith, smoothstep(0.0, .72, reflectedElevation));

        // Snell's cosine bounds the optical path at grazing angles. The real terrain
        // renders behind the translucent ocean, so shallow water reveals the actual bed.
        float refractedCosine = sqrt(1.0 - (1.0 - cosine * cosine) / 1.7689);
        float pathLength = max(vDepth, 0.0) / refractedCosine;
        float absorption = 1.0 - exp(-pathLength * .235);
        vec3 lagoon = mix(vec3(.009, .058, .087), vec3(.054, .45, .44), day);
        vec3 offshore = mix(vec3(.004, .014, .031), vec3(.012, .12, .26), day);
        vec3 waterColor = mix(lagoon, offshore, smoothstep(1.5, 24.0, pathLength));
        float opacity = fresnel + (1.0 - fresnel) * absorption;
        vec3 radiance = fresnel * sky + (1.0 - fresnel) * absorption * waterColor;

        // Broad dusk gleam and small bounded sun glints; no screen-space reflection pass.
        vec3 halfVector = normalize(L + V);
        float facingSun = smoothstep(-.05, .12, dot(up, L));
        float sunSheet = pow(max(dot(up, halfVector), 0.0), 34.0) * .37;
        float fineGlint = pow(max(dot(normal, halfVector), 0.0), 73.0) * .075 * detail;
        float shine = (sunSheet + fineGlint) * facingSun;
        vec3 sunTint = mix(vec3(1.0, .55, .25), vec3(1.0, .92, .72), day);
        radiance += sunTint * shine;
        opacity = max(opacity, min(.72, shine * .92));

        // Patchy wash along the shoals. Crossed world-space waves break up depth contours.
        float shoreBand = smoothstep(-.08, .11, vDepth) * (1.0 - smoothstep(.20, .94, vDepth));
        float foam = 0.0;
        if (shoreBand > 0.0) {
          float wash = sin(dot(vOceanPosition, vec3(.22, -.12, .29)) - uTime * 1.9);
          float breakup = sin(dot(vOceanPosition, vec3(-.71, .51, .25)) - uTime * .8);
          float lace = waveSlope(vOceanPosition, vec3(1.7, 2.2, 3.1), 1.23);
          foam = shoreBand * smoothstep(.10, .84, wash * .51 + breakup * .35 + lace * .14) * .53;
          foam *= 1.0 - smoothstep(160.0, 540.0, viewDistance);
        }
        vec3 foamColor = mix(vec3(.20, .27, .34), vec3(.77, .89, .88), day);
        radiance = mix(radiance, foamColor, foam);
        opacity = mix(opacity, .95, foam);

        float wet = smoothstep(-.15, .32, vDepth);
        gl_FragColor = vec4(radiance / max(opacity, .001), opacity * wet);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });

  const ocean = new THREE.Mesh(geometry, material);
  ocean.name = 'Spherical ocean';
  ocean.renderOrder = 2;
  return ocean;
}
