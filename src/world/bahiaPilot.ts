import * as THREE from 'three';
import { CollisionWorld } from './collision';
import { RegionManager } from './regionManager';
import { getRegionDef, placeOnSphere } from './planet';
import { ColliderTag, SurfaceType } from '../types';

declare const __BAHIA_MODEL_AVAILABLE__: boolean;

/** One supplied asset, isolated from the procedural city's existing geometry. */
export class BahiaPilot {
  public readonly root = new THREE.Group();
  public status: 'loading' | 'ready' | 'unavailable' | 'failed' = 'loading';
  public error: string | null = null;
  public meshCount = 0;
  public triangles = 0;
  public readonly colliderIds: string[] = [];
  public readonly ready: Promise<void>;

  constructor(private readonly regions: RegionManager) {
    this.root.name = 'Bahia_Vector_V47R_Pilot';
    const frame = getRegionDef('puerto_delta').frame;
    placeOnSphere(frame, 70, 0.26, -1, this.root.position, this.root.quaternion);
    // Match the existing pavement plane exactly, including its spherical tangent.
    const pavement = regions.getRegion('puerto_delta').staticColliders.find(c => {
      if (c.tag !== 'road') return false;
      const p = this.root.position.clone().sub(c.origin).applyQuaternion(c.invQuat);
      return p.x > c.minX + 8 && p.x < c.maxX - 8 && p.z > c.minZ && p.z < c.maxZ;
    });
    if (pavement) {
      const p = this.root.position.clone().sub(pavement.origin).applyQuaternion(pavement.invQuat);
      p.y = pavement.maxY + 0.001;
      this.root.position.copy(p.applyQuaternion(pavement.quat).add(pavement.origin));
      this.root.quaternion.copy(pavement.quat);
    }
    this.root.updateMatrixWorld(true);
    regions.getRegion('puerto_delta').group.add(this.root);
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    if (!__BAHIA_MODEL_AVAILABLE__) {
      this.status = 'unavailable';
      return;
    }
    try {
      const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().loadAsync('./assets/bahia-vector-v47r/Bahia_Vector_V47R_Malecon_18_piezas.glb');
      const wood = new Map<THREE.Material, THREE.Material>();
      gltf.scene.traverse(o => {
        if (!(o instanceof THREE.Mesh)) return;
        this.meshCount++;
        this.triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
        o.castShadow = true; o.receiveShadow = true;
        // Blender procedural wood was not baked. Preserve geometry and restore a warm base locally.
        const adapt = (m: THREE.Material) => {
          if (!m.name.includes('Madera')) return m;
          if (!wood.has(m)) {
            const copy = m.clone() as THREE.MeshStandardMaterial;
            copy.color.setHex(m.name.endsWith('_X') ? 0x97734d : 0x805e3c);
            copy.roughness = 0.83; copy.metalness = 0;
            wood.set(m, copy);
          }
          return wood.get(m)!;
        };
        o.material = Array.isArray(o.material) ? o.material.map(adapt) : adapt(o.material);
      });
      // Keep all glTF node translations; they cancel the export's large local vertex offsets.
      this.root.add(gltf.scene);
      this.addCollisions();
      this.status = 'ready';
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.status = 'failed';
      console.error('Bahia pilot could not load', e);
    }
  }

  private box(label: string, x: number, y: number, z: number, w: number, h: number, d: number,
    surface: SurfaceType = 'wood', pitch = 0, tag: ColliderTag = 'building'): void {
    const id = `bahia_v47r_${label}`;
    const quat = this.root.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),pitch));
    const center = this.worldPoint(x,y,z);
    this.regions.addStaticCollider('puerto_delta',CollisionWorld.makeOrientedBox({
      id,center,quat,hx:w/2,hy:h/2,hz:d/2,surface,isSolid:true,isClimbableRoof:true,tag,
    }));
    this.colliderIds.push(id);
  }

  private addCollisions(): void {
    // Actual top is 0.103m. The two exported side ramps descend by 0.10m over 2m.
    this.box('deck',0,0.053,0,15.994,0.10,2,'wood',0,'road');
    const pitch = Math.atan(0.05);
    for (const side of [-1,1]) this.box(`ramp_${side}`,0,0.003,side*2,15.994,0.10,2.002,'wood',side*pitch,'road');
    for (const x of [-6,0,6]) for (const z of [-2.49849,2.10151])
      this.box(`column_${x}_${z}`,x,1.52,z,0.15,2.918,0.15,'metal');
    for (const z of [-2.49849,2.10151]) this.box(`beam_${z}`,0,3.163,z,12.4,0.31,0.22);
    this.box('roof',0,3.393,-0.19849,12.09,0.15,5.6);
    for (const x of [-3.4,3.3]) {
      this.box(`seat_${x}`,x,0.36375,-0.2,3.7,0.4815,0.59);
      this.box(`back_${x}`,x,0.85,0.116,3.7,0.491,0.12);
    }
  }

  public worldPoint(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x,y,z).applyQuaternion(this.root.quaternion).add(this.root.position);
  }
  public localPoint(world: THREE.Vector3): THREE.Vector3 {
    return world.clone().sub(this.root.position).applyQuaternion(this.root.quaternion.clone().invert());
  }
  public forward(): THREE.Vector3 { return new THREE.Vector3(0,0,-1).applyQuaternion(this.root.quaternion); }
  public snapshot() {
    return {status:this.status,error:this.error,revision:'Bahia Vector V47R / 18 meshes',region:'puerto_delta',
      meshes:this.meshCount,triangles:this.triangles,scale:this.root.scale.toArray(),position:this.root.position.toArray(),
      quaternion:this.root.quaternion.toArray(),colliderIds:this.colliderIds};
  }
}
