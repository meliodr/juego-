import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

let streetKit: Promise<THREE.Group> | undefined;

// Keep the original painted panel visible until the authored bay has loaded.
// The fitting belongs to that panel and shares its break, reset and streaming.
export function fitStreetBay(panel: THREE.Object3D, width: number, height: number, wallThickness: number,
  side: number, door: boolean) {
  if (typeof document.createElementNS !== 'function') return;
  const fitting = new THREE.Group();
  fitting.position.set(side * (wallThickness * .5 + .16), 3.5 - height * .5, 0);
  fitting.rotation.y = side * Math.PI / 2;
  panel.add(fitting);
  streetKit ??= import('three/examples/jsm/loaders/GLTFLoader.js').then(async ({GLTFLoader}) =>
    (await new GLTFLoader().loadAsync('./assets/central/shopfronts.glb')).scene);
  void streetKit.then(kit => {
    const tiles = Math.max(1, Math.round(width / 3));
    const bayWidth = width / tiles;
    const entry = Math.floor(tiles / 2);
    const surfaces = new Map<THREE.Material, THREE.BufferGeometry[]>();
    for (let i = 0; i < tiles; i++) {
      const model = kit.getObjectByName(i === entry && door ? 'lobby' : i % 2 === 0 ? 'window' : 'store')!.clone();
      const cornice = kit.getObjectByName('cornice')!.clone();
      const bayHeight = height - 3.5;
      model.position.set(-width * .5 + i * bayWidth, 0, 0);
      model.scale.set(bayWidth / 3, bayHeight * .89 / 3, .9);
      cornice.position.copy(model.position);
      cornice.position.y = bayHeight * .89;
      cornice.scale.set(bayWidth / 3, bayHeight * .11 / .75, .8);
      for (const part of [model, cornice]) {
        part.updateMatrixWorld(true);
        part.traverse(node => {
          if (!(node instanceof THREE.Mesh)) return;
          const pieces = surfaces.get(node.material) ?? [];
          pieces.push(node.geometry.clone().applyMatrix4(node.matrixWorld));
          surfaces.set(node.material, pieces);
        });
      }
    }
    for (const [material, pieces] of surfaces) {
      const geometry = mergeGeometries(pieces);
      const detail = new THREE.Mesh(geometry, material);
      detail.castShadow = detail.receiveShadow = true;
      fitting.add(detail);
      for (const piece of pieces) piece.dispose();
    }
  }).catch(() => { fitting.removeFromParent(); });
}
