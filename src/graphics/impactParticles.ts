import * as THREE from 'three';

/** Bake layered, backlit dust into a small sprite once. Each puff still costs one quad. */
export function dustSprite() {
  const size = 96, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + .5) / size * 2 - 1, v = (y + .5) / size * 2 - 1;
    const wisps = Math.sin(u*9.2 + Math.sin(v*6.5))*Math.cos(v*8.1-u*3)
      + .46*Math.sin(v*19.3 + u*12.4 + Math.cos(u*12));
    const edge = Math.hypot(u + .047*Math.sin(v*13), v + .056*Math.cos(u*9)) + wisps*.075;
    const density = 1 - THREE.MathUtils.smoothstep(edge,.06,.94);
    const index = (y*size+x)*4;
    data[index] = data[index+1] = data[index+2] = Math.round(255*(.76+.11*wisps+.09*v));
    data[index+3] = Math.round(255*density*density*(.82+.1*wisps));
  }
  const texture = new THREE.DataTexture(data,size,size);
  texture.minFilter = THREE.LinearMipMapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

/** Camera-facing quads share one draw per blend mode, even during a collapse. */
export class ImpactParticleBatch {
  public readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly centers: THREE.InstancedBufferAttribute;
  private readonly tints: THREE.InstancedBufferAttribute;
  private readonly streaks?: THREE.InstancedBufferAttribute;
  private readonly bounds = new THREE.Box3();
  private maxRadius = 0;
  private used = 0;

  constructor(capacity: number, additive: boolean, softMap: THREE.Texture) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.boundingSphere = new THREE.Sphere();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setAttribute('uv', quad.attributes.uv);
    this.centers = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.tints = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('centerSize', this.centers);
    geometry.setAttribute('tintOpacity', this.tints);
    if (additive) {
      this.streaks = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('streak', this.streaks);
    }

    const material = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), softMap: { value: softMap } },
      fog: true, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `
        #include <fog_pars_vertex>
        attribute vec4 centerSize, tintOpacity;
        ${additive ? 'attribute vec3 streak;' : ''}
        varying vec2 vUv;
        varying vec4 vTint;
        void main() {
          vUv = uv;
          vTint = tintOpacity;
          vec4 mvPosition = viewMatrix * vec4(centerSize.xyz, 1.);
          ${additive ? `
            vec2 tail = (viewMatrix * vec4(streak, 0.)).xy;
            float span = length(tail);
            vec2 along = span > .001 ? tail / span : vec2(0.,1.);
            mvPosition.xy += vec2(along.y, -along.x) * position.x * centerSize.w
              + along * position.y * (centerSize.w + span);` : 'mvPosition.xy += position.xy * centerSize.w;'}
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        #include <fog_pars_fragment>
        uniform sampler2D softMap;
        varying vec2 vUv;
        varying vec4 vTint;
        void main() {
          vec4 sprite = texture2D(softMap, vUv);
          gl_FragColor = vec4(vTint.rgb * ${additive ? '1.' : 'sprite.r'}, vTint.a * sprite.a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = additive ? 'Chispas de impacto' : 'Polvo y vapor de impacto';
    this.mesh.visible = false;
  }

  begin(): void {
    this.used = 0;
    this.maxRadius = 0;
    this.bounds.makeEmpty();
  }

  push(position: THREE.Vector3, size: number, color: THREE.Color, opacity: number, streak: THREE.Vector3): void {
    this.centers.setXYZW(this.used, position.x, position.y, position.z, size);
    this.tints.setXYZW(this.used, color.r, color.g, color.b, opacity);
    this.bounds.expandByPoint(position);
    this.streaks?.setXYZ(this.used, streak.x, streak.y, streak.z);
    this.maxRadius = Math.max(this.maxRadius, size * Math.SQRT1_2 + (this.streaks ? streak.length() * .5 : 0));
    this.used++;
  }

  finish(): void {
    this.mesh.geometry.instanceCount = this.used;
    this.mesh.visible = this.used > 0;
    if (this.used === 0) return;
    const sphere = this.mesh.geometry.boundingSphere!;
    this.bounds.getBoundingSphere(sphere);
    sphere.radius += this.maxRadius;
    this.centers.clearUpdateRanges();
    this.tints.clearUpdateRanges();
    this.centers.addUpdateRange(0, this.used * 4);
    this.tints.addUpdateRange(0, this.used * 4);
    this.centers.needsUpdate = this.tints.needsUpdate = true;
    if (this.streaks) {
      this.streaks.clearUpdateRanges();
      this.streaks.addUpdateRange(0, this.used * 3);
      this.streaks.needsUpdate = true;
    }
  }
}
