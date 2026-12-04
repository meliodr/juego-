import * as THREE from 'three';

const hotSurface = { value: new THREE.Vector4(0, 0, 0, 0) };

const airflow = { value: new THREE.Vector3(0,1,0) };
const heatedMaterials = new WeakSet<THREE.MeshStandardMaterial>();

/** Windward plates retain a diffuse ember glow while the surrounding gas cools. */
export function bindAerodynamicHeat(model:THREE.Object3D):void {
  model.traverse(node=>{
    if (!(node instanceof THREE.Mesh)) return;
    for(const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!(material instanceof THREE.MeshStandardMaterial) || heatedMaterials.has(material)) continue;
      heatedMaterials.add(material);
      const previous=material.onBeforeCompile, key=material.customProgramCacheKey();
      material.onBeforeCompile=(shader,renderer)=>{
        previous.call(material,shader,renderer);
        shader.uniforms.uBodyHeat=hotSurface;
        shader.uniforms.uAirflow=airflow;
        shader.fragmentShader='uniform vec4 uBodyHeat; uniform vec3 uAirflow;\n'+shader.fragmentShader;
        shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
          vec3 windView=mat3(viewMatrix)*uAirflow;
          float exposed=smoothstep(-.32,.94,dot(normal,windView));
          totalEmissiveRadiance += vec3(1.,.17,.027)*exposed*uBodyHeat.w*uBodyHeat.w*.86;`);
      };
      material.customProgramCacheKey=()=>key+'/windward';
    }
  });
}

/** Short-range warm spill on exposed rock. Only excavation materials pay for it. */
export function applyFrictionLighting(material: THREE.MeshStandardMaterial): void {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.uHotSurface = hotSurface;
    shader.fragmentShader = 'uniform vec4 uHotSurface;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      if (uHotSurface.w > .025) {
        vec3 towardHeat = (viewMatrix * vec4(uHotSurface.xyz, 1.)).xyz + vViewPosition;
        float distanceSq = dot(towardHeat, towardHeat);
        float falloff = max(0., 1. - distanceSq / 81.);
        float incidence = max(0., dot(normal, towardHeat * inversesqrt(max(.01, distanceSq))));
        totalEmissiveRadiance += vec3(1., .31, .065) * diffuseColor.rgb *
          (uHotSurface.w * 3.8 * incidence * falloff * falloff);
      }`);
  };
  material.customProgramCacheKey = () => previousKey + '/friction-light';
}

/** Thin layer on the leading side of the hero. The open end follows the slipstream. */
export class FrictionSheath {
  private readonly heat = { value: 0 };
  private readonly time = { value: 0 };
  private readonly axis = new THREE.Vector3(0, 1, 0);
  private readonly forward = new THREE.Vector3(0, 0, 1);
  private readonly up = new THREE.Vector3();
  private readonly previous = new THREE.Vector3();
  private contact = 0;
  readonly mesh: THREE.Mesh<THREE.LatheGeometry, THREE.ShaderMaterial>;

  constructor() {
    const profile = [
      [.59, -1.48], [.66, -.92], [.71, -.48], [.72, .03],
      [.67, .48], [.55, .86], [.37, 1.05], [.14, 1.16], [.002, 1.18],
    ].map(([radius, y]) => new THREE.Vector2(radius, y));
    const material = new THREE.ShaderMaterial({
      uniforms: { heat: this.heat, time: this.time },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal, vEye;
        void main() {
          vUv = uv;
          vec4 p = modelViewMatrix * vec4(position, 1.);
          vNormal = normalMatrix * normal;
          vEye = -p.xyz;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        uniform float heat, time;
        varying vec2 vUv;
        varying vec3 vNormal, vEye;
        void main() {
          float y = vUv.y;
          float a = vUv.x * 6.2831853;
          float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vEye))), 1.45);
          float shear = a * 8. + .72 * sin(a * 3. + y * 2.1) + y * 2.2;
          float folds = cos(shear + sin(y * 9. + time * 2.9) * .22);
          float strand = smoothstep(.46, .97, folds);
          float fine = smoothstep(.83,.99,cos(shear * 2. + y * 4. + time * 1.2));
          float breaks = .28 + .72 * smoothstep(-.6,.8,sin(a * 3. - y * 6. - time * 2.2));
          float wake = smoothstep(.02, .37, y + .16 * folds);
          float leading = smoothstep(.52, .89, y);
          float threads = strand * breaks + .25 * fine;
          float opacity = heat * wake * (threads * (.22 + .78 * rim + .23 * leading) + .025 * rim);
          vec3 amber = mix(vec3(1.0,.09,.012), vec3(1.0,.48,.10), heat);
          vec3 color = mix(amber, vec3(1.0,.87,.53), heat * leading * (.28 + .68 * rim));
          gl_FragColor = vec4(color, opacity);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.LatheGeometry(profile, 32), material);
    this.mesh.name = 'Calor por fricción';
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }

  touch(speed: number): void {
    const strength = THREE.MathUtils.smoothstep(speed, 18, 105);
    this.contact = Math.max(this.contact, strength);
    this.heat.value = Math.max(this.heat.value, .73 * strength);
  }

  update(dt: number, position: THREE.Vector3, velocity: THREE.Vector3, airborne: boolean): void {
    // A fast-travel or restore starts a fresh trail in the destination.
    if (this.previous.lengthSq() > 0 && this.previous.distanceToSquared(position) > 60 * 60) {
      this.contact = this.heat.value = 0;
    }
    this.previous.copy(position);
    const speed = velocity.length();
    const aerodynamic = airborne ? THREE.MathUtils.smoothstep(speed, 60, 157) * .95 : 0;
    const target = Math.max(this.contact, aerodynamic);
    this.heat.value = THREE.MathUtils.damp(this.heat.value, target, target > this.heat.value ? 1.8 : 1.18, dt);
    this.contact *= Math.exp(-dt * 3);
    this.mesh.visible = this.heat.value > .025;
    hotSurface.value.w = this.mesh.visible ? this.heat.value : 0;
    if (!this.mesh.visible) return;
    this.time.value = (this.time.value + dt) % 600;
    if (speed > 2) this.forward.copy(velocity).multiplyScalar(1 / speed);
    airflow.value.copy(this.forward);
    this.mesh.quaternion.setFromUnitVectors(this.axis, this.forward);
    this.mesh.scale.set(1, .68 + .32 * this.heat.value, 1);
    this.place(position);
  }

  place(position: THREE.Vector3): void {
    if (!this.mesh.visible) return;
    this.up.copy(position).normalize();
    this.mesh.position.copy(position).addScaledVector(this.up, 1.01);
    hotSurface.value.set(this.mesh.position.x, this.mesh.position.y, this.mesh.position.z, this.heat.value);
  }

  get intensity(): number { return this.heat.value; }
  get contactStrength(): number { return this.contact; }
}
