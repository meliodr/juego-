import { Vector3 } from 'three';
import type { VehicleSystem } from '../gameplay/vehicles';
import type { DestructibleSystem } from './destructibles';
import { placeOnSphere } from './planet';
import type { RegionManager, RegionRuntime } from './regionManager';

type StreetCity = 'forja_sur' | 'puerto_delta' | 'central' | 'bazar_alba';
type Cargo = Pick<Parameters<DestructibleSystem['addSharedPropOnFrame']>[2],
  'id' | 'label' | 'lx' | 'lz' | 'mass' | 'size' | 'colorHex'>;
type Furniture = {
  id: string;
  kind: Parameters<DestructibleSystem['addStreetPropOnFrame']>[4];
  lx: number;
  lz: number;
  yaw?: number;
};
type ParkedVehicle = Pick<Parameters<VehicleSystem['spawnVehicleOnFrame']>[2],
  'id' | 'label' | 'variant' | 'lx' | 'lz' | 'localYaw' | 'colorHex' | 'mass'>;

const STREET_LOCATIONS: ReadonlyArray<{
  city: StreetCity;
  cargo: readonly Cargo[];
  furniture: readonly Furniture[];
  parked?: ParkedVehicle;
  revision?: number;
}> = [
  {
    city: 'forja_sur',
    // Dock edges. The route in front of the central loading door runs between x=57 and x=65.
    cargo: [
      { id: 'forja_bloque_laminacion', label: 'Bloque de laminación', lx: 54.7, lz: -82, mass: 3.4,
        size: [2.4, 1.65, 2.4], colorHex: 0xb77533 },
      { id: 'forja_caja_herramientas', label: 'Cajón de herramientas', lx: 48, lz: -80.2, mass: 0.55,
        size: [1.15, 0.7, 1.15], colorHex: 0x637f7a },
      { id: 'forja_repuestos', label: 'Caja de repuestos', lx: 71.6, lz: -79.3, mass: 0.9,
        size: [1.25, 0.93, 1.25], colorHex: 0x5d6573 },
    ],
    furniture: [{ id: 'forja_valla_muelle', kind: 'fence', lx: 80.8, lz: -85.6 }],
    parked: { id: 'forja_vehiculo_servicio', label: 'Furgoneta de laminación', variant: 'van',
      lx: 77.8, lz: -83.7, localYaw: Math.PI / 2, colorHex: 0x9c6432 },
  },
  {
    city: 'puerto_delta',
    // West quay, outside the alert, the rescue safe zone, and the eastern pedestrian loop.
    cargo: [
      { id: 'puerto_caja_remolque', label: 'Caja de remolque', lx: -30.4, lz: 9.7, mass: 0.65,
        size: [1.2, 0.78, 1.2], colorHex: 0x477972 },
    ],
    furniture: [
      { id: 'puerto_banco_oeste', kind: 'bench', lx: -36.8, lz: 16.7, yaw: Math.PI },
      { id: 'puerto_senal_oeste', kind: 'sign', lx: -32.4, lz: 16.7, yaw: Math.PI },
    ],
    parked: { id: 'puerto_vehiculo_remolque', label: 'Camioneta del muelle oeste', variant: 'pickup',
      lx: -36, lz: 6.8, localYaw: Math.PI / 2, colorHex: 0x457083 },
  },
  {
    city: 'puerto_delta',
    revision: 52,
    cargo: [
      { id: 'puerto_caja_amarre', label: 'Cajón de amarre', lx: -57, lz: 23.8, mass: 0.68,
        size: [1.25, .82, 1.25], colorHex: 0x997145 },
      { id: 'puerto_caja_grua', label: 'Equipo de grúa', lx: -40.8, lz: 24.5, mass: 2.3,
        size: [1.65, 1.12, 1.36], colorHex: 0x61797c },
    ],
    furniture: [{ id: 'puerto_senal_almacen', kind: 'sign', lx: -43.4, lz: 23.1, yaw: Math.PI }],
  },
  {
    city: 'bazar_alba',
    revision: 52,
    cargo: [
      { id: 'alba_cajon_azahar', label: 'Cajón del Azahar', lx: 63.9, lz: -12.7, mass: 0.62,
        size: [.99, .72, .91], colorHex: 0x9a6250 },
      { id: 'alba_canasto_patios', label: 'Suministros de los Patios', lx: -81.7, lz: 37.1, mass: .54,
        size: [.95, .71, 1], colorHex: 0x9b6b3f },
    ],
    furniture: [{ id: 'alba_banco_soportales', kind: 'bench', lx: 82.8, lz: -12.2 }],
  },
  {
    city: 'central',
    // The outside edge of Paseo Prisma leaves the pedestrian strip and main avenue clear.
    cargo: [
      { id: 'central_equipo_prisma', label: 'Cofre de mantenimiento del Prisma', lx: 46, lz: -124.2,
        mass: 0.65, size: [1, 0.68, 1], colorHex: 0x425b63 },
    ],
    furniture: [
      { id: 'central_banco_prisma', kind: 'bench', lx: 29, lz: -124.65 },
      { id: 'central_farola_prisma', kind: 'lamp', lx: 25, lz: -124.72 },
    ],
    parked: { id: 'central_vehiculo_prisma', label: 'Sedán del Paseo Prisma', variant: 'sedan',
      lx: 40, lz: -124.15, localYaw: Math.PI / 2, colorHex: 0x53697d },
  },
];

function streetSurfaceOffset(region: RegionRuntime, lx: number, lz: number): number {
  const ground = new Vector3();
  placeOnSphere(region.def.frame, lx, 0, lz, ground);
  const up = ground.clone().normalize();
  const point = new Vector3();
  const direction = new Vector3();
  let offset = 0;

  for (const box of region.staticColliders) {
    if (box.tag !== 'road' || !box.isSolid) continue;
    point.copy(ground).sub(box.origin).applyQuaternion(box.invQuat);
    direction.copy(up).applyQuaternion(box.invQuat);
    if (direction.y < 0.6) continue;
    const rise = (box.maxY - point.y) / direction.y;
    if (rise <= offset || rise > 0.8) continue;
    point.addScaledVector(direction, rise);
    if (point.x >= box.minX && point.x <= box.maxX && point.z >= box.minZ && point.z <= box.maxZ) {
      offset = rise;
    }
  }

  return offset + 0.005;
}

export function addCityStreetLife(
  regions: RegionManager,
  destructibles: DestructibleSystem,
  vehicles: VehicleSystem,
): void {
  for (const { city, cargo, furniture, parked, revision = 51 } of STREET_LOCATIONS) {
    const region = regions.getRegion(city);
    const { frame } = region.def;
    const prefix = `v${revision}_city_`;
    for (const prop of cargo) {
      destructibles.addSharedPropOnFrame(frame, city, {
        ...prop,
        id: `${prefix}${prop.id}`,
        kind: 'crate',
        cityId: city,
        lyOffset: streetSurfaceOffset(region, prop.lx, prop.lz),
        permanent: true,
      });
    }
    for (const { id, kind, lx, lz, yaw } of furniture) {
      destructibles.addStreetPropOnFrame(frame, city, `${prefix}${id}`, city, kind,
        lx, streetSurfaceOffset(region, lx, lz), lz, yaw);
    }
    if (parked) vehicles.spawnVehicleOnFrame(frame, city, {
      ...parked,
      id: `${prefix}${parked.id}`,
      cityId: city,
      lyOffset: streetSurfaceOffset(region, parked.lx, parked.lz),
      mode: 'stopped',
      permanent: true,
    });
  }
}
