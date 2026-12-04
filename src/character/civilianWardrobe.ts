import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import * as THREE from 'three';

const civilianNames = ['Female_Adult_01', 'Male_Adult_04', 'Male_Adult_01'];
const prototypes = new Map<string, Promise<THREE.Group>>();
const distantMeshes = new Map<string, Promise<THREE.BufferGeometry>>();
const loader = new GLTFLoader();

export function civilianWardrobe(seed: number) {
  return civilianNames[seed % civilianNames.length];
}

export async function dressCivilian(name: string) {
  let loading = prototypes.get(name);
  if (!loading) {
    loading = loader.loadAsync('./assets/civiles/' + name + '.glb').then(gltf => gltf.scene);
    prototypes.set(name, loading);
  }
  let distant = distantMeshes.get(name);
  if (!distant) {
    distant = loader.loadAsync('./assets/civiles/' + name + '-lod.glb')
      .then(gltf => (gltf.scene.children[0] as THREE.SkinnedMesh).geometry);
    distantMeshes.set(name, distant);
  }
  const [source, distantGeometry] = await Promise.all([loading, distant]);
  const root = clone(source);
  const model = root.getObjectByName(name) as THREE.SkinnedMesh;
  model.castShadow = model.receiveShadow = true;
  model.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, .95, 0), 1.25);
  const find = (bone: string) => model.skeleton.getBoneByName(bone)!;
  const side = (prefix: string) => ({
    shoulder: find(prefix + 'Shoulder'), elbow: find(prefix + 'Elbow'),
    hip: find(prefix + 'Hip'), knee: find(prefix + 'Knee'), foot: find(prefix + 'Foot'),
  });
  return { root, model, closeGeometry: model.geometry, distantGeometry, hips: find('hips'), torso: find('torso'), head: find('head'),
    left: side('left'), right: side('right'), restHeight: find('hips').position.y };
}
