import * as THREE from 'three';
import { CloudDeck } from './cloudDeck';
import { RegionalWeather } from './regionalWeather';
import { setFacadeDaylight } from '../graphics/cityFacade';
import { makeSkyReflection, makeTerrainGrain } from '../graphics/landscapeTextures';
import { groundSurfaces, groundShader, groundColor, groundNormal } from '../graphics/groundSurfaces';
import { FOREST_FLOOR_SPAN, forestFloorMask, type ForestCanopies } from '../graphics/forestFloor';
import { GameSettings } from '../types';
import { SunShadow } from '../graphics/sunShadow';
import { applyVolcanoTerrain } from './volcanoTerrainShader';
import { OceanDetail } from './oceanDetail';
import { getWaterDepth, getWaterSurfaceRadius } from './hydrology';
import { MarineLife } from './marineLife';
import { buildSphericalOcean, type OceanUniforms } from './ocean';
import { attachTerrainDamageMesh } from './terrainDamageMesh';
import { centralHillBedrock } from './centralRelief';
import { PlanetSurfaceTiles } from './planetSurfaceTiles';
import {
  PLANET_RADIUS,
  createTerrainGeometry,
  getRegionDef,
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
    uLimbHeight: { value: number };
    uCloudTint: { value: number };
    uSkyDetail: { value: number };
    uCloudPanorama: { value: THREE.Texture | null };
    uPanoramaReady: { value: number };
    uWeather: { value: THREE.Vector4 };
    uWeatherGrain: { value: THREE.Texture };
  };

  private planetMesh: THREE.Mesh<THREE.SphereGeometry>;
  private readonly terrainTiles: PlanetSurfaceTiles;
  private waterMesh: THREE.Mesh;
  private waterUniforms: OceanUniforms;
  private readonly oceanDetail: OceanDetail;
  private rippleIndex = 0;
  private readonly waterHeading=new THREE.Vector3();
  private readonly waterUp=new THREE.Vector3();
  private readonly waterPoint=new THREE.Vector3();
  private swimSamples=0;
  private skimSamples=0;
  private splashSamples=0;
  private lastWakeTime=-10;
  private lastRippleTime = -10;
  private readonly lastSurfaceContact = new THREE.Vector3(Infinity,0,0);

  private readonly grainMap = makeTerrainGrain();
  private readonly leafFloor = {
    uLeafOrigin: {value: new THREE.Vector3()}, uLeafEast: {value: new THREE.Vector3()}, uLeafNorth: {value: new THREE.Vector3()},
    uLeafMask: {value: this.grainMap as THREE.Texture}, uLeafColor: {value: this.grainMap as THREE.Texture}, uLeafReady: {value: 0},
  };
  public readonly cloudDeck = new CloudDeck(this.grainMap);
  public readonly weather = new RegionalWeather(this.grainMap);
  private readonly rainyLight=new THREE.Color(0xd4e0eb);
  private readonly rainyFog=new THREE.Color(0x9eacb8);
  private readonly mistFog=new THREE.Color(0xd9dcd2);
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
  private readonly groundWetness = { value: 0 };
  private readonly tideTime = { value: 0 };
  private readonly causticLight = { value: .8 };
  private readonly shallows = new THREE.Color(0x27636b);
  private readonly deepSea = new THREE.Color(0x12354b);
  private readonly underwaterLight = new THREE.Color(0x7ed8df);
  private readonly marine: MarineLife;
  private cameraDepth = 0;
  private readonly skyOrientation = new THREE.Quaternion();
  private readonly orbitalLightTurn = new THREE.Quaternion();
  private readonly lightTurn = new THREE.Quaternion();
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
      uLimbHeight: { value: 0 },
      uCloudTint: { value: 0 },
      uSkyDetail: { value: 1 },
      uCloudPanorama: { value: null },
      uPanoramaReady: { value: 0 },
      uWeather: {value: new THREE.Vector4()},
      uWeatherGrain: {value: this.grainMap},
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
        uniform float uLimbHeight;
        uniform float uCloudTint;
        uniform float uSkyDetail;
        uniform sampler2D uCloudPanorama;
        uniform float uPanoramaReady;
        uniform vec4 uWeather;
        uniform sampler2D uWeatherGrain;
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
          float h = clamp(dot(dir, up), -1.0, 1.0);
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

          // As the camera climbs, the visible horizon dips below its local horizontal.
          float aboveLimb = max(0.0, h - uLimbHeight);
          vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.93, aboveLimb));
          float haze = exp(-aboveLimb * 5.8);
          col = mix(col, mix(vec3(.79,.86,.89), vec3(.98,.83,.65), sunSide * afterglow),
            haze * dayT * .45);
          float earthShadow = afterglow * (1.0 - sunSide) * haze * haze;
          col = mix(col, vec3(.32,.38,.55), earthShadow * .65);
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
          if(uWeather.x+uWeather.y>.008){
            float fogBand=exp(-max(h,0.)*4.);
            vec3 veil=mix(vec3(.115,.15,.21),mix(vec3(.82,.85,.84),vec3(.94,.80,.67),afterglow*sunSide*.6),dayT);
            col=mix(col,veil,uWeather.y*(.18+.70*fogBand));
            if(uWeather.x>.008){
              vec3 east=normalize(cross(abs(up.y)<.99?vec3(0,1,0):vec3(1,0,0),up));
              vec2 plane=vec2(dot(dir,east),dot(dir,cross(up,east)))/(.20+max(.0,h));
              vec2 drift=vec2(uWeather.z,-uWeather.z*.36);
              float cover=texture2D(uWeatherGrain,plane*.095+drift).r*.68+
                    texture2D(uWeatherGrain,plane*.23+drift*.76).r*.32;
              vec3 under=mix(vec3(.095,.13,.19),mix(vec3(.30,.38,.48),vec3(.61,.66,.70),smoothstep(.20,.76,cover)),dayT);
              under=mix(under,veil,(.42+.26*sunSide)*fogBand);
              col=mix(col,under,uWeather.x*.94);
            }
            sunDisc*=1.-clamp(uWeather.x*.98+uWeather.y*.38,0.,1.);
          }
          // Tangent altitude gives an optical path with distinct low haze and a broader upper atmosphere.
          float orbit = smoothstep(175., 810., uAltitude);
          float toward = -dot(cameraPosition,dir);
          vec3 closest = cameraPosition + dir * max(0.,toward);
          float heightAbove = max(0.,length(closest)-${PLANET_RADIUS.toFixed(1)});
          float tangent=smoothstep(0.,170.,toward);
          float air = exp(-heightAbove*.041)*tangent;
          float upperAir=exp(-heightAbove*.016)*tangent;
          float limbDay = smoothstep(-.16,.27,dot(normalize(closest+vec3(.01)),sun));
          vec3 rim = mix(vec3(.045,.071,.16),vec3(.44,.72,.99),limbDay);
          float terminator=1.-smoothstep(.0,.25,abs(dot(normalize(closest+vec3(.01)),sun)));
          rim=mix(rim,vec3(.91,.48,.26),terminator*.78);
          col = mix(col,vec3(.004,.009,.022) + col*.027 + rim*air + vec3(.025,.12,.33)*upperAir*(.25+.75*limbDay),orbit);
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
      uCameraDepth: { value:0 },
      uPatchCenter:{value:new THREE.Vector2()}, uPatchActive:{value:0},
      uHeroPos:{value:new THREE.Vector3()},uFoamGrain:{value:this.grainMap},
      uWakeHeadings:{value:Array.from({length:12},()=>new THREE.Vector4())},
      uWakeActive:{value:0},uSkimSpeed:{value:0},
      uCloudPanorama:this.skyUniforms.uCloudPanorama,
      uPanoramaReady:this.skyUniforms.uPanoramaReady,
      uSkyDetail:this.skyUniforms.uSkyDetail,
      uRipples: { value: Array.from({ length: 12 }, () => new THREE.Vector4(0,0,0,-10)) },
      uTime: { value: 0 },
      uSunDir: { value: this.sunDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    };
    this.waterMesh = buildSphericalOcean(this.waterUniforms);
    this.oceanDetail=new OceanDetail(this.waterMesh,this.waterUniforms);
    scene.add(this.waterMesh,this.oceanDetail.mesh);

    // 4. Clouds orbiting planet shell
    scene.add(this.cloudDeck.group,this.weather.rainMesh,this.weather.cloudTop);
  }

  public setForestFloor(forest?: ForestCanopies) {
    if (!forest || typeof document === 'undefined' || typeof document.createElementNS !== 'function') return;
    const floor = this.leafFloor;
    const mask = forestFloorMask(forest);
    floor.uLeafOrigin.value.copy(forest.center);
    floor.uLeafEast.value.copy(mask.east);
    floor.uLeafNorth.value.copy(mask.north);
    floor.uLeafMask.value = mask.texture;
    new THREE.TextureLoader().load('./assets/terreno/hojarasca.webp', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      floor.uLeafColor.value = texture;
      floor.uLeafReady.value = 1;
    });
  }

  private buildPlanetMesh(): THREE.Mesh<THREE.SphereGeometry> {
    const geo = createTerrainGeometry();
    const pos = geo.attributes.position;
    const normals = geo.attributes.normal;
    const surfaceNormal = new THREE.Vector3();
    const grainMap = this.grainMap;
    const ground = groundSurfaces();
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
    const landColor = new THREE.Color(), strata=new THREE.Color(0x958270),centralFrame=getRegionDef('central').frame;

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
      if(i>=geo.userData.firstRefinedVertex) {
        const bed=centralHillBedrock(dir,centralFrame,PLANET_RADIUS,elev,slope);
        landColor.lerp(strata,bed*.78);rockCover[i]=Math.max(rockCover[i],bed*.9);
      }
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
      shader.uniforms.uGroundWetness = this.groundWetness;
      shader.uniforms.uTerrainDetail = this.terrainDetail;
      shader.uniforms.uCover = coverMap;
      shader.uniforms.uCoverReady = coverReady;
      Object.assign(shader.uniforms, this.leafFloor);
      Object.assign(shader.uniforms, ground);
      shader.uniforms.uTideTime = this.tideTime;
      shader.uniforms.uCausticLight = this.causticLight;
      shader.fragmentShader = `varying vec3 vTerrainWorld;
        varying float vStoneCover;
        uniform sampler2D uTerrainGrain;
        uniform float uTerrainDetail;
        uniform sampler2D uCover;
        uniform float uCoverReady;
        uniform sampler2D uLeafMask, uLeafColor;
        uniform vec3 uLeafOrigin, uLeafEast, uLeafNorth;
        uniform float uLeafReady;
        uniform float uTideTime, uCausticLight;
        uniform float uGroundWetness;
        ${groundShader}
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
        ${groundColor}
        vec3 forestOffset = vTerrainWorld - uLeafOrigin;
        if (uLeafReady > .5 && dot(forestOffset, forestOffset) < 200. * 200. && midFade > .001) {
          vec2 local = vec2(dot(forestOffset,uLeafEast), dot(forestOffset,uLeafNorth));
          vec2 warp = vec2(sin(local.y*.31 + sin(local.x*.48)), cos(local.x*.34 + .53*sin(local.y*.36)));
          float cover = texture2D(uLeafMask, (local + warp*.92) / ${FOREST_FLOOR_SPAN.toFixed(1)} + .5).r;
          float leafMix = smoothstep(.035, .94, cover) * (1.-smoothstep(.18,.72,vStoneCover))
            * smoothstep(1.4,3.8,elevation) * midFade;
          if (leafMix > .005) {
            vec2 uv = local / 2.12;
            vec3 leaves = texture2D(uLeafColor,uv).rgb;
            if (uTerrainDetail > .5) {
              vec2 second = mat2(.6,.8,-.8,.6) * uv * .91 + .37;
              float rotationMix = smoothstep(-.27,.36,sin(local.x*.24 + sin(local.y*.20)) * cos(local.y*.19));
              leaves = mix(leaves,texture2D(uLeafColor,second).rgb,rotationMix);
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, leaves * (.92 + .08*broad), leafMix * .94);
            groundHeight=mix(groundHeight,dot(leaves,vec3(.25,.59,.16))*.075,leafMix*detailFade);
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
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float wetGround = uGroundWetness * midFade * smoothstep(-.5,1.5,elevation)
          * (1.-smoothstep(104.,145.,elevation));
        float puddling = .36 + .54*smoothstep(-.70,.55,-broad*.61-meadow*.27+vStoneCover*.3);
        diffuseColor.rgb *= 1. - wetGround*(.12 + .20*puddling);
        roughnessFactor = mix(roughnessFactor,.25,wetGround*puddling);`);
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+groundNormal);
      applyVolcanoTerrain(shader);
    };
    mat.customProgramCacheKey = () => 'terrain-substrates-leaf-floor-caustics-volcano';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    return mesh;
  }

  public applySettings(settings: GameSettings): void {
    this.detailedSky = settings.quality !== 'baja';
    this.weather.setDetail(this.detailedSky);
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

  private recordWaterWake(time:number,point:THREE.Vector3,heading:THREE.Vector3,force:number):void {
    const i=this.rippleIndex, wake=this.waterUniforms.uRipples.value;
    wake[i].set(point.x,point.y,point.z,time);
    this.waterUniforms.uWakeHeadings.value[i].set(heading.x,heading.y,heading.z,force);
    this.rippleIndex=(i+1)%wake.length;
    this.lastWakeTime=time;
  }

  public recordSkim(time:number,point:THREE.Vector3,heading:THREE.Vector3,strength:number,speed:number):void {
    this.waterUniforms.uSkimSpeed.value=speed;
    this.recordWaterWake(time,point,heading,-strength);
    this.skimSamples++;
  }

  public recordSplash(time:number,point:THREE.Vector3,radialSpeed:number):void {
    this.recordWaterWake(time,point,this.waterHeading.set(0,0,0),THREE.MathUtils.clamp(radialSpeed/22,.42,1.));
    this.splashSamples++;
  }

  public sampleSwimmer(time:number,feet:THREE.Vector3,velocity:THREE.Vector3,swimming:boolean):void {
    if(!swimming || time-this.lastRippleTime<.22 || this.lastSurfaceContact.distanceToSquared(feet)<.28)return;
    const surface=getWaterSurfaceRadius(feet);
    const immersion=surface-feet.length();
    if(immersion<.15 || immersion>1.9)return;
    this.waterUp.copy(feet).normalize();
    this.waterHeading.copy(velocity).addScaledVector(this.waterUp,-velocity.dot(this.waterUp));
    const speed=this.waterHeading.length();
    if(speed<.6)return;
    this.waterHeading.divideScalar(speed);
    this.waterPoint.copy(this.waterUp).multiplyScalar(surface);
    this.recordWaterWake(time,this.waterPoint,this.waterHeading,
      (.5+.5*THREE.MathUtils.smoothstep(speed,1,7))*(1.-THREE.MathUtils.smoothstep(immersion,1.45,1.95)));
    this.lastSurfaceContact.copy(feet);this.lastRippleTime=time;this.swimSamples++;
  }

  public getLightingSnapshot() {
    return { weather:this.weather.snapshot(), groundWetness:this.groundWetness.value, shadow: this.sunShadow.snapshot(), terrain:this.terrainTiles.stats(), cameraDepth: this.cameraDepth, marine: this.marine.stats(), wakeContacts: this.waterUniforms.uRipples.value.filter(r => this.waterUniforms.uTime.value-r.w <= 3).length,
      water: {splashSamples:this.splashSamples,swimSamples:this.swimSamples,skimSamples:this.skimSamples,localTriangles:this.oceanDetail.mesh.visible?this.oceanDetail.mesh.geometry.index!.count/3:0,
        activeSkims:this.waterUniforms.uWakeHeadings.value.filter((h,i)=>h.w<0 && this.waterUniforms.uTime.value-this.waterUniforms.uRipples.value[i].w<=3).length,
        maxStrength:Math.max(0,...this.waterUniforms.uWakeHeadings.value.map((h,i)=>this.waterUniforms.uTime.value-this.waterUniforms.uRipples.value[i].w<=3?Math.abs(h.w):0))}, fog: this.fog.density, sun: this.sunLight.intensity,
      sky: this.hemiLight.intensity, visibleClouds: this.cloudDeck.visibleCount, cloudBanks: this.cloudDeck.count,
      cloudDensity: this.cloudDeck.density, cloudShadow: this.cloudDeck.shadow, cloudEntry: this.cloudDeck.entry.toArray() };
  }

  public setWeather(mode:string) {return this.weather.setMode(mode);}

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3, cameraPos: THREE.Vector3, clock?: WorldClock, speed = 0, sheltered=false): number {
    this.terrainTiles.update(cameraPos);
    this.skyMesh.position.copy(cameraPos);

    if (clock) {
      clock.getSunDir(this.sunDir);
    }

    getUpAt(playerPos, this._upScratch);
    const altitude = Math.max(0, playerPos.length() - PLANET_RADIUS);
    const localSunElev = this.sunDir.dot(this._upScratch);
    const dayT = smoothstep(-0.18, 0.25, localSunElev);
    this.oceanDetail.update(cameraPos,this.terrainDetail.value>0);
    this.cameraDepth = getWaterDepth(cameraPos);
    this.weather.update(dt,elapsed,cameraPos,this.sunDir,dayT,this.cameraDepth>=.12,sheltered);
    this.groundWetness.value = THREE.MathUtils.damp(this.groundWetness.value, this.weather.rain,
      this.weather.rain > this.groundWetness.value ? .48 : .09, dt);
    const {rain,mist,orbit}=this.weather;
    const waterMix = smoothstep(.012, .24, this.cameraDepth);
    this.tideTime.value = elapsed;
    this.causticLight.value = dayT;

    const duskT = clamp(1 - Math.abs(localSunElev) * 4.5, 0, 1);

    const terrainAltitude = getPlanetElevation(this._upScratch);
    this.marine.update(elapsed,playerPos,cameraPos,this.cameraDepth,speed,this.terrainDetail.value>0,terrainAltitude<SEA_LEVEL);
    const clearance = Math.max(0, playerPos.length() - PLANET_RADIUS - Math.max(SEA_LEVEL, terrainAltitude));
    this.cloudDeck.update(dt,playerPos,cameraPos,this.sunDir,speed,this.cameraDepth >= .12,rain);
    const cloudDensity = this.cloudDeck.density;
    const sunlightT = smoothstep(-0.045, 0.24, localSunElev);
    this.incomingLight.copy(this._upScratch).lerp(this.sunDir, smoothstep(-0.075, 0.025, localSunElev)).normalize();
    if(orbit>0 && localSunElev<.025) {
      this.orbitalLightTurn.setFromUnitVectors(this.incomingLight,this.sunDir);
      this.incomingLight.applyQuaternion(this.lightTurn.identity().slerp(this.orbitalLightTurn,orbit));
    }
    this.sunShadow.update(playerPos, this.incomingLight, clearance, localSunElev);
    this.sunLight.intensity = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.21, 3.05, sunlightT),2.75,orbit) * (1 - cloudDensity * .50) * (1 - this.cloudDeck.shadow * .25) * (1-rain*.71-mist*.14);
    this.sunLight.color.copy(this.sunlightNight).lerp(this.sunlightDay, smoothstep(0.05, 0.60, sunlightT))
      .lerp(this.sunlightDusk, duskT * 0.74).lerp(this.rainyLight,rain*.60).lerp(this.sunlightDay,orbit);
    setFacadeDaylight(sunlightT);

    this.skyOrientation.setFromUnitVectors(this.worldUp, this._upScratch);
    this.scene.environmentRotation.setFromQuaternion(this.skyOrientation);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.14, 1.32, dayT)*(1-rain*.32)*(1-orbit*.55);

    this.hemiLight.position.copy(this._upScratch);
    this.hemiLight.color.copy(this.paintSkyNight).lerp(this.paintSkyDay, dayT).lerp(this.paintSkyDusk, duskT * 0.29);
    this.hemiLight.groundColor.copy(this.bounceCool).lerp(this.bounceForest, smoothstep(1, 17, terrainAltitude))
      .lerp(this.bounceWater, 1 - smoothstep(SEA_LEVEL - 4, SEA_LEVEL + 5, terrainAltitude));
    this.hemiLight.intensity = (THREE.MathUtils.lerp(0.56, 0.98, dayT) + cloudDensity * 0.19 + rain*.24*dayT)*(1-orbit*.67);
    this.ambientLight.intensity = THREE.MathUtils.lerp(0.12, 0.17, dayT)*(1-orbit*.55);
    this.fillLight.target.position.copy(playerPos);
    this.fillLight.target.updateMatrixWorld();
    // Open-sky bounce on the side opposite the sun preserves detail in shaded street canyons.
    this.fillLight.position.copy(playerPos).addScaledVector(this._upScratch, 110).addScaledVector(this.sunDir, -62);
    this.fillLight.intensity = THREE.MathUtils.lerp(0.22, 0.49, dayT)*(1-orbit*.74);

    const altClear = smoothstep(90, 420, altitude);

    this.skyUniforms.uSunDir.value.copy(this.sunDir);
    const cameraRadius = Math.max(1, cameraPos.length());
    const radiusRatio = Math.min(1, PLANET_RADIUS / cameraRadius);
    this.skyUniforms.uUpDir.value.copy(cameraPos).multiplyScalar(1 / cameraRadius);
    this.skyUniforms.uAltitude.value = Math.max(0, cameraRadius - PLANET_RADIUS);
    this.skyUniforms.uLimbHeight.value = -Math.sqrt(1 - radiusRatio * radiusRatio);
    this.skyUniforms.uCloudTint.value = cloudDensity;
    this.skyUniforms.uWeather.value.set(rain,mist,elapsed*.0008,0);

    const clearDensity = this.baseFogDensity * (1.45 - altClear * 0.90 + duskT * 0.15)*(1-orbit*.90);
    const targetDensity = clearDensity + cloudDensity * 0.0085 + rain*.0015 + mist*.0041;
    this.fog.density = THREE.MathUtils.lerp(targetDensity, .0165 + .028 * (1 - Math.exp(-this.cameraDepth / 42)), waterMix);

    this._colTmp.copy(this.nightFogColor).lerp(this.dayFogColor, dayT);
    this._colTmp.lerp(this.sunsetFogColor, duskT * 0.45);
    this._colTmp.lerp(this.highAltFogColor, altClear * 0.55 * dayT);
    this._colTmp.lerp(this.mistFog,mist*dayT*.73).lerp(this.rainyFog,rain*dayT*.80);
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

    this.waterUniforms.uHeroPos.value.copy(playerPos);
    this.waterUniforms.uWakeActive.value=Number(elapsed-this.lastWakeTime<=3);
    this.waterUniforms.uTime.value = elapsed;
    this.waterUniforms.uCameraDepth.value = this.cameraDepth;
    this.waterUniforms.uSunDir.value.copy(this.sunDir);
    this.waterUniforms.uCameraPos.value.copy(cameraPos);

    return cloudDensity;
  }
}
