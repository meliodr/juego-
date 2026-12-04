import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadStreetTree } from './streetCanopy';

// Four views of the actual island crown preserve openings between branches on the skyline.
export async function forestBroadleafCanopies() {
  const [scan, atlas] = await Promise.all([
    loadStreetTree(), new THREE.TextureLoader().loadAsync('./assets/arbolado/copa-vistas.webp'),
  ]);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  const layers: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const sheet = new THREE.PlaneGeometry(2.42, 2.65);
    const uv = sheet.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) {
      uv.setXY(k, (i % 2) * .5 + .001 + uv.getX(k) * .498,
        (i < 2 ? .5 : 0) + .001 + uv.getY(k) * .498);
    }
    if (i < 3) sheet.rotateY(i * Math.PI / 3);
    else sheet.rotateX(-Math.PI / 2).translate(0,.12,0);
    const n = sheet.getAttribute('normal');
    for (let k=0;k<n.count;k++) n.setXYZ(k,0,1,0);
    layers.push(sheet);
  }
  const distant = mergeGeometries(layers)!;
  layers.forEach(part=>part.dispose());
  const distantMaterial = new THREE.MeshLambertMaterial({ map:atlas, alphaTest:.40, side:THREE.DoubleSide });
  distantMaterial.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nif (!gl_FrontFacing) normal = -normal;');
  };
  // Crown transforms are already scaled/rotated for each living tree by WorldLife.
  const detailed = scan.far.geometry.clone().translate(0,-4.93,0).scale(1/2.8,1/2.56,1/2.8);
  const trunk = scan.distantWood.geometry.clone().scale(2.85,.221,2.85).translate(0,-.5,0);
  // Understory grows from many short sprigs. Reuse the photographed leaves at shrub scale.
  const shrub = detailed.clone();
  const positions = shrub.getAttribute('position');
  const middle = new THREE.Vector3(), v = new THREE.Vector3();
  const indices: number[] = [];
  for (let root = 0; root < positions.count; root += 12) {
    middle.set(0,0,0);
    for (let side = 0; side < 4; side++) middle.add(v.fromBufferAttribute(positions,root+side));
    middle.multiplyScalar(.25);
    for (let side = 0; side < 4; side++) {
      v.fromBufferAttribute(positions,root+side).sub(middle).multiplyScalar(1.54).add(middle);
      positions.setXYZ(root+side,v.x,v.y,v.z);
    }
    indices.push(root,root+1,root+2,root,root+2,root+3);
  }
  shrub.setIndex(indices);shrub.computeBoundingSphere();
  return {detailed, detailedMaterial:scan.far.material, distant, distantMaterial, trunk, bark:scan.wood.material, shrub};
}
