import * as THREE from 'three';

const skinMaterialName = 'MI_H01_PielNatural_0';
const fabric = new THREE.Color(0x24303a);

export function fitH01Undersuit(model: THREE.Object3D) {
  let coveredVertices = 0;
  let tuckedVertices = 0;

  model.traverse(object => {
    if (!(object instanceof THREE.SkinnedMesh) || !(object.material instanceof THREE.MeshStandardMaterial) ||
        object.material.name !== skinMaterialName) return;

    // The face primitive also contains an unpainted collar skirt. Work in its bind coordinates,
    // so the garment stays attached when the head and chest move relative to one another.
    const geometry = object.geometry.clone();
    const position = geometry.getAttribute('position');
    const coverage = new Float32Array(position.count);
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      coverage[i] = 1 - THREE.MathUtils.smoothstep(y, 1.553, 1.578);
      if (coverage[i] > 0.98) coveredVertices++;

      // Taper the overlapping front hem into the chest instead of letting it cross the plate.
      // The jaw and the visible upper neck keep their authored positions.
      const z = position.getZ(i);
      const tuck = 0.19 * (1 - THREE.MathUtils.smoothstep(y, 1.488, 1.555)) * Math.max(0, z - 0.025);
      if (tuck > 0.00001) {
        position.setZ(i, z - tuck);
        tuckedVertices++;
      }
    }
    position.needsUpdate = true;
    geometry.setAttribute('h01SuitCoverage', new THREE.BufferAttribute(coverage, 1));
    object.geometry = geometry;

    const material = object.material.clone();
    material.onBeforeCompile = shader => {
      shader.uniforms.h01FabricTint = { value: fabric };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float h01SuitCoverage;\nvarying float vH01SuitCoverage;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvH01SuitCoverage = h01SuitCoverage;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 h01FabricTint;\nvarying float vH01SuitCoverage;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, h01FabricTint, vH01SuitCoverage);')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.92, vH01SuitCoverage);');
    };
    object.material = material;
  });

  if (!coveredVertices) throw new Error('Falta la superficie del cuello del traje H01');
  return { coveredVertices, tuckedVertices };
}
