import * as THREE from 'three';
import { seaSwellGLSL, seaSlopeGLSL } from './seaWaves';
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
  uRipples: { value: THREE.Vector4[] };
  uWakeHeadings: { value: THREE.Vector4[] };
  uWakeActive: { value:number };
  uPatchActive: { value:number };
  uPatchCenter: { value:THREE.Vector2 };
  uCameraDepth: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uCameraPos: { value: THREE.Vector3 };
}

// A small land margin lets the surf die at the shoreline without exposing mesh seams.
const COAST_MARGIN_M = 0.19;

const patchGrid = `
      uniform float uPatchActive;
      uniform vec2 uPatchCenter;
      varying vec2 vSeaGrid;
      float patchEdge(vec2 grid) {
        vec2 delta=grid-uPatchCenter;
        delta.x-=floor(delta.x/${TERRAIN_WIDTH_SEGMENTS.toFixed(1)}+.5)*${TERRAIN_WIDTH_SEGMENTS.toFixed(1)};
        return max(abs(delta.x),abs(delta.y))-2.5;
      }`;

const wakeField = `
      uniform vec4 uRipples[12];
      uniform vec4 uWakeHeadings[12];
      uniform float uWakeActive;
      uniform float uSkimSpeed;
      // Return radial displacement, capillary roughness and breaking foam in a single bounded pass.
      vec3 disturbance(vec3 p, vec3 up) {
        vec3 outWave=vec3(0.);
        if(uWakeActive<.5)return outWave;
        for(int i=0;i<12;i++) {
          vec4 origin=uRipples[i],track=uWakeHeadings[i];
          float age=uTime-origin.w;
          if(age<0. || age>3.)continue;
          vec3 d=p-origin.xyz;
          if(dot(d,d)>730.)continue;
          d-=up*dot(d,up);
          float force=abs(track.w),life=(1.-age/3.)*force;
          bool flight=track.w<0.;
          vec3 heading=track.xyz;
          if(dot(heading,heading)<.15) {
            float radius=length(d),front=radius-(.36+age*(3.2+force*1.9));
            float ring=exp(-front*front/(.16+age*.12))*life;
            outWave.x=max(outWave.x,.48*ring);
            outWave.z=max(outWave.z,.88*ring);
            continue;
          }
          // Air pressure reaches the sea ahead of the flyer. Between samples
          // advect the bow, leaving an expanding pair of shoulders behind.
          if(flight)d-=heading*(2.6+force*2.5+min(age,.10)*uSkimSpeed);
          float back=-dot(d,heading);
          float beam=length(d+heading*back);
          float shoulder=flight?.62:.26;
          float flank=beam-(shoulder+max(0.,back)*.36+age*(flight?2.5:.78));
          float reach=flight?15.:4.8;
          float tail=smoothstep(-1.4,.4,back)*(1.-smoothstep(reach*.44,reach,back));
          float width=flight?.65:.16;
          float crest=exp(-flank*flank/(width*width+.16*age))*tail;
          float trough=exp(-beam*beam/(flight?2.8:.28))*tail;
          outWave.x=max(outWave.x,life*crest*(flight?.46:.105));
          outWave.y=min(outWave.y,-life*trough*(flight?.27:.055));
          outWave.z=max(outWave.z,life*crest*(flight?.91:.36));
        }
        return outWave;
      }`;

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

      ${patchGrid}
      ${wakeField}
      void main() {
        vSeaGrid=vec2(uv.x*${TERRAIN_WIDTH_SEGMENTS.toFixed(1)},(1.-uv.y)*${TERRAIN_HEIGHT_SEGMENTS.toFixed(1)});
        vec3 up=normalize(position);
        vec3 p=up*${(PLANET_RADIUS+SEA_LEVEL).toFixed(2)};
        float swell=${seaSwellGLSL};
        float edgeFade=mix(1.,smoothstep(0.,.75,abs(patchEdge(vSeaGrid))),uPatchActive);
        #ifdef LOCAL_SEA
          vec3 wake=disturbance(p,up);
          swell+=wake.x+wake.y;
        #endif
        vec3 displaced = position + up*swell*smoothstep(.15,6.,aDepth)*edgeFade;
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
      uniform float uCameraDepth;
      uniform sampler2D uCloudPanorama;
      uniform sampler2D uFoamGrain;
      uniform float uPanoramaReady;
      uniform float uSkyDetail;
      uniform vec3 uHeroPos;
      ${patchGrid}
      ${wakeField}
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

        #ifndef LOCAL_SEA
          if(uPatchActive>.5 && patchEdge(vSeaGrid)<0.)discard;
        #endif
        vec3 chopA=vec3(.95,-.29,.67),chopB=vec3(-.67,.77,1.77),chopC=vec3(.38,.99,-.94);
        float detail=1.-smoothstep(52.,210.,viewDistance);
        vec3 p=up*${(PLANET_RADIUS+SEA_LEVEL).toFixed(2)};
        vec3 slope=(${seaSlopeGLSL})*smoothstep(.15,6.,vDepth);
        if (detail > 0.0) {
          // Groups of waves turn and fade so highlights do not form a periodic grid.
          vec3 drift = sin(vOceanPosition.yzx * vec3(.071, .109, .063) + uTime * .24);
          vec3 choppyPosition = vOceanPosition + 4.4 * drift;
          float breeze = .55 + .45 * sin(dot(vOceanPosition, vec3(.096, .035, -.078)) + uTime * .19);
          slope += (chopA * waveSlope(choppyPosition, chopA, 1.83) * .033
                 + chopB * waveSlope(choppyPosition, chopB, 2.36) * .024
                 + chopC * waveSlope(choppyPosition, chopC, 1.47) * .022) * detail * (.32 + .68 * breeze);
        }
        float wakeFoam=0.;
        if(viewDistance<155. && uWakeActive>.5) {
          vec3 field=disturbance(vOceanPosition,up);
          // Screen derivatives of disturbance heights give the actual orientation of both wake flanks.
          vec3 dx=dFdx(vOceanPosition),dy=dFdy(vOceanPosition);
          vec3 r1=cross(dy,up),r2=cross(up,dx);
          float det=dot(dx,r1);
          float h=field.x+field.y;
          if(abs(det)>.000001)slope+=(r1*dFdx(h)+r2*dFdy(h))/det;
          if(field.z>.002) {
            // Two nonparallel, warped scales of the tileable grain break the foam into
            // bubbles, open cells and white crests without a periodic checkerboard.
            vec2 chart=abs(up.y)>.72?p.xz:(abs(up.x)>abs(up.z)?p.yz:p.xy);
            vec2 uv=chart*.19+vec2(sin(chart.y*.83+uTime*.6),cos(chart.x*.71-uTime*.4))*.045;
            vec2 large=texture2D(uFoamGrain,uv).rg;
            vec2 small=texture2D(uFoamGrain,mat2(.61,.79,-.79,.61)*uv*3.13+large.r*.061).rg;
            float breakup=smoothstep(.28,.70,.68*large.r+.32*small.r);
            float bubbles=max(large.g*.78,small.g*.48);
            wakeFoam=field.z*(.07+breakup*(.40+.53*bubbles));
          }
        }
        slope -= up * dot(up, slope);
        vec3 normal = normalize(up - slope);
        if (!gl_FrontFacing) {
          if (uCameraDepth <= 0.) discard;
          vec3 sight=-V;
          float incidence=max(0.,dot(sight,normal));
          float windowLight=smoothstep(.626,.686,incidence);
          vec3 ceiling=mix(vec3(.009,.058,.073),vec3(.16,.38,.43),windowLight);
          if(windowLight>.01 && day>.05) {
            vec3 aerial=refract(sight,-normal,1.333);
            float above=clamp(dot(aerial,up),0.,1.);
            if(uPanoramaReady>.5 && uSkyDetail>.5 && above>.04) {
              vec3 forward=L-up*dot(up,L);
              if(dot(forward,forward)<.00001)forward=cross(up,abs(up.y)<.8?vec3(0,1,0):vec3(1,0,0));
              forward=normalize(forward);
              float azimuth=atan(dot(aerial,cross(up,forward)),dot(aerial,forward));
              vec3 cloud=textureLod(uCloudPanorama,vec2(.600-azimuth/6.2831853,.5+asin(above)/3.14159265),2.4).rgb;
              ceiling=mix(ceiling,cloud*vec3(.51,.74,.76)+vec3(.018,.081,.089),windowLight*.72*day);
            }
            ceiling+=vec3(.73,.64,.35)*pow(max(0.,dot(aerial,L)),110.)*windowLight;
          }
          float shimmer=sin(dot(p,vec3(.64,-.35,.51))-.64*uTime)*sin(dot(p,vec3(-.42,.67,.33))+.83*uTime);
          ceiling*=.90+.10*shimmer+.45*dot(slope,normalize(vec3(.52,.71,.45)));
          gl_FragColor=vec4(mix(ceiling,vec3(.34,.52,.51),wakeFoam*.6)*mix(.12,1.,day),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
          return;
        }

        // Average unresolved wave normals at distance and at grazing incidence.
        // Otherwise steep Fresnel changes resolve the crossed swell into bands.
        float facingWater = clamp(dot(up, V), 0.0, 1.0);
        float opticsDetail = .55 + .44 * detail * smoothstep(.02, .45, facingWater);
        vec3 reflectedNormal=normalize(mix(up,normal,opticsDetail*mix(.19,1.,smoothstep(.005,.12,facingWater))));
        float cosine = clamp(dot(reflectedNormal, V), 0.0, 1.0);
        float fresnel = .0204 + .9796 * pow(1.0 - cosine, 5.0);
        vec3 reflected = reflect(-V, reflectedNormal);
        float reflectedElevation = max(dot(reflected, up), 0.0);
        vec3 horizon = mix(vec3(.040, .066, .12), vec3(.17,.29,.39), day);
        vec3 zenith = mix(vec3(.007, .017, .044), vec3(.085,.22,.39), day);
        horizon = mix(horizon, vec3(.65, .37, .22), warmHorizon * .53);
        vec3 sky = mix(horizon, zenith, smoothstep(0.0, .72, reflectedElevation));

        if(uSkyDetail>.5 && uPanoramaReady>.5 && reflectedElevation>.025 && day>.04) {
          vec3 front=L-up*dot(up,L);
          if(dot(front,front)<.00001)front=cross(up,abs(up.y)<.8?vec3(0,1,0):vec3(1,0,0));
          front=normalize(front);
          float angle=atan(dot(reflected,cross(up,front)),dot(reflected,front));
          vec2 uv=vec2(.600-angle/6.2831853,.5+asin(clamp(reflectedElevation,0.,1.))/3.14159265);
          vec3 photo=textureLod(uCloudPanorama,uv,mix(3.8,1.7,detail)).rgb;
          sky=mix(sky,photo*.58,smoothstep(.025,.18,reflectedElevation)*day*.8);
        }
        float refractedCosine=sqrt(1.-(1.-cosine*cosine)/1.7689);
        float pathLength=max(vDepth,0.)/refractedCosine;
        // Nearby submerged objects retain contrast. Model the first water path to the
        // swimmer, not the entire depth of the harbour beneath their shoulders.
        vec3 toHero=uHeroPos+up*.83-vOceanPosition;
        float along=dot(toHero,-V);
        float miss=length(toHero+V*along);
        float localPath=(1.-smoothstep(.6,1.8,miss))*smoothstep(-.5,.35,along);
        pathLength=mix(pathLength,min(pathLength,max(.15,along+.45)),localPath);
        float absorption=1.-exp(-pathLength*.115);
        vec3 lagoon=mix(vec3(.003,.027,.034),vec3(.013,.19,.18),day);
        vec3 offshore=mix(vec3(.003,.011,.025),vec3(.009,.059,.10),day);
        vec3 waterColor=mix(lagoon,offshore,smoothstep(1.,21.,pathLength));
        vec3 halfVector=normalize(L+V);
        float facingSun=smoothstep(-.05,.12,dot(up,L));
        float sparkle=pow(max(dot(normal,halfVector),0.),260.)*.29
                     + pow(max(dot(reflectedNormal,halfVector),0.),85.)*.037;
        vec3 sunTint=mix(vec3(.87,.41,.14),vec3(.94,.85,.61),day);
        float reflection=clamp(fresnel+sparkle*facingSun,0.,1.);
        vec3 reflectedLight=mix(sky,sunTint,sparkle*facingSun*2.);
        float opacity=reflection+(1.-reflection)*absorption;
        vec3 radiance=reflectedLight*reflection+waterColor*absorption*(1.-reflection);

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
        foam = max(foam, wakeFoam);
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
