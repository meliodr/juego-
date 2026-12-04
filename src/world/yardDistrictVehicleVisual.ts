import * as THREE from 'three';
import type { UnifiedVehicle } from '../gameplay/vehicles';
import type { VehicleDamageState } from '../types';

const PAINT_NAME = /_Paint$/;
const LAMP_NAME = /^Traffic_(Head|Tail)Lens$/;
const WHEEL_NAME = /_Wheel_Front_L$/;
const damagedTint = new THREE.Color(0x6d6252);
const disabledTint = new THREE.Color(0x282a2c);

type UpdateDamage = (damage: VehicleDamageState) => void;

const attached = new WeakMap<UnifiedVehicle, UpdateDamage>();

export function attachDistrictVehicleVisual(vehicle: UnifiedVehicle, source: THREE.Group): UpdateDamage {
  const existing = attached.get(vehicle);
  if (existing) return existing;

  const visual = new THREE.Group();
  visual.name = `district-model-${vehicle.id}`;
  visual.rotation.y = -Math.PI / 2;
  visual.add(source.clone(true));

  const bounds = new THREE.Box3().setFromObject(visual, true);
  if (bounds.isEmpty()) throw new Error(`El GLB de ${vehicle.id} no contiene geometría`);
  visual.position.copy(bounds.getCenter(new THREE.Vector3())).negate();

  const paints = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  const lamps = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  let frontWheel: THREE.Object3D | undefined;
  function instanceMaterial(original: THREE.Material): THREE.Material {
    if (!(original instanceof THREE.MeshStandardMaterial)) return original;
    const materials = PAINT_NAME.test(original.name) ? paints : LAMP_NAME.test(original.name) ? lamps : undefined;
    if (!materials) return original;
    let clone = materials.get(original);
    if (!clone) {
      clone = original.clone();
      materials.set(original, clone);
    }
    return clone;
  }

  visual.traverse(object => {
    if (WHEEL_NAME.test(object.name)) frontWheel = object;
    if (!(object instanceof THREE.Mesh)) return;
    object.material = Array.isArray(object.material)
      ? object.material.map(instanceMaterial)
      : instanceMaterial(object.material);
    object.castShadow = true;
    object.receiveShadow = true;
  });
  if (!paints.size || !lamps.size || !frontWheel) {
    throw new Error(`El GLB de ${vehicle.id} requiere pintura, luces y una rueda delantera separadas`);
  }
  const removableWheel = frontWheel;
  const wheelVisible = removableWheel.visible;

  // Use the model's belly between the wheels for both palm targets.
  visual.updateMatrixWorld(true);
  const updatedBounds = new THREE.Box3().setFromObject(visual, true);
  const ray = new THREE.Raycaster();
  const findContact = (z: number) => {
    const origin = new THREE.Vector3(Math.min(0.34, vehicle.halfWidth * 0.5), updatedBounds.min.y - 0.1, z);
    ray.set(origin, THREE.Object3D.DEFAULT_UP);
    return ray.intersectObject(visual, true)[0]?.point.clone()
      ?? origin.setY(updatedBounds.min.y + 0.25);
  };
  vehicle.carryContacts = [findContact(-0.32), findContact(0.32)];

  let current: VehicleDamageState | undefined;
  function update(damage: VehicleDamageState): void {
    if (damage === current) return;
    current = damage;

    const disabled = damage === 'disabled';
    const damaged = damage === 'damaged';
    const tint = disabled ? disabledTint : damagedTint;
    const discoloration = disabled ? 0.92 : damaged ? 0.52 : 0;
    for (const [base, paint] of paints) {
      paint.color.copy(base.color).lerp(tint, discoloration);
      paint.roughness = disabled ? 0.86 : damaged ? Math.max(base.roughness, 0.64) : base.roughness;
      if (base instanceof THREE.MeshPhysicalMaterial && paint instanceof THREE.MeshPhysicalMaterial) {
        paint.clearcoat = base.clearcoat * (disabled ? 0.12 : damaged ? 0.55 : 1);
      }
    }
    for (const [base, lamp] of lamps) lamp.emissiveIntensity = disabled ? 0 : base.emissiveIntensity;
    removableWheel.visible = wheelVisible && !disabled;
  }

  update(vehicle.damageState);
  // The first child of the vehicle wrapper is the procedural fallback created by VehicleSystem.
  const proxy = vehicle.mesh.children[0];
  if (proxy) proxy.visible = false;
  vehicle.mesh.add(visual);
  attached.set(vehicle, update);
  return update;
}
