import * as THREE from 'three';
import { getProceduralTextures } from '../graphics/textures';
import { setFacadeDaylight } from '../graphics/cityFacade';
import { makeSkyReflection, makeTerrainGrain } from '../graphics/landscapeTextures';
import { GameSettings } from '../types';
import { SunShadow } from '../graphics/sunShadow';
import { buildSphericalOcean, type OceanUniforms } from './ocean';
import {
  PLANET_RADIUS,
  createTerrainGeometry,
  SEA_LEVEL,
  WorldClock,
  clamp,
  getPlanetElevation,
  getUpAt,
  latLonToDir,
  smoothstep,
} from './planet';

export interface CloudVolume {
  dir: THREE.Vector3;
  altitude: number;
  rx: number;
  ry: number;
  rz: number;
  group: THREE.Group;
  driftSpeedRad: number;
}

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
    uWindTime: { value: number };
  };

  private planetMesh: THREE.Mesh;
  private waterMesh: THREE.Mesh;
  private waterUniforms: OceanUniforms;

  private clouds: CloudVolume[] = [];
  private cloudGroup = new THREE.Group();
  private baseFogDensity = 0.00048;
  private dayFogColor = new THREE.Color(0xb9cedf);
  private sunsetFogColor = new THREE.Color(0xd6a280);
  private nightFogColor = new THREE.Color(0x1b2738);
  private cloudFogColor = new THREE.Color(0xeef3f8);
  private highAltFogColor = new THREE.Color(0x88b6e6);

  private readonly _upScratch = new THREE.Vector3();
  private readonly _colTmp = new THREE.Color();
  private readonly skyReflection = makeSkyReflection();
  private readonly terrainDetail = { value: 1 };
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
      uWindTime: { value: 0 },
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
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uUpDir;
        uniform float uAltitude;
        uniform float uCloudTint;
        uniform float uSkyDetail;
        uniform float uWindTime;
        varying vec3 vWorldDir;

        float skyHash(vec2 p) {
          vec3 q = fract(vec3(p.xyx) * 0.1031);
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }

        float skyNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x),
            mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x), f.y);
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

          if (dayT < 0.2 && h > 0.07 && uSkyDetail > 0.0) {
            vec2 stars = vec2(atan(dir.z, dir.x) * 197.0, asin(dir.y) * 210.0);
            vec2 tile = floor(stars);
            float randomStar = skyHash(tile);
            vec2 offset = vec2(skyHash(tile + 43.2), skyHash(tile + 87.3)) * 0.62 + 0.19;
            float flare = 1.0 - smoothstep(0.02, 0.13, length(fract(stars) - offset));
            float visible = smoothstep(.988, 1.0, randomStar) * (1.0 - dayT * 5.0) * smoothstep(.07, .37, h);
            col += vec3(0.64, 0.76, 1.0) * flare * visible;
          }

          if (uSkyDetail > 0.0 && h > -0.015) {
            // A distant cloud layer with finer upper wisps, distinct from the fly-through clouds.
            vec3 east = normalize(cross(abs(up.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0), up));
            vec3 north = cross(up, east);
            vec2 footprint = vec2(dot(dir, east), dot(dir, north)) / (h + 0.32);
            vec2 p = footprint * vec2(1.95, 2.65) + vec2(8.1 + uWindTime * 0.012, 17.8);
            float lower = skyNoise(p);
            float billows = skyNoise(p * 2.48 + 4.7);
            float edge = skyNoise(p * 7.40 + 9.2);
            float mass = lower * 0.49 + billows * 0.32 + edge * 0.19;
            float bank = smoothstep(0.49, 0.72, mass);
            float wisps = smoothstep(0.56, 0.84, skyNoise(p * vec2(0.90, 2.33) + 27.3));
            float clouds = clamp(bank * 0.94 + wisps * 0.21, 0.0, 1.0);
            float coverage = clouds * smoothstep(-0.015, 0.19, h);
            vec3 shadow = mix(vec3(0.13, 0.17, 0.27), vec3(0.56, 0.65, 0.76), dayT);
            vec3 light = mix(vec3(0.73, 0.43, 0.40), vec3(0.98, 0.97, 0.94), dayT);
            light = mix(light, vec3(1.0, 0.73, 0.53), afterglow * (0.20 + sunSide * 0.49));
            float glow = clamp(0.33 + bank * 0.29 + (billows - lower) * 0.27 + pow(sunDot, 4.0) * 0.40, 0.0, 1.0);
            col = mix(col, mix(shadow, light, glow), coverage);
            sunDisc *= 1.0 - coverage;
          }
          col += vec3(1.0, 0.95, 0.85) * sunDisc;
          col = mix(col, vec3(0.90, 0.93, 0.96), uCloudTint * 0.72 * (0.35 + 0.65 * dayT));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(2800, 32, 20), skyMat);
    this.skyMesh.renderOrder = 50;
    scene.add(this.skyMesh);

    // 2. Continuous Spherical Planet Base Terrain Mesh (zero physical or visual holes!)
    this.planetMesh = this.buildPlanetMesh();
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
    this.buildClouds();
    scene.add(this.cloudGroup);
  }

  private buildPlanetMesh(): THREE.Mesh {
    const geo = createTerrainGeometry();
    const pos = geo.attributes.position;
    const normals = geo.attributes.normal;
    const surfaceNormal = new THREE.Vector3();
    const grainMap = makeTerrainGrain();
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
      shader.fragmentShader = 'varying vec3 vTerrainWorld;\nvarying float vStoneCover;\nuniform sampler2D uTerrainGrain;\nuniform float uTerrainDetail;\n' + shader.fragmentShader;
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
          float layer = (length(vTerrainWorld)-1400.0)*.133 + grainRock*1.8
            + sin(vTerrainWorld.x*.021+vTerrainWorld.z*.032)*.62;
          float band = 1.0-smoothstep(.12,.27,abs(fract(layer)-.49));
          cliff = vStoneCover * ((grainRock-.5)*.68 + (band-.24)*.085);
        }
        diffuseColor.rgb *= 1.0 + broad * .055 + meadow * .115 + (grain - 0.5) * .49 * detailFade + cliff;`);
    };
    mat.customProgramCacheKey = () => 'terrain-v53';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    return mesh;
  }

  private buildClouds(): void {
    const tex = getProceduralTextures().cloudPuff;
    const rng = (() => {
      let s = 4219;
      return () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
    })();

    for (let i = 0; i < 42; i++) {
      const lat = -82 + rng() * 164;
      const lon = -180 + rng() * 360;
      const dir = latLonToDir(lat, lon);
      const altitude = 155 + rng() * 210;
      const grp = new THREE.Group();
      const puffCount = 5 + Math.floor(rng() * 4);
      const scale = 0.95 + rng() * 0.75;

      for (let p = 0; p < puffCount; p++) {
        const mat = new THREE.SpriteMaterial({
          map: tex,
          color: p < 2 ? 0xfffcf7 : 0xdbe5f0,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          fog: true,
        });
        const sp = new THREE.Sprite(mat);
        sp.position.set((rng() - 0.5) * 58 * scale, (rng() - 0.5) * 12 * scale, (rng() - 0.5) * 44 * scale);
        const s = (42 + rng() * 32) * scale;
        sp.scale.set(s * 1.32, s * 0.88, 1);
        grp.add(sp);
      }

      grp.position.copy(dir).multiplyScalar(PLANET_RADIUS + altitude);
      this.cloudGroup.add(grp);
      this.clouds.push({
        dir,
        altitude,
        rx: 46 * scale,
        ry: 24 * scale,
        rz: 46 * scale,
        group: grp,
        driftSpeedRad: (0.4 + rng() * 0.7) / PLANET_RADIUS,
      });
    }
  }

  public applySettings(settings: GameSettings): void {
    this.scene.environment = settings.quality === 'baja' ? null : this.skyReflection;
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
    return { shadow: this.sunShadow.snapshot(), fog: this.fog.density, sun: this.sunLight.intensity,
      sky: this.hemiLight.intensity };
  }

  public getCloudDensityAt(pos: THREE.Vector3): number {
    let maxD = 0;
    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      const cx = cl.dir.x * (PLANET_RADIUS + cl.altitude);
      const cy = cl.dir.y * (PLANET_RADIUS + cl.altitude);
      const cz = cl.dir.z * (PLANET_RADIUS + cl.altitude);
      const dx = (pos.x - cx) / cl.rx;
      const dy = (pos.y - cy) / cl.ry;
      const dz = (pos.z - cz) / cl.rz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 1.35) {
        const density = 1 - smoothstep(0.18, 1.35, d2);
        if (density > maxD) maxD = density;
      }
    }
    return clamp(maxD, 0, 1);
  }

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3, cameraPos: THREE.Vector3, clock?: WorldClock): number {
    this.skyMesh.position.copy(cameraPos);

    if (clock) {
      clock.getSunDir(this.sunDir);
    }

    getUpAt(playerPos, this._upScratch);
    const altitude = Math.max(0, playerPos.length() - PLANET_RADIUS);
    const localSunElev = this.sunDir.dot(this._upScratch);
    const dayT = smoothstep(-0.18, 0.25, localSunElev);
    const duskT = clamp(1 - Math.abs(localSunElev) * 4.5, 0, 1);

    const terrainAltitude = getPlanetElevation(this._upScratch);
    const clearance = Math.max(0, playerPos.length() - PLANET_RADIUS - Math.max(SEA_LEVEL, terrainAltitude));
    const cloudDensity = Math.max(this.getCloudDensityAt(playerPos), this.getCloudDensityAt(cameraPos) * 0.85);
    const sunlightT = smoothstep(-0.045, 0.24, localSunElev);
    this.incomingLight.copy(this._upScratch).lerp(this.sunDir, smoothstep(-0.075, 0.025, localSunElev)).normalize();
    this.sunShadow.update(playerPos, this.incomingLight, clearance, localSunElev);
    this.sunLight.intensity = THREE.MathUtils.lerp(0.21, 3.05, sunlightT) * (1 - cloudDensity * 0.50);
    this.sunLight.color.copy(this.sunlightNight).lerp(this.sunlightDay, smoothstep(0.05, 0.60, sunlightT))
      .lerp(this.sunlightDusk, duskT * 0.74);
    setFacadeDaylight(sunlightT);

    this.skyOrientation.setFromUnitVectors(this.worldUp, this._upScratch);
    this.scene.environmentRotation.setFromQuaternion(this.skyOrientation);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.14, 0.72, dayT);

    this.hemiLight.position.copy(this._upScratch);
    this.hemiLight.color.copy(this.paintSkyNight).lerp(this.paintSkyDay, dayT).lerp(this.paintSkyDusk, duskT * 0.29);
    this.hemiLight.groundColor.copy(this.bounceCool).lerp(this.bounceForest, smoothstep(1, 17, terrainAltitude))
      .lerp(this.bounceWater, 1 - smoothstep(SEA_LEVEL - 4, SEA_LEVEL + 5, terrainAltitude));
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.56, 0.98, dayT) + cloudDensity * 0.19;
    this.ambientLight.intensity = THREE.MathUtils.lerp(0.12, 0.17, dayT);
    this.fillLight.target.position.copy(playerPos);
    this.fillLight.target.updateMatrixWorld();
    this.fillLight.position.copy(playerPos).addScaledVector(this._upScratch, 90);
    this.fillLight.intensity = THREE.MathUtils.lerp(0.28, 0.40, dayT);

    // Rotate clouds gently around Y axis
    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      const ang = cl.driftSpeedRad * dt;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const nx = cl.dir.x * c - cl.dir.z * s;
      const nz = cl.dir.x * s + cl.dir.z * c;
      cl.dir.set(nx, cl.dir.y, nz).normalize();
      cl.group.position.copy(cl.dir).multiplyScalar(PLANET_RADIUS + cl.altitude);
    }

    const altClear = smoothstep(90, 420, altitude);

    this.skyUniforms.uSunDir.value.copy(this.sunDir);
    this.skyUniforms.uUpDir.value.copy(this._upScratch);
    this.skyUniforms.uAltitude.value = altitude;
    this.skyUniforms.uCloudTint.value = cloudDensity;
    this.skyUniforms.uWindTime.value = elapsed;

    const clearDensity = this.baseFogDensity * (1.45 - altClear * 0.90 + duskT * 0.15);
    const targetDensity = clearDensity + cloudDensity * 0.0085;
    this.fog.density = THREE.MathUtils.lerp(this.fog.density, targetDensity, Math.min(1, dt * 4.5));

    this._colTmp.copy(this.nightFogColor).lerp(this.dayFogColor, dayT);
    this._colTmp.lerp(this.sunsetFogColor, duskT * 0.45);
    this._colTmp.lerp(this.highAltFogColor, altClear * 0.55 * dayT);
    this._colTmp.lerp(this.cloudFogColor, cloudDensity * 0.92);
    this.fog.color.lerp(this._colTmp, Math.min(1, dt * 4.5));

    this.waterUniforms.uTime.value = elapsed;
    this.waterUniforms.uSunDir.value.copy(this.sunDir);
    this.waterUniforms.uCameraPos.value.copy(cameraPos);

    return cloudDensity;
  }
}
