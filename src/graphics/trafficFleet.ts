import type { CityId } from '../types';

export const vehicleBodies = {
  compact: { model: 'Compact', width: 1.78, height: 1.49, length: 4.10, mass: 1.05 },
  sedan: { model: 'Sedan', width: 1.84, height: 1.48, length: 4.65, mass: 1.30 },
  suv: { model: 'SUV', width: 1.94, height: 1.76, length: 4.78, mass: 1.70 },
  pickup: { model: null, width: 2.02, height: 1.88, length: 5.30, mass: 2.02 },
  van: { model: 'Van', width: 2.03, height: 2.22, length: 5.12, mass: 2.10 },
  truck: { model: 'Truck', width: 2.48, height: 3.30, length: 6.45, mass: 3.20 },
  bus: { model: 'Bus', width: 2.52, height: 3.22, length: 11.70, mass: 4.50 },
} as const;

export type VehicleVariant = keyof typeof vehicleBodies;
type FleetMember = { variant: VehicleVariant; label: string; color: number };
type Fleet = readonly [FleetMember, FleetMember];

const civilian: Fleet = [
  { variant: 'compact', label: 'Compacto urbano', color: 0x347d8a },
  { variant: 'sedan', label: 'Sedán familiar', color: 0xb55d3d },
];
const utility: Fleet = [
  { variant: 'pickup', label: 'Camioneta de servicio', color: 0xbf8e46 },
  { variant: 'truck', label: 'Camión de suministros', color: 0x537d7f },
];
const regional: Partial<Record<CityId, Fleet>> = {
  costa_ambar: [
    { variant: 'compact', label: 'Compacto del malecón', color: 0xd77452 },
    { variant: 'bus', label: 'Autobús del malecón', color: 0x187b83 },
  ],
  altos_de_lumbre: [
    { variant: 'sedan', label: 'Sedán ejecutivo', color: 0x325977 },
    { variant: 'suv', label: 'Todoterreno de las terrazas', color: 0xbb7546 },
  ],
  villa_olivar: [
    { variant: 'compact', label: 'Compacto del Olivar', color: 0x82a262 },
    { variant: 'pickup', label: 'Camioneta de la cooperativa', color: 0xbc755a },
  ],
  nova_austral: utility, puerto_delta: utility, forja_sur: utility,
  cumbre_alta: [
    { variant: 'suv', label: 'Todoterreno de montaña', color: 0x67805f },
    { variant: 'van', label: 'Furgón de la sierra', color: 0xd6c29e },
  ],
  vertice_norte: [
    { variant: 'compact', label: 'Compacto universitario', color: 0x718da5 },
    { variant: 'bus', label: 'Autobús del campus', color: 0xbc6d39 },
  ],
};

export function neighborhoodVehicle(city: CityId, slot: number): FleetMember {
  return (regional[city] ?? civilian)[slot % 2];
}
