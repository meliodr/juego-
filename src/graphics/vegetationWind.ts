import * as THREE from 'three';

const seconds = {value: 0};
const speed = {value: .45};
const flow = {value: new THREE.Vector3(.80, .18, -.55).normalize()};

/** Shared global air current, projected onto each plant's local tangent plane in the shader. */
export function setVegetationWind(elapsedSeconds: number, strength: number, direction: THREE.Vector3) {
  seconds.value = elapsedSeconds;
  speed.value = THREE.MathUtils.clamp(strength, 0, 1);
  if (direction.lengthSq() > 1e-8) flow.value.copy(direction).normalize();
}

type Plant = 'herb' | 'canopy' | 'street' | 'frond';
export function animateVegetation<M extends THREE.Material>(material: M, plant: Plant, flexibility = 1): M {
  const previous = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  const weight = {
    herb: 'clamp(position.y,0.,1.6)*clamp(position.y*1.8,0.,1.)',
    canopy: 'smoothstep(-1.15,1.15,position.y)*.6+min(length(position.xz),1.6)*.24',
    street: 'smoothstep(1.4,7.4,position.y)',
    frond: 'smoothstep(.12,2.85,length(position.xz))',
  }[plant];
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader,renderer);
    shader.uniforms.uPlantSeconds = seconds;
    shader.uniforms.uPlantStrength = speed;
    shader.uniforms.uPlantFlow = flow;
    shader.vertexShader = 'uniform float uPlantSeconds; uniform float uPlantStrength; uniform vec3 uPlantFlow;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      mat4 plantBasis = modelMatrix;
      #ifdef USE_INSTANCING
        plantBasis = modelMatrix * instanceMatrix;
      #endif
      vec3 plantRoot = plantBasis[3].xyz;
      vec3 plantUp = normalize(plantRoot + vec3(0.,.0001,0.));
      vec3 plantFlow = uPlantFlow - plantUp * dot(plantUp,uPlantFlow);
      float wave = dot(plantRoot, uPlantFlow)*.105 - uPlantSeconds*1.33;
      float gust = .56 + .29*sin(wave) + .15*sin(wave*.59+uPlantSeconds*.18);
      float leaf = sin(wave*2.1+position.x*2.7+position.z*2.2)*.12;
      float offset = uPlantStrength * ${flexibility.toFixed(3)} * (${weight}) * (gust+leaf);
      vec3 windWorld = plantFlow * offset;
      // Transform the displacement back to local metres, including anisotropic instance scale.
      vec3 axisX=plantBasis[0].xyz, axisY=plantBasis[1].xyz, axisZ=plantBasis[2].xyz;
      transformed += vec3(dot(axisX,windWorld),dot(axisY,windWorld),dot(axisZ,windWorld)) /
        max(vec3(dot(axisX,axisX),dot(axisY,axisY),dot(axisZ,axisZ)),vec3(.00001));`);
  };
  material.customProgramCacheKey = () => key + '-wind-' + plant + '-' + flexibility;
  return material;
}
