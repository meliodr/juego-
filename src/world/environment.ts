import * as THREE from 'three';
import { getProceduralTextures } from '../graphics/textures';
import { GameSettings } from '../types';
import {
  PLANET_RADIUS,
  TERRAIN_HEIGHT_SEGMENTS,
  TERRAIN_WIDTH_SEGMENTS,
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
  };

  private planetMesh: THREE.Mesh;
  private waterMesh: THREE.Mesh;
  private waterUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uCameraPos: { value: THREE.Vector3 };
  };

  private clouds: CloudVolume[] = [];
  private cloudGroup = new THREE.Group();
  private baseFogDensity = 0.00048;
  private dayFogColor = new THREE.Color(0xc2d5e8);
  private sunsetFogColor = new THREE.Color(0xdba57e);
  private nightFogColor = new THREE.Color(0x1b2738);
  private cloudFogColor = new THREE.Color(0xeef3f8);
  private highAltFogColor = new THREE.Color(0x88b6e6);

  private readonly _upScratch = new THREE.Vector3();
  private readonly _colTmp = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.fog = new THREE.FogExp2(this.dayFogColor.getHex(), this.baseFogDensity);
    scene.fog = this.fog;

    this.sunLight = new THREE.DirectionalLight(0xfff1dc, 2.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1536, 1536);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 480;
    const d = 125;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.04;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xaad0f5, 0x70675c, 1.08);
    scene.add(this.hemiLight);
    scene.add(new THREE.AmbientLight(0xb5c4d4,0.26));

    this.fillLight = new THREE.DirectionalLight(0x9bc4eb, 0.62);
    scene.add(this.fillLight);
    scene.add(this.fillLight.target);

    // 1. Spherical Sky Shell (oriented to local camera surface normal uUpDir)
    this.skyUniforms = {
      uSunDir: { value: this.sunDir.clone() },
      uUpDir: { value: new THREE.Vector3(0, 0, 1) },
      uAltitude: { value: 0 },
      uCloudTint: { value: 0 },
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
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          vec3 up = normalize(uUpDir);
          vec3 sun = normalize(uSunDir);
          float h = clamp(dot(dir, up), -0.25, 1.0);
          float sunElev = dot(sun, up);
          float dayT = smoothstep(-0.18, 0.25, sunElev);
          float duskT = clamp(1.0 - abs(sunElev) * 4.5, 0.0, 1.0);
          float altT = clamp(uAltitude / 480.0, 0.0, 1.0);

          vec3 zenithDay = mix(vec3(0.14, 0.39, 0.74), vec3(0.05, 0.17, 0.45), altT);
          vec3 horizonDay = mix(vec3(0.84, 0.89, 0.94), vec3(0.64, 0.78, 0.92), altT);
          vec3 zenithNight = vec3(0.04, 0.07, 0.14);
          vec3 horizonNight = vec3(0.11, 0.16, 0.25);

          vec3 zenith = mix(zenithNight, zenithDay, dayT);
          vec3 horizon = mix(horizonNight, horizonDay, dayT);
          horizon = mix(horizon, vec3(0.88, 0.56, 0.38), duskT * 0.58);

          vec3 col = mix(horizon, zenith, smoothstep(-0.04, 0.65, h));
          float sunDot = max(dot(dir, sun), 0.0);
          float mie = pow(sunDot, 7.0) * 0.34 + pow(sunDot, 48.0) * 0.42;
          float sunDisc = smoothstep(0.9985, 0.9996, sunDot) * 2.1 * smoothstep(-0.08, 0.1, sunElev);
          col += vec3(1.0, 0.85, 0.65) * mie * dayT;
          col += vec3(1.0, 0.96, 0.88) * sunDisc;
          col = mix(col, vec3(0.90, 0.93, 0.96), uCloudTint * 0.72 * (0.35 + 0.65 * dayT));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(2800, 32, 20), skyMat);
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
    this.waterMesh = this.buildSphericalWaterMesh();
    scene.add(this.waterMesh);

    // 4. Clouds orbiting planet shell
    this.buildClouds();
    scene.add(this.cloudGroup);
  }

  private buildPlanetMesh(): THREE.Mesh {
    const geo = createTerrainGeometry();
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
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
      const stoneCover = smoothstep(32, 51, elev);
      const grassCover = smoothstep(1.2, 4.2, elev);
      landColor.copy(prairie).lerp(woodland, smoothstep(0.04, 0.62, humid));
      landColor.lerp(scrub, 0.85 * (1 - smoothstep(-0.61, -0.17, humid)));
      landColor.lerp(upland, smoothstep(17, 32, elev) * 0.58);
      landColor.lerp(rock, stoneCover);
      landColor.lerp(snow, cold * smoothstep(2, 22, elev));
      cTmp.copy(oceanFloor).lerp(shore, smoothstep(-3.5, 0.8, elev)).lerp(landColor, grassCover);
      const variation = 0.96 + 0.055 * Math.sin(dir.x * 61 + dir.z * 53) * Math.cos(dir.y * 37);
      cTmp.multiplyScalar(variation);
      colors[i * 3] = cTmp.r;
      colors[i * 3 + 1] = cTmp.g;
      colors[i * 3 + 2] = cTmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.04,
    });
    mat.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec3 vTerrainWorld;\n'+shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nvTerrainWorld=(modelMatrix*vec4(transformed,1.0)).xyz;');
      shader.fragmentShader='varying vec3 vTerrainWorld;\n'+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
        float grain=sin(vTerrainWorld.x*1.7+sin(vTerrainWorld.z*2.1))*sin(vTerrainWorld.y*2.4+vTerrainWorld.z);
        float patches=sin(vTerrainWorld.x*.09+vTerrainWorld.y*.05)*cos(vTerrainWorld.z*.08);
        float detailFade=1.0-smoothstep(20.0,90.0,length(cameraPosition-vTerrainWorld));
        diffuseColor.rgb*=0.96+grain*.045*detailFade+patches*.055;`);
    };
    mat.customProgramCacheKey = () => 'terrain-v49';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildSphericalWaterMesh(): THREE.Mesh {
    // Reuse the angular vertices of the terrain so depth crosses zero on the same coastline.
    const geo = new THREE.SphereGeometry(PLANET_RADIUS + SEA_LEVEL, TERRAIN_WIDTH_SEGMENTS, TERRAIN_HEIGHT_SEGMENTS);
    const pos = geo.attributes.position;
    const depthAttr = new Float32Array(pos.count);
    const dir = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
      const elev = getPlanetElevation(dir);
      depthAttr[i] = SEA_LEVEL - elev;
    }
    geo.setAttribute('aDepth', new THREE.BufferAttribute(depthAttr, 1));
    const index = geo.index!;
    const coastalTriangles: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
      // These inland triangles are entirely below the shader's discard threshold.
      if (Math.max(depthAttr[a], depthAttr[b], depthAttr[c]) >= -0.19) coastalTriangles.push(a, b, c);
    }
    geo.setIndex(coastalTriangles);

    const waterMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: this.waterUniforms,
      vertexShader: `
        attribute float aDepth;
        uniform float uTime;
        varying vec3 vWorldPos;
        varying vec3 vNormalDir;
        varying float vDepth;
        void main() {
          vDepth = aDepth;
          vec3 n = normalize(position);
          vNormalDir = n;
          float swell = sin(position.x * 0.04 + uTime * 1.1) * 0.16
                      + cos(position.z * 0.04 - uTime * 0.9) * 0.14;
          vec3 displaced = position + n * swell * clamp(aDepth * 0.35, 0.0, 1.0);
          vec4 wp = modelMatrix * vec4(displaced, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uCameraPos;
        varying vec3 vWorldPos;
        varying vec3 vNormalDir;
        varying float vDepth;
        void main() {
          if (vDepth < -0.18) discard;
          vec3 baseN = normalize(vNormalDir);
          vec3 ripple=vec3(sin(vWorldPos.z*.48+uTime*1.7),cos(vWorldPos.x*.39-uTime*1.3),sin(vWorldPos.y*.43+uTime));
          ripple-=baseN*dot(ripple,baseN);
          float rippleFade=1.0-smoothstep(160.0,700.0,length(uCameraPos-vWorldPos));
          vec3 N = normalize(baseN+ripple*.065*rippleFade);
          vec3 V = normalize(uCameraPos - vWorldPos);
          vec3 L = normalize(uSunDir);
          float dayT = smoothstep(-0.15, 0.25, dot(N, L));

          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
          float depthT = clamp(vDepth / 10.0, 0.0, 1.0);

          vec3 shallowCol = vec3(0.09, 0.56, 0.62) * (0.28 + 0.72 * dayT);
          vec3 deepCol = vec3(0.03, 0.15, 0.34) * (0.25 + 0.75 * dayT);
          vec3 col = mix(shallowCol, deepCol, depthT);

          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 90.0) * 1.2 * dayT;
          col += vec3(0.50, 0.72, 0.90) * clamp(fresnel * 0.55, 0.0, 0.6) * (0.3 + 0.7 * dayT);
          col += vec3(1.0, 0.92, 0.80) * spec;

          float foam = (1.0 - smoothstep(0.25, 1.8, vDepth)) * smoothstep(-0.1, 0.28, vDepth);
          float alongShore = sin(vWorldPos.z * .34 + vWorldPos.x * .28 + vWorldPos.y * .42);
          float surfLine = sin(vDepth * 5.0 - uTime * 2.15 + alongShore * 1.1) * 0.5 + 0.5;
          col = mix(col, vec3(0.88, 0.94, 0.98) * (0.36 + 0.64 * dayT), foam * (0.25 + 0.42 * surfLine));

          float alpha = smoothstep(-0.15, 0.53, vDepth);
          gl_FragColor = vec4(col, clamp(0.76 + depthT * 0.22, 0.0, 0.96) * alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, waterMat);
    mesh.renderOrder = 2;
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

    // Light rig follows player's tangent frame cleanly so shadows & daylight work at poles and equator
    this.sunLight.target.position.copy(playerPos);
    const sunActiveDir = localSunElev > -0.1 ? this.sunDir : this._upScratch;
    this.sunLight.position.copy(playerPos).addScaledVector(sunActiveDir, 220);
    this.sunLight.intensity = THREE.MathUtils.lerp(0.65, 2.55, dayT);
    this.sunLight.color.setHex(dayT > 0.2 ? 0xfff1dc : 0x7ba0d6).lerp(new THREE.Color(0xff9d5c), duskT * 0.65);

    this.hemiLight.position.copy(this._upScratch);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.65, 1.65, dayT);
    this.fillLight.target.position.copy(playerPos);
    this.fillLight.target.updateMatrixWorld();
    this.fillLight.position.copy(playerPos).addScaledVector(this._upScratch, 90);
    this.fillLight.intensity = THREE.MathUtils.lerp(0.45, 0.62, dayT);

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

    const cloudDensity = Math.max(this.getCloudDensityAt(playerPos), this.getCloudDensityAt(cameraPos) * 0.85);
    const altClear = smoothstep(90, 420, altitude);

    this.skyUniforms.uSunDir.value.copy(this.sunDir);
    this.skyUniforms.uUpDir.value.copy(this._upScratch);
    this.skyUniforms.uAltitude.value = altitude;
    this.skyUniforms.uCloudTint.value = cloudDensity;

    const clearDensity = this.baseFogDensity * (1 - altClear * 0.56);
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
