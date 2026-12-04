import * as THREE from 'three';
import { CloudDeck } from './cloudDeck';
import { setFacadeDaylight } from '../graphics/cityFacade';
import { makeSkyReflection, makeTerrainGrain } from '../graphics/landscapeTextures';
import { GameSettings } from '../types';
import { SunShadow } from '../graphics/sunShadow';
import { getWaterDepth } from './hydrology';
import { MarineLife } from './marineLife';
import { buildSphericalOcean, type OceanUniforms } from './ocean';
import { attachTerrainDamageMesh } from './terrainDamageMesh';
import { PlanetSurfaceTiles } from './planetSurfaceTiles';
import {
  PLANET_RADIUS,
  createTerrainGeometry,
  SEA_LEVEL,
  WorldClock,
  clamp,
  getPlanetElevation,
  getUpAt,
  smoothstep,
} from './planet';

export class WorldEnvironment {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fillLight: THREE.DirectionalLight;
  public readonly sunDir = new THREE.Vector3(0.62, 0.48, 0.62).normalize();
  public readonly fog: THREE.FogExp2;

  private skyMesh: THREE.Mesh;
  private skyUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uUpDir: { value: THREE.Vector3 };
    uAltitude: { value: number };
    uCloudTint: { value: number };
    uSkyDetail: { value: number };
    uCloudPanorama: { value: THREE.Texture | null };
    uPanoramaReady: { value: number };
  };

  private planetMesh: THREE.Mesh<THREE.SphereGeometry>;
  private readonly terrainTiles: PlanetSurfaceTiles;
  private waterMesh: THREE.Mesh;
  private waterUniforms: OceanUniforms;

  public readonly cloudDeck = new CloudDeck();
  private baseFogDensity = 0.00048;
  private dayFogColor = new THREE.Color(0xb9cedf);
  private sunsetFogColor = new THREE.Color(0xd6a280);
  private nightFogColor = new THREE.Color(0x1b2738);
  private cloudFogColor = new THREE.Color(0xeef3f8);
  private highAltFogColor = new THREE.Color(0x88b6e6);

  private readonly _upScratch = new THREE.Vector3();
  private readonly _colTmp = new THREE.Color();
  private readonly skyReflection = makeSkyReflection();
  private outdoorReflection: THREE.Texture | null = null;
  private detailedSky = true;
  private readonly terrainDetail = { value: 1 };
  private readonly tideTime = { value: 0 };
  private readonly causticLight = { value: .8 };
  private readonly shallows = new THREE.Color(0x438c96);
  private readonly deepSea = new THREE.Color(0x102f48);
  private readonly underwaterLight = new THREE.Color(0x7ed8df);
  private readonly marine: MarineLife;
  private cameraDepth = 0;
  private readonly skyOrientation = new THREE.Quaternion();
  private readonly sunShadow: SunShadow;
  private readonly ambientLight = new THREE.AmbientLight(0x91aacf, 0.13);
  private readonly incomingLight = new THREE.Vector3();
  private readonly bounceCool = new THREE.Color(0x685f5b);
  private readonly bounceForest = new THREE.Color(0x666d47);
  private readonly bounceWater = new THREE.Color(0x437277);
  private readonly paintSkyDay = new THREE.Color(0xc1dafa);
  private readonly paintSkyNight = new THREE.Color(0x7c9bd5);
  private readonly paintSkyDusk = new THREE.Color(0xe5a88f);
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly sunlightDusk = new THREE.Color(0xffa16a);
  private readonly sunlightDay = new THREE.Color(0xffefda);
  private readonly sunlightNight = new THREE.Color(0x8ca8e8);
  constructor(private readonly scene: THREE.Scene) {
    this.marine = new MarineLife(scene);
    this.fog = new THREE.FogExp2(this.dayFogColor.getHex(), this.baseFogDensity);
    scene.fog = this.fog;

    this.sunLight = new THREE.DirectionalLight(0xfff1dc, 2.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1536, 1536);
    this.sunShadow = new SunShadow(this.sunLight);
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xaad0f5, 0x70675c, 1.08);
    scene.add(this.hemiLight);
    scene.add(this.ambientLight);

    this.fillLight = new THREE.DirectionalLight(0x9bc4eb, 0.62);
    scene.add(this.fillLight);
    scene.add(this.fillLight.target);

    // 1. Spherical Sky Shell (oriented to local camera surface normal uUpDir)
    this.skyUniforms = {
      uSunDir: { value: this.sunDir.clone() },
      uUpDir: { value: new THREE.Vector3(0, 0, 1) },
      uAltitude: { value: 0 },
      uCloudTint: { value: 0 },
      uSkyDetail: { value: 1 },
      uCloudPanorama: { value: null },
      uPanoramaReady: { value: 0 },
    };
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
          gl_Position.z = gl_Position.w;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uUpDir;
        uniform float uAltitude;
        uniform float uCloudTint;
        uniform float uSkyDetail;
        uniform sampler2D uCloudPanorama;
        uniform float uPanoramaReady;
        varying vec3 vWorldDir;

        float skyHash(vec2 p) {
          vec3 q = fract(vec3(p.xyx) * 0.1031);
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          vec3 up = normalize(uUpDir);
          vec3 sun = normalize(uSunDir);
          float h = clamp(dot(dir, up), -0.25, 1.0);
          float sunElev = dot(sun, up);
          float dayT = smoothstep(-0.18, 0.25, sunElev);
          float duskT = clamp(1.0 - abs(sunElev) * 4.5, 0.0, 1.0);
          float altT = clamp(uAltitude / 480.0, 0.0, 1.0);

          vec3 zenithDay = mix(vec3(0.12, 0.34, 0.61), vec3(0.035, 0.12, 0.36), altT);
          vec3 horizonDay = mix(vec3(0.74, 0.83, 0.89), vec3(0.49, 0.66, 0.83), altT);
          vec3 zenithNight = vec3(0.027, 0.045, 0.109);
          vec3 horizonNight = vec3(0.11, 0.15, 0.24);

          vec3 zenith = mix(zenithNight, zenithDay, dayT);
          vec3 horizon = mix(horizonNight, horizonDay, dayT);
          float sunDot = max(dot(dir, sun), 0.0);
          float sunSide = smoothstep(-0.60, 0.56, dot(dir, sun));
          float afterglow = smoothstep(-0.28, -0.015, sunElev) * (1.0 - smoothstep(0.09, 0.43, sunElev));
          horizon = mix(horizon, mix(vec3(0.55, 0.48, 0.62), vec3(0.99, 0.61, 0.34), sunSide),
            afterglow * 0.72);
          zenith = mix(zenith, vec3(0.18, 0.30, 0.52), duskT * 0.32);

          vec3 col = mix(horizon, zenith, smoothstep(-0.12, 0.83, h));
          float mie = pow(sunDot, 7.0) * 0.19 + pow(sunDot, 50.0) * 0.36;
          float sunDisc = smoothstep(0.99955, 0.99986, sunDot) * 1.7 * smoothstep(-0.065, 0.04, sunElev);
          col += mix(vec3(0.99, 0.67, 0.42), vec3(1.0, 0.87, 0.68), dayT) * mie;

          if (uSkyDetail > 0.0 && uPanoramaReady > 0.0 && h > .035 && uAltitude < 490.) {
            // Local solar azimuth keeps the photographed cloud highlights facing the sun.
            vec3 solarTangent = sun - dot(sun, up) * up;
            if (dot(solarTangent, solarTangent) < 0.000001)
              solarTangent = cross(up, abs(up.y) < .8 ? vec3(0,1,0) : vec3(1,0,0));
            vec3 front = normalize(solarTangent);
            float angle = atan(dot(dir, cross(up, front)), dot(dir, front));
            vec2 uv = vec2(.600 - angle / 6.2831853, .5 + asin(clamp(h, 0.0, 1.0)) / 3.14159265);
            // Longitude wraps by one texture width. Feed the continuous gradient to the mip selector.
            vec2 dx=dFdx(uv),dy=dFdy(uv);
            dx.x-=floor(dx.x+.5);dy.x-=floor(dy.x+.5);
            vec3 photo = textureGrad(uCloudPanorama, uv, dx, dy).rgb;
            vec3 displayColor = pow(max(photo, vec3(.0001)), vec3(1.0 / 2.2));
            float luminance = dot(displayColor, vec3(.2126, .7152, .0722));
            float cloud = smoothstep(.64, .94, displayColor.r / max(.02, displayColor.b));
            vec3 daySky = mix(col, displayColor * vec3(1.10, 1.19, 1.27), .86);
            vec3 duskSky = mix(col, mix(col * .59, horizon * 1.14, luminance), cloud * .83);
            vec3 clouds = mix(duskSky, daySky, smoothstep(.02, .28, sunElev));
            float layer = smoothstep(.035, .16, h) * (1.0 - smoothstep(190.0, 490.0, uAltitude));
            col = mix(col, clouds, layer);
            sunDisc *= 1.0 - cloud * layer * .86;
          }
          // The tangent altitude of a sightline gives the thickness of the atmosphere on the planetary limb.
          float orbit = smoothstep(185., 790., uAltitude);
          float toward = -dot(cameraPosition,dir);
          vec3 closest = cameraPosition + dir * max(0.,toward);
          float heightAbove = max(0.,length(closest)-${PLANET_RADIUS.toFixed(1)});
          float air = exp(-heightAbove*.033)*smoothstep(0.,170.,toward);
          float limbDay = smoothstep(-.16,.27,dot(normalize(closest+vec3(.01)),sun));
          vec3 rim = mix(vec3(.066,.103,.21),vec3(.36,.65,1.),limbDay);
          col = mix(col,vec3(.010,.019,.045) + col*.07 + rim*air,orbit);
          float clearSpace = orbit * (1. - air) * (1. - .85 * pow(sunDot, 8.));
          float darkSky = (1. - dayT) * smoothstep(.07,.37,h);
          float starVisibility = max(clearSpace,darkSky);
          if (uSkyDetail > 0. && starVisibility > .12) {
            vec2 stars = vec2((atan(dir.z,dir.x)/6.2831853+.5)*740., asin(clamp(dir.y,-1.,1.))*120.);
            vec2 tile = floor(stars);
            float star = skyHash(tile);
            vec2 offset = vec2(skyHash(tile+43.2),skyHash(tile+87.3))*.56+.22;
            float size = mix(.07,.17,skyHash(tile+8.));
            float disk = 1.-smoothstep(.015,size,length(fract(stars)-offset));
            col += mix(vec3(.59,.73,.98),vec3(.94,.81,.67),skyHash(tile+3.)) *
              (smoothstep(.983,.997,star)*disk*starVisibility);
          }
          col += vec3(1.0, 0.95, 0.85) * sunDisc;
          col = mix(col, vec3(0.90, 0.93, 0.96), uCloudTint * 0.72 * (0.35 + 0.65 * dayT));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    new THREE.TextureLoader().load('./assets/sky/kloofendal.webp', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.RepeatWrapping;
      texture.mapping = THREE.EquirectangularReflectionMapping;
      this.outdoorReflection = texture;
      this.skyUniforms.uCloudPanorama.value = texture;
      this.skyUniforms.uPanoramaReady.value = 1;
      if (this.detailedSky) this.scene.environment = texture;
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(2800, 32, 20), skyMat);
    this.skyMesh.renderOrder = 50;
    scene.add(this.skyMesh);

    // 2. Continuous Spherical Planet Base Terrain Mesh (zero physical or visual holes!)
    this.planetMesh = this.buildPlanetMesh();
    this.terrainTiles = new PlanetSurfaceTiles(this.planetMesh);
    attachTerrainDamageMesh(this.planetMesh);
    scene.add(this.planetMesh);

    // 3. Global Spherical Ocean Shell
    this.waterUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: this.sunDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    };
    this.waterMesh = buildSphericalOcean(this.waterUniforms);
    scene.add(this.waterMesh);

    // 4. Clouds orbiting planet shell
    scene.add(this.cloudDeck.group);
  }

  private buildPlanetMesh(): THREE.Mesh<THREE.SphereGeometry> {
    const geo = createTerrainGeometry();
    const pos = geo.attributes.position;
    const normals = geo.attributes.normal;
    const surfaceNormal = new THREE.Vector3();
    const grainMap = makeTerrainGrain();
    const coverMap: { value: THREE.Texture } = { value: grainMap };
    const coverReady = { value: 0 };
    if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
      new THREE.TextureLoader().load('./assets/terreno/cubierta.webp',texture => {
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = 4;
        coverMap.value = texture;
        coverReady.value = 1;
      });
    }
    const colors = new Float32Array(pos.count * 3);
    const rockCover = new Float32Array(pos.count);
    const dir = new THREE.Vector3();
    const cTmp = new THREE.Color();
    const oceanFloor = new THREE.Color(0x29484e);
    const shore = new THREE.Color(0xc7b284);
    const prairie = new THREE.Color(0x63794b);
    const woodland = new THREE.Color(0x486948);
    const scrub = new THREE.Color(0x9e885e);
    const upland = new THREE.Color(0x647666);
    const rock = new THREE.Color(0x707477);
    const snow = new THREE.Color(0xcbd3da);
    const landColor = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
      const elev = getPlanetElevation(dir);
      // Vertex positions are shared with the fixed-step terrain sampler.

      const humid = 0.66 * Math.sin(dir.x * 6 + dir.z * 4) * Math.cos(dir.y * 5 - dir.z * 3)
        + 0.34 * Math.sin(dir.x * 19 + dir.y * 10 - dir.z * 8);
      const cold = smoothstep(0.75, 0.95, Math.abs(dir.y));
      surfaceNormal.fromBufferAttribute(normals, i);
      const slope = 1 - surfaceNormal.dot(dir);
      const stoneCover = Math.max(smoothstep(35, 94, elev) * 0.72,
        smoothstep(0.045, 0.24, slope) * smoothstep(9, 48, elev) * 0.88);
      const snowLine = THREE.MathUtils.lerp(148, 16, smoothstep(0.34, 0.86, Math.abs(dir.y)));
      const summits = smoothstep(snowLine - 9, snowLine + 20, elev) * (0.83 - smoothstep(0.12, 0.41, slope) * 0.49);
      rockCover[i] = stoneCover * (1 - summits * 0.46);
      const grassCover = smoothstep(1.2, 4.2, elev);
      landColor.copy(prairie).lerp(woodland, smoothstep(0.04, 0.62, humid));
      landColor.lerp(scrub, 0.85 * (1 - smoothstep(-0.61, -0.17, humid)));
      landColor.lerp(upland, smoothstep(17, 32, elev) * 0.58);
      landColor.lerp(rock, stoneCover);
      landColor.lerp(snow, Math.max(summits, cold * smoothstep(2, 22, elev)));
      cTmp.copy(oceanFloor).lerp(shore, smoothstep(-3.5, 0.8, elev)).lerp(landColor, grassCover);
      const variation = 0.96 + 0.055 * Math.sin(dir.x * 61 + dir.z * 53) * Math.cos(dir.y * 37);
      cTmp.multiplyScalar(variation);
      colors[i * 3] = cTmp.r;
      colors[i * 3 + 1] = cTmp.g;
      colors[i * 3 + 2] = cTmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aStoneCover', new THREE.BufferAttribute(rockCover, 1));
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.04,
    });
    mat.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute float aStoneCover;\nvarying vec3 vTerrainWorld;\nvarying float vStoneCover;\n'+shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nvTerrainWorld=(modelMatrix*vec4(transformed,1.0)).xyz;\nvStoneCover=aStoneCover;');
      shader.uniforms.uTerrainGrain = { value: grainMap };
      shader.uniforms.uTerrainDetail = this.terrainDetail;
      shader.uniforms.uCover = coverMap;
      shader.uniforms.uCoverReady = coverReady;
      shader.uniforms.uTideTime = this.tideTime;
      shader.uniforms.uCausticLight = this.causticLight;
      shader.fragmentShader = `varying vec3 vTerrainWorld;
        varying float vStoneCover;
        uniform sampler2D uTerrainGrain;
        uniform float uTerrainDetail;
        uniform sampler2D uCover;
        uniform float uCoverReady;
        uniform float uTideTime, uCausticLight;
        vec3 sampleCover(vec3 p, vec3 w) {
          // Around the cardinal regions the other two projections contribute less than half a percent.
          if (w.z > .995) return texture2D(uCover,p.xy).rgb;
          if (w.y > .995) return texture2D(uCover,p.xz).rgb;
          if (w.x > .995) return texture2D(uCover,p.zy).rgb;
          return texture2D(uCover,p.zy).rgb*w.x + texture2D(uCover,p.xz).rgb*w.y + texture2D(uCover,p.xy).rgb*w.z;
        }\n` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        float detailFade = (1.0 - smoothstep(32.0, 108.0, length(cameraPosition - vTerrainWorld))) * uTerrainDetail;
        float meadow = sin(vTerrainWorld.x * .027 + vTerrainWorld.y * .033) * cos(vTerrainWorld.z * .028 - vTerrainWorld.y * .017);
        float broad = sin(vTerrainWorld.x * .081 - vTerrainWorld.z * .058) * cos(vTerrainWorld.y * .066 + vTerrainWorld.z * .071);
        float grain = 0.5;
        if (detailFade > 0.0) {
          vec3 blend = abs(normalize(vTerrainWorld));
          blend *= blend * blend;
          blend /= dot(blend, vec3(1.0));
          vec3 p = vTerrainWorld * 0.142;
          grain = texture2D(uTerrainGrain, p.zy).r * blend.x
            + texture2D(uTerrainGrain, p.xz).r * blend.y
            + texture2D(uTerrainGrain, p.xy).r * blend.z;
        }
        float cliff = 0.0;
        if (vStoneCover > .02 && uTerrainDetail > 0.0) {
          float grainRock = texture2D(uTerrainGrain,
            vec2(vTerrainWorld.x*.048 + vTerrainWorld.y*.017, vTerrainWorld.z*.052 + vTerrainWorld.y*.036)).r;
          float layer = (length(vTerrainWorld)-${PLANET_RADIUS.toFixed(1)})*.133 + grainRock*1.8
            + sin(vTerrainWorld.x*.021+vTerrainWorld.z*.032)*.62;
          float band = 1.0-smoothstep(.12,.27,abs(fract(layer)-.49));
          cliff = vStoneCover * ((grainRock-.5)*.68 + (band-.24)*.085);
        }
        diffuseColor.rgb *= 1.0 + broad * .055 + meadow * .115 + (grain - 0.5) * .49 * detailFade + cliff;
        float elevation = length(vTerrainWorld) - ${PLANET_RADIUS.toFixed(1)};
        float midFade = 1.-smoothstep(120.,300.,distance(cameraPosition,vTerrainWorld));
        if (uCoverReady * uTerrainDetail > .5 && midFade > .001) {
          vec3 w = abs(normalize(vTerrainWorld));
          w *= w*w;
          w /= dot(w,vec3(1.));
          float grass = smoothstep(1.,6.,elevation) * (1.-vStoneCover) * (1.-smoothstep(105.,145.,elevation));
          float broadCover = sampleCover(vTerrainWorld*.0037,w).b;
          float tussocks = sampleCover(vTerrainWorld*.036 + broadCover*.22,w).b;
          float bare = smoothstep(.37,.72,broadCover*.65 + tussocks*.35);
          diffuseColor.rgb *= mix(vec3(1.),mix(vec3(.68,.83,.68),vec3(1.60,1.24,.94),bare),grass*midFade);
          if (detailFade > .02) {
            vec3 cover = sampleCover(vTerrainWorld*.24,w);
            diffuseColor.rgb *= 1. + (mix(cover.g,cover.r,grass)-.5)*detailFade*.85;
          }
        }
        float depth = ${SEA_LEVEL.toFixed(2)} - elevation;
        if (depth > 0. && detailFade > .01) {
          vec3 up = normalize(vTerrainWorld);
          // Project onto the two best-conditioned axes for the local seabed.
          vec2 uv = abs(up.y) > .72 ? vTerrainWorld.xz : (abs(up.x) > abs(up.z) ? vTerrainWorld.yz : vTerrainWorld.xy);
          uv *= .72;
          uv += vec2(sin(uv.y*.79+uTideTime*.37), cos(uv.x*.71-uTideTime*.42))*.51;
          float veins = texture2D(uTerrainGrain,uv/7.+vec2(uTideTime*.008,-uTideTime*.004)).g;
          float focus = .38+.62*smoothstep(-.6,.8,sin(uv.x*.43+uv.y*.38+uTideTime*.36));
          diffuseColor.rgb *= 1. + vec3(.38,.53,.40)*veins*focus*detailFade*uCausticLight*exp(-depth*.064);
        }`);
    };
    mat.customProgramCacheKey = () => 'terrain-cover-caustics';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    return mesh;
  }

  public applySettings(settings: GameSettings): void {
    this.detailedSky = settings.quality !== 'baja';
    this.scene.environment = this.detailedSky ? (this.outdoorReflection ?? this.skyReflection) : null;
    this.terrainDetail.value = settings.quality === 'baja' ? 0 : 1;
    this.skyUniforms.uSkyDetail.value = settings.quality === 'baja' ? 0 : 1;
    this.sunLight.castShadow = settings.shadows;
    const mapSize = settings.quality === 'alta' ? 2048 : settings.quality === 'media' ? 1536 : 1024;
    if (this.sunLight.shadow.mapSize.x !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }

    if (settings.viewDistance === 'corta') {
      this.baseFogDensity = 0.00072;
    } else if (settings.viewDistance === 'larga') {
      this.baseFogDensity = 0.00032;
    } else {
      this.baseFogDensity = 0.00046;
    }
  }

  public getLightingSnapshot() {
    return { shadow: this.sunShadow.snapshot(), terrain:this.terrainTiles.stats(), cameraDepth: this.cameraDepth, marine: this.marine.stats(), fog: this.fog.density, sun: this.sunLight.intensity,
      sky: this.hemiLight.intensity, visibleClouds: this.cloudDeck.visibleCount, cloudBanks: this.cloudDeck.count,
      cloudDensity: this.cloudDeck.density, cloudShadow: this.cloudDeck.shadow, cloudEntry: this.cloudDeck.entry.toArray() };
  }

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3, cameraPos: THREE.Vector3, clock?: WorldClock, speed = 0): number {
    this.terrainTiles.update(cameraPos);
    this.skyMesh.position.copy(cameraPos);

    if (clock) {
      clock.getSunDir(this.sunDir);
    }

    getUpAt(playerPos, this._upScratch);
    const altitude = Math.max(0, playerPos.length() - PLANET_RADIUS);
    const localSunElev = this.sunDir.dot(this._upScratch);
    const dayT = smoothstep(-0.18, 0.25, localSunElev);
    this.cameraDepth = getWaterDepth(cameraPos);
    const waterMix = smoothstep(.03, .64, this.cameraDepth);
    this.tideTime.value = elapsed;
    this.causticLight.value = dayT;
    this.marine.update(elapsed, playerPos, cameraPos, this.cameraDepth, speed, this.terrainDetail.value > 0);
    const duskT = clamp(1 - Math.abs(localSunElev) * 4.5, 0, 1);

    const terrainAltitude = getPlanetElevation(this._upScratch);
    const clearance = Math.max(0, playerPos.length() - PLANET_RADIUS - Math.max(SEA_LEVEL, terrainAltitude));
    this.cloudDeck.update(dt,playerPos,cameraPos,this.sunDir,speed,this.cameraDepth >= .12);
    const cloudDensity = this.cloudDeck.density;
    const sunlightT = smoothstep(-0.045, 0.24, localSunElev);
    this.incomingLight.copy(this._upScratch).lerp(this.sunDir, smoothstep(-0.075, 0.025, localSunElev)).normalize();
    this.sunShadow.update(playerPos, this.incomingLight, clearance, localSunElev);
    this.sunLight.intensity = THREE.MathUtils.lerp(0.21, 3.05, sunlightT) * (1 - cloudDensity * .50) * (1 - this.cloudDeck.shadow * .25);
    this.sunLight.color.copy(this.sunlightNight).lerp(this.sunlightDay, smoothstep(0.05, 0.60, sunlightT))
      .lerp(this.sunlightDusk, duskT * 0.74);
    setFacadeDaylight(sunlightT);

    this.skyOrientation.setFromUnitVectors(this.worldUp, this._upScratch);
    this.scene.environmentRotation.setFromQuaternion(this.skyOrientation);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.14, 1.32, dayT);

    this.hemiLight.position.copy(this._upScratch);
    this.hemiLight.color.copy(this.paintSkyNight).lerp(this.paintSkyDay, dayT).lerp(this.paintSkyDusk, duskT * 0.29);
    this.hemiLight.groundColor.copy(this.bounceCool).lerp(this.bounceForest, smoothstep(1, 17, terrainAltitude))
      .lerp(this.bounceWater, 1 - smoothstep(SEA_LEVEL - 4, SEA_LEVEL + 5, terrainAltitude));
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.56, 0.98, dayT) + cloudDensity * 0.19;
    this.ambientLight.intensity = THREE.MathUtils.lerp(0.12, 0.17, dayT);
    this.fillLight.target.position.copy(playerPos);
    this.fillLight.target.updateMatrixWorld();
    // Open-sky bounce on the side opposite the sun preserves detail in shaded street canyons.
    this.fillLight.position.copy(playerPos).addScaledVector(this._upScratch, 110).addScaledVector(this.sunDir, -62);
    this.fillLight.intensity = THREE.MathUtils.lerp(0.22, 0.49, dayT);

    const altClear = smoothstep(90, 420, altitude);

    this.skyUniforms.uSunDir.value.copy(this.sunDir);
    this.skyUniforms.uUpDir.value.copy(this._upScratch);
    this.skyUniforms.uAltitude.value = altitude;
    this.skyUniforms.uCloudTint.value = cloudDensity;

    const clearDensity = this.baseFogDensity * (1.45 - altClear * 0.90 + duskT * 0.15);
    const targetDensity = clearDensity + cloudDensity * 0.0085;
    this.fog.density = THREE.MathUtils.lerp(targetDensity, .022 + .025 * (1 - Math.exp(-this.cameraDepth / 55)), waterMix);

    this._colTmp.copy(this.nightFogColor).lerp(this.dayFogColor, dayT);
    this._colTmp.lerp(this.sunsetFogColor, duskT * 0.45);
    this._colTmp.lerp(this.highAltFogColor, altClear * 0.55 * dayT);
    this._colTmp.lerp(this.cloudFogColor, cloudDensity * 0.92);
    this.fog.color.copy(this._colTmp);
    this.skyMesh.visible = this.cameraDepth < .12;
    this.scene.background = this.skyMesh.visible ? null : this.fog.color;
    if (waterMix > 0) {
      this._colTmp.copy(this.shallows).lerp(this.deepSea, 1 - Math.exp(-this.cameraDepth / 39)).multiplyScalar(.30 + dayT * .70);
      this.fog.color.lerp(this._colTmp, waterMix);
      this.sunLight.color.lerp(this.underwaterLight, waterMix * .77);
      this.sunLight.intensity *= 1 - waterMix * (1 - .82 * Math.exp(-this.cameraDepth / 47));
      this.hemiLight.color.lerp(this.underwaterLight, waterMix * .61);
      this.scene.environmentIntensity *= 1 - .71 * waterMix;
    }

    this.waterUniforms.uTime.value = elapsed;
    this.waterUniforms.uSunDir.value.copy(this.sunDir);
    this.waterUniforms.uCameraPos.value.copy(cameraPos);

    return cloudDensity;
  }
}
