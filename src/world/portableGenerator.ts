import * as THREE from 'three';
import { disposeOwnedHierarchy } from '../graphics/dispose';
import type { CarryContacts } from '../types';
import type { DestructibleSystem } from './destructibles';
import type { TangentFrame } from './planet';

const dimensions: [number, number, number] = [0.818340808, 0.576923239, 0.564000010];

function undersideContacts(height: number): CarryContacts {
  return [new THREE.Vector3(-0.20, height, -0.08), new THREE.Vector3(0.20, height, -0.08)];
}

export function addArenaGenerator(destructibles: DestructibleSystem, frame: TangentFrame): void {
  const generator = destructibles.addSharedPropOnFrame(frame, 'zona_pruebas', {
    id: 'arena_asset_generator', label: 'Generador portátil', kind: 'crate', cityId: 'zona_pruebas',
    lx: -10, lyOffset: 0.28, lz: 24, mass: 0.05, size: dimensions, colorHex: 0xba942d, permanent: true,
  });
  generator.carryContacts = undersideContacts(-generator.halfHeight);
  generator.mesh.userData.assetStatus = 'pending';

  // The arena can stream out without requesting this model. The proxy is playable until it is rendered.
  const proxy = generator.mesh.children[0];
  proxy.onBeforeRender = () => {
    if (generator.mesh.userData.assetStatus !== 'pending') return;
    generator.mesh.userData.assetStatus = 'loading';
    void import('three/addons/loaders/GLTFLoader.js').then(async ({ GLTFLoader }) => {
      const { scene } = await new GLTFLoader().loadAsync('./assets/generator/model.glb');
      scene.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(scene);
      const size = bounds.getSize(new THREE.Vector3());
      if (bounds.isEmpty() || dimensions.some((expected, axis) => Math.abs(size.getComponent(axis) - expected) > 0.005)) {
        disposeOwnedHierarchy(scene);
        throw new Error('Dimensiones inesperadas en el modelo del generador');
      }
      scene.position.sub(bounds.getCenter(new THREE.Vector3()));
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) { node.castShadow = true; node.receiveShadow = true; }
      });
      proxy.removeFromParent();
      disposeOwnedHierarchy(proxy);
      generator.mesh.add(scene);
      // Coplanar underside points measured on the reference GLB's two frame rails.
      generator.carryContacts = undersideContacts(-0.2677338347);
      generator.mesh.userData.assetStatus = 'loaded';
    }).catch((error: unknown) => {
      generator.mesh.userData.assetStatus = 'fallback';
      console.warn('El generador conserva su caja de respaldo', error);
    });
  };
}
