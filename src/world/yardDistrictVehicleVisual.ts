import * as THREE from 'three';
import type { UnifiedVehicle } from '../gameplay/vehicles';
import type { VehicleDamageState } from '../types';

const PAINT_NAME = /_Paint$/;
const LAMP_NAME = /^Traffic_(Head|Tail)Lens$/;
const WHEEL_NAME = /_Wheel_Front_L$/;
const damagedTint = new THREE.Color(0x6d6252);
const disabledTint = new THREE.Color(0x282a2c);

type UpdateDamage = (damage: VehicleDamageState, wheelTravel?: number, braking?: boolean) => void;

const attached = new WeakMap<UnifiedVehicle, { update: UpdateDamage; dispose: () => void }>();

function busLivery(vehicle: UnifiedVehicle, model: THREE.Group) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const coastal = vehicle.cityId === 'costa_ambar';
  ctx.fillStyle = coastal ? '#075d64' : '#573b31';
  ctx.fillRect(0, 0, 640, 96);
  ctx.fillStyle = '#f2c37e';
  ctx.fillRect(0, 77, 640, 8);
  ctx.fillStyle = '#f2e8cd';
  ctx.font = 'bold 48px Arial';
  ctx.fillText(coastal ? '02   MALECÓN' : '07   CAMPUS', 28, 58);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: .45 });
  const panel = new THREE.PlaneGeometry(3.75, .48);
  const markings = new THREE.Group();
  for (const side of [-1, 1]) {
    const from = new THREE.Vector3(side * (vehicle.halfWidth + .4), -.18, -.8);
    const ray = new THREE.Raycaster(from, new THREE.Vector3(-side, 0, 0));
    const hit = ray.intersectObject(model, true)[0];
    if (!hit) continue;
    const plate = new THREE.Mesh(panel, material);
    plate.rotation.y = side * Math.PI / 2;
    plate.position.copy(hit.point);
    plate.position.x += side * .014;
    markings.add(plate);
  }
  vehicle.mesh.add(markings);
  return () => {
    vehicle.mesh.remove(markings);
    texture.dispose();
    panel.dispose();
    material.dispose();
  };
}

export function detachVehicleVisual(vehicle: UnifiedVehicle): void {
  attached.get(vehicle)?.dispose();
  attached.delete(vehicle);
}

export function attachDistrictVehicleVisual(vehicle: UnifiedVehicle, source: THREE.Group, fitToTrafficBody = false): UpdateDamage {
  const existing = attached.get(vehicle);
  if (existing) return existing.update;

  const visual = new THREE.Group();
  visual.name = `district-model-${vehicle.id}`;
  const oriented = source.clone(true);
  oriented.rotation.y = -Math.PI / 2;
  visual.add(oriented);

  const bounds = new THREE.Box3().setFromObject(visual, true);
  if (bounds.isEmpty()) throw new Error(`El GLB de ${vehicle.id} no contiene geometría`);
  if (fitToTrafficBody) {
    const size = bounds.getSize(new THREE.Vector3());
    visual.scale.set(2 * vehicle.halfWidth / size.x, 2 * vehicle.halfHeight / size.y, 2 * vehicle.halfLength / size.z);
    bounds.setFromObject(visual, true);
  }
  visual.position.copy(bounds.getCenter(new THREE.Vector3())).negate();

  const paints = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  const lamps = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  const wheels: THREE.Object3D[] = [];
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
    if (/_Wheel_(Front|Rear2?|Mid)_[LR]$/.test(object.name)) wheels.push(object);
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
  let lastBraking = false;
  const tintColor = fitToTrafficBody ? new THREE.Color(vehicle.baseColor) : null;
  const wheelRadius = Math.max(0.2, (frontWheel.position.y || 0.32) * visual.scale.y);
  function update(damage: VehicleDamageState, wheelTravel = 0, braking = false): void {
    if (wheelTravel) {
      for (const wheel of wheels) wheel.rotation.z -= wheelTravel / wheelRadius;
    }
    if (damage === current && braking === lastBraking) return;
    lastBraking = braking;
    current = damage;

    const disabled = damage === 'disabled';
    const damaged = damage === 'damaged';
    const tint = disabled ? disabledTint : damagedTint;
    const discoloration = disabled ? 0.92 : damaged ? 0.52 : 0;
    for (const [base, paint] of paints) {
      paint.color.copy(tintColor ?? base.color).lerp(tint, discoloration);
      paint.roughness = disabled ? 0.86 : damaged ? Math.max(base.roughness, 0.64) : base.roughness;
      if (base instanceof THREE.MeshPhysicalMaterial && paint instanceof THREE.MeshPhysicalMaterial) {
        paint.clearcoat = base.clearcoat * (disabled ? 0.12 : damaged ? 0.55 : 1);
      }
    }
    for (const [base, lamp] of lamps) {
      const brakeLight = braking && base.name === 'Traffic_TailLens';
      lamp.emissiveIntensity = disabled ? 0 : brakeLight ? 9 : base.emissiveIntensity;
    }
    removableWheel.visible = wheelVisible && !disabled;
  }

  update(vehicle.damageState);
  // The first child of the vehicle wrapper is the procedural fallback created by VehicleSystem.
  const proxy = vehicle.mesh.children[0];
  if (proxy) proxy.visible = false;
  const removeLivery = fitToTrafficBody && vehicle.variant === 'bus' ? busLivery(vehicle, visual) : undefined;
  vehicle.mesh.add(visual);
  attached.set(vehicle, { update, dispose() {
    vehicle.mesh.remove(visual);
    removeLivery?.();
    for (const material of paints.values()) material.dispose();
    for (const material of lamps.values()) material.dispose();
    if (proxy) proxy.visible = true;
  } });
  return update;
}
