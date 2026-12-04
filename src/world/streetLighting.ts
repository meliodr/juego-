import * as THREE from 'three';
import { getProceduralTextures } from '../graphics/textures';
import type { DestructibleItem, DestructibleSystem } from './destructibles';
import { placeOnSphere } from './planet';
import type { RegionRuntime } from './regionManager';

const LAMPS = [
  [-1, -174], [1, -159], [-1, -143], [1, -127], [-1, -111], [1, -95], [-1, -79], [1, -31],
] as const;

/** The avenue shades its own surfaces, including the junctions between road sections. */
export class StreetLighting {
  private readonly group = new THREE.Group();
  private readonly lamps: { fixture: DestructibleItem; glow: THREE.Sprite; spot: THREE.Vector4 }[] = [];
  private readonly night = { value: 0 };
  private readonly wetness = {value:0};
  private readonly time = {value:0};
  private readonly bulbMaterial: THREE.SpriteMaterial;

  constructor(private readonly region: RegionRuntime, destructibles: DestructibleSystem,
    avenueMaterials: readonly THREE.MeshStandardMaterial[]) {
    const softLight = getProceduralTextures().softParticle;
    this.bulbMaterial = new THREE.SpriteMaterial({
      map: softLight, color: 0xffd0a0, depthWrite: false, transparent: true,
      blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.group.name = 'Iluminación de la avenida';
    this.group.visible = false;
    this.region.group.add(this.group);

    const frame = region.def.frame;
    for (const [index, [side, z]] of LAMPS.entries()) {
      const id = `central_lamp_v52_${index}`;
      const x = side * 12.4;
      destructibles.addStreetPropOnFrame(frame, 'central', id, 'central', 'lamp', x, .24, z, side > 0 ? Math.PI : 0);
      const fixture = destructibles.items.get(id)!;
      const glow = new THREE.Sprite(this.bulbMaterial);
      glow.position.set(1.2, 6.02, 0).applyQuaternion(fixture.baseQuat).add(fixture.basePos);
      glow.scale.set(1.25, 1.25, 1);
      this.group.add(glow);
      const center = new THREE.Vector3();
      placeOnSphere(frame, x - side * 5.8, 1.7, z, center);
      this.lamps.push({ fixture, glow, spot: new THREE.Vector4(center.x, center.y, center.z, 1) });
    }

    const spots = { value: this.lamps.map(lamp => lamp.spot) };
    for (const material of avenueMaterials) {
      const surfaceShader = material.onBeforeCompile.bind(material);
      material.onBeforeCompile = (shader, renderer) => {
        surfaceShader(shader, renderer);
        shader.uniforms.uAvenueNight = this.night;
        shader.uniforms.uPavementWet = this.wetness;
        shader.uniforms.uRainTime = this.time;
        shader.uniforms.uAvenueLamps = spots;
        shader.vertexShader = 'varying vec3 vAvenueWorld;\n' + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvAvenueWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = `varying vec3 vAvenueWorld;
          uniform float uAvenueNight,uPavementWet,uRainTime;
          uniform vec4 uAvenueLamps[${LAMPS.length}];\n` + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          vec3 street=vAvenueWorld;
          float hollows=.5+.22*sin(dot(street,vec3(.19,.28,.15)))+.15*cos(dot(street,vec3(.37,-.17,.55)))+.09*sin(dot(street,vec3(1.4,.51,.93)));
          float film=uPavementWet*smoothstep(.12,.80,hollows);
          diffuseColor.rgb*=1.-film*.42;
          roughnessFactor=mix(roughnessFactor,.14,film*.95);`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
          if(film>.19 && distance(cameraPosition,street)<32.){
            vec2 local=street.xy+street.z*vec2(.45,-.72);
            vec2 cell=floor(local*2.7), delta=fract(local*2.7)-.5;
            float phase=fract(uRainTime*.87+fract(sin(dot(cell,vec2(12.98,78.23)))*4375.54));
            float ring=(1.-smoothstep(.018,.075,abs(length(delta)-phase*.48)))*(1.-phase);
            normal=normalize(normal+film*.095*ring*(dFdx(-vViewPosition)*delta.x+dFdy(-vViewPosition)*delta.y));
          }`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uAvenueNight > 0.015) {
            float spill = 0.0;
            for (int i = 0; i < ${LAMPS.length}; i++) {
              float distanceFromLamp = length(vAvenueWorld - uAvenueLamps[i].xyz);
              float halo = 1.0 - smoothstep(0.5, 12.0, distanceFromLamp);
              spill += halo * halo * uAvenueLamps[i].w;
            }
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.66, 0.32) * spill * uAvenueNight * 1.72;
          }`);
      };
    }
  }

  public update(sunDirection: THREE.Vector3,rain=0,dt=0,elapsed=0): void {
    this.wetness.value=THREE.MathUtils.damp(this.wetness.value,rain,rain>this.wetness.value ? .52 : .095,dt);
    this.time.value=elapsed;
    const sunlight = sunDirection.dot(this.region.def.centerDir);
    const intensity = 1 - THREE.MathUtils.smoothstep(sunlight, -.20, .10);
    this.night.value = intensity;
    this.group.visible = intensity > .015;
    if (!this.group.visible || !this.region.loaded) return;
    this.bulbMaterial.opacity = intensity * .88;
    for (const { fixture, glow, spot } of this.lamps) {
      glow.visible = !fixture.broken;
      spot.w = fixture.broken ? 0 : 1;
    }
  }

  public getState() {
    return {
      enabled: this.group.visible && this.region.loaded,
      wetness: this.wetness.value,
      lamps: this.lamps.map(({ fixture, glow }) => ({
        id: fixture.id, broken: fixture.broken, glowing: this.group.visible && this.region.loaded && glow.visible,
      })),
    };
  }
}
