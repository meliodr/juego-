import * as THREE from 'three';
import { CityId, CityInfo, RegionId, SurfaceType } from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { WORLD_SITE_SPECS } from './worldSiteSpecs';
import { foothillRise, sampleMountainRise, sampleOceanDepression } from './planetRelief';
import { TerrainRefinement, centralSkylineRise } from './centralRelief';
import { volcanicRise } from './volcanicRelief';
import { terrainDamage } from './terrainDamage';

export const PLANET_RADIUS = GAMEPLAY_CONFIG.planet.radiusM;
export const SEA_LEVEL = 0.0;
export const CITY_GROUND_Y = 6.0;
export const PROMENADE_Y = 4.2;
export const CUMBRE_ALTA_Y = 18.0;
export const FORJA_SUR_Y = 6.0;
export const VERTICE_NORTE_Y = 8.0;
export const BAZAR_ALBA_Y = 7.0;
export const ESTACION_MERIDIANA_Y = 9.0;
export const TEST_ARENA_Y = 6.0;

export const UP_Y = new THREE.Vector3(0, 1, 0);

export interface TangentFrame {
  centerDir: THREE.Vector3;
  origin: THREE.Vector3; // ground surface point at baseElev
  right: THREE.Vector3; // local +X
  up: THREE.Vector3; // local +Y (surface normal)
  forward: THREE.Vector3; // local +Z
  quat: THREE.Quaternion;
  invQuat: THREE.Quaternion;
}

export interface RegionDef {
  id: RegionId;
  cityId: CityId;
  name: string;
  latDeg: number;
  lonDeg: number;
  centerDir: THREE.Vector3;
  angularRadius: number;
  baseElev: number;
  isCity: boolean;
  frame: TangentFrame;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function latLonToDir(latDeg: number, lonDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cosLat = Math.cos(lat);
  return out.set(cosLat * Math.sin(lon), Math.sin(lat), cosLat * Math.cos(lon)).normalize();
}

export function dirToLatLon(dir: THREE.Vector3): { latDeg: number; lonDeg: number } {
  const dLen = dir.length();
  if (dLen < 1e-6) return { latDeg: 0, lonDeg: 0 };
  const ny = clamp(dir.y / dLen, -1, 1);
  const latDeg = (Math.asin(ny) * 180) / Math.PI;
  const lonDeg = (Math.atan2(dir.x, dir.z) * 180) / Math.PI;
  return { latDeg, lonDeg };
}

export function getUpAt(pos: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  const len = pos.length();
  if (len < 1e-4) return out.set(0, 0, 1);
  return out.copy(pos).multiplyScalar(1 / len);
}

const _ptQuat = new THREE.Quaternion();
const _ptTemp = new THREE.Vector3();

/** Parallel-transports a tangent forward vector from prevUp to newUp without polar flips */
export function parallelTransportForward(
  prevUp: THREE.Vector3,
  newUp: THREE.Vector3,
  fwdInOut: THREE.Vector3
): THREE.Vector3 {
  const dot = clamp(prevUp.dot(newUp), -1, 1);
  if (dot < 0.999999) {
    if (dot > -0.99999) {
      _ptQuat.setFromUnitVectors(prevUp, newUp);
      fwdInOut.applyQuaternion(_ptQuat);
    } else {
      fwdInOut.negate();
    }
  }
  const proj = fwdInOut.dot(newUp);
  fwdInOut.addScaledVector(newUp, -proj);
  const len = fwdInOut.length();
  if (len > 1e-5) {
    fwdInOut.multiplyScalar(1 / len);
  } else {
    // Fallback tangent orthogonal to newUp
    _ptTemp.set(Math.abs(newUp.y) < 0.9 ? 0 : 1, Math.abs(newUp.y) < 0.9 ? 1 : 0, 0);
    fwdInOut.crossVectors(newUp, _ptTemp).normalize();
  }
  return fwdInOut;
}

export function makeTangentFrame(normal: THREE.Vector3, baseElev = CITY_GROUND_Y): TangentFrame {
  const up = normal.clone().normalize();
  const northRef =
    Math.abs(up.y) < 0.96
      ? new THREE.Vector3(0, -1, 0) // local +Z = South so local -Z = North, +X = East!
      : new THREE.Vector3(0, 0, up.y > 0 ? 1 : -1);
  const forward = northRef.addScaledVector(up, -northRef.dot(up)).normalize();
  const right = new THREE.Vector3().crossVectors(up, forward).normalize();
  forward.crossVectors(right, up).normalize();

  const mat = new THREE.Matrix4().makeBasis(right, up, forward);
  const quat = new THREE.Quaternion().setFromRotationMatrix(mat);
  const invQuat = quat.clone().invert();
  const origin = up.clone().multiplyScalar(PLANET_RADIUS + baseElev);

  return { centerDir: up, origin, right, up, forward, quat, invQuat };
}

export function localToWorld(frame: TangentFrame, lx: number, ly: number, lz: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out
    .copy(frame.origin)
    .addScaledVector(frame.right, lx)
    .addScaledVector(frame.up, ly)
    .addScaledVector(frame.forward, lz);
}

const _placeTangent = new THREE.Vector3();
const _placeDir = new THREE.Vector3();
const _placeFwd = new THREE.Vector3();
const _placeRight = new THREE.Vector3();
const _placeMat = new THREE.Matrix4();

/** Projects local (lx, lyOffset, lz) strictly onto the curved spherical terrain + surface normal */
export function placeOnSphere(
  frame: TangentFrame,
  lx: number,
  lyOffset: number,
  lz: number,
  outPos: THREE.Vector3,
  outQuat?: THREE.Quaternion,
  localYaw = 0,
  useSeaFloorMin = false
): number {
  _placeTangent
    .copy(frame.centerDir)
    .multiplyScalar(PLANET_RADIUS)
    .addScaledVector(frame.right, lx)
    .addScaledVector(frame.forward, lz);
  _placeDir.copy(_placeTangent).normalize();
  const rawElev = getPlanetElevation(_placeDir);
  const elev = useSeaFloorMin ? rawElev : Math.max(SEA_LEVEL, rawElev);
  outPos.copy(_placeDir).multiplyScalar(PLANET_RADIUS + elev + lyOffset);

  if (outQuat) {
    _placeFwd.copy(frame.forward);
    parallelTransportForward(frame.up, _placeDir, _placeFwd);
    if (Math.abs(localYaw) > 1e-4) {
      _placeFwd.applyAxisAngle(_placeDir, localYaw).normalize();
    }
    _placeRight.crossVectors(_placeDir, _placeFwd).normalize();
    _placeFwd.crossVectors(_placeRight, _placeDir).normalize();
    _placeMat.makeBasis(_placeRight, _placeDir, _placeFwd);
    outQuat.setFromRotationMatrix(_placeMat);
  }
  return elev;
}

const ORIGINAL_CITIES: CityInfo[] = [
  {
    id: 'central',
    name: 'Central',
    subtitle: 'Metrópolis vertical: financiero, comercial, residencial y rascacielos',
    latDeg: 0,
    lonDeg: 0,
    baseElev: CITY_GROUND_Y,
    radiusM: 250,
    landmarkName: 'Torre Norte y Grúa Central',
    color: '#34d6b5',
  },
  {
    id: 'forja_sur',
    name: 'Forja Sur',
    subtitle: 'Ciudad industrial: fábricas, cargas pesadas y estructuras rompibles',
    latDeg: -22,
    lonDeg: -14,
    baseElev: FORJA_SUR_Y,
    radiusM: 185,
    landmarkName: 'Nave de Carga y Fundición',
    color: '#e88b48',
  },
  {
    id: 'cumbre_alta',
    name: 'Cumbre Alta',
    subtitle: 'Ciudad de montaña: puentes, túnel, desniveles y rescates en altura',
    latDeg: 5,
    lonDeg: -40,
    baseElev: CUMBRE_ALTA_Y,
    radiusM: 210,
    landmarkName: 'Túnel y Arco de Cumbre',
    color: '#f0b84c',
  },
  {
    id: 'puerto_delta',
    name: 'Puerto Delta',
    subtitle: 'Ciudad portuaria: bahía abierta, muelles, grúas y barcos atracados',
    latDeg: -36,
    lonDeg: 14,
    baseElev: PROMENADE_Y,
    radiusM: 235,
    landmarkName: 'Muelles, Barcos y Mirador del Cabo',
    color: '#4ea8de',
  },
  {
    id: 'vertice_norte',
    name: 'Vértice Norte',
    subtitle: 'Ciudad universitaria y tecnológica cercana al Polo Norte',
    latDeg: 72,
    lonDeg: 16,
    baseElev: VERTICE_NORTE_Y,
    radiusM: 205,
    landmarkName: 'Campus de Cúpulas y Paseo Polar',
    color: '#60a5fa',
  },
  {
    id: 'bazar_alba',
    name: 'Bazar del Alba',
    subtitle: 'Ciudad comercial y residencial en terrazas orientales',
    latDeg: 14,
    lonDeg: 112,
    baseElev: BAZAR_ALBA_Y,
    radiusM: 205,
    landmarkName: 'Soportales del Mercado y Parque Central',
    color: '#f472b6',
  },
  {
    id: 'estacion_meridiana',
    name: 'Estación Meridiana',
    subtitle: 'Ciudad logística y energética austral camino al Polo Sur',
    latDeg: -66,
    lonDeg: -146,
    baseElev: ESTACION_MERIDIANA_Y,
    radiusM: 210,
    landmarkName: 'Viaducto Sur y Torres Geotérmicas',
    color: '#fb923c',
  },
  {
    id: 'costa_ambar',
    name: 'Costa Ámbar',
    subtitle: 'Ciudad de casas marineras a orillas de la laguna',
    latDeg: -23, lonDeg: 74, baseElev: 6, radiusM: 215,
    landmarkName: 'Faro de Ámbar', color: '#e7ac69',
  },
  {
    id: 'altos_de_lumbre',
    name: 'Altos de Lumbre',
    subtitle: 'Ciudad de torres escalonadas en las tierras altas',
    latDeg: 40, lonDeg: -70, baseElev: 28, radiusM: 220,
    landmarkName: 'Torre de Lumbre', color: '#ed7958',
  },
  {
    id: 'villa_olivar',
    name: 'Villa Olivar',
    subtitle: 'Villas y patios interiores junto al camino del Alba',
    latDeg: 35, lonDeg: 145, baseElev: 10, radiusM: 215,
    landmarkName: 'Casa del Olivar', color: '#a5c779',
  },
  {
    id: 'nova_austral',
    name: 'Nova Austral',
    subtitle: 'Terminal industrial en una isla del océano austral',
    latDeg: -39, lonDeg: -91, baseElev: 8, radiusM: 225,
    landmarkName: 'Terminal Austral', color: '#8dd4dc',
  },
  {
    id: 'zona_pruebas',
    name: 'Zona de Pruebas',
    subtitle: 'Laboratorio de físicas, masas, muros y circuito repetible',
    latDeg: 9,
    lonDeg: 32,
    baseElev: TEST_ARENA_Y,
    radiusM: 120,
    landmarkName: 'Recinto Experimental',
    color: '#a78bfa',
  },
];

/** Arc radius whose spherical cap encloses three times the original urban area. */
export const CITIES: CityInfo[] = ORIGINAL_CITIES.map(city => city.id === 'zona_pruebas' ? city : {
  ...city, radiusM: 2 * PLANET_RADIUS * Math.asin(Math.sqrt(3) * Math.sin(city.radiusM / (2 * PLANET_RADIUS))),
});

export function originalCityRadius(id: CityId): number {
  return ORIGINAL_CITIES.find(city => city.id === id)!.radiusM;
}

const EXTRA_REGION_SPECS: Array<{
  id: RegionId;
  cityId: CityId;
  name: string;
  latDeg: number;
  lonDeg: number;
  radiusM: number;
  baseElev: number;
}> = [
  { id: 'paso_polar_norte', cityId: 'vertice_norte', name: 'Paso Polar Norte', latDeg: 90, lonDeg: 0, radiusM: 308, baseElev: 10.0 },
  { id: 'paso_polar_sur', cityId: 'estacion_meridiana', name: 'Paso Polar Sur', latDeg: -90, lonDeg: 0, radiusM: 308, baseElev: 10.0 },
  { id: 'archipielago_este', cityId: 'bazar_alba', name: 'Pueblo Mirador del Este', latDeg: 4, lonDeg: 68, radiusM: 280, baseElev: 7.5 },
  { id: 'canon_oeste', cityId: 'cumbre_alta', name: 'Aldea del Cañón', latDeg: 18, lonDeg: -102, radiusM: 280, baseElev: 11.0 },
];

export const PLANET_REGIONS: RegionDef[] = [
  ...CITIES.map((c) => {
    const centerDir = latLonToDir(c.latDeg, c.lonDeg);
    return {
      id: c.id as RegionId,
      cityId: c.id,
      name: c.name,
      latDeg: c.latDeg,
      lonDeg: c.lonDeg,
      centerDir,
      angularRadius: (originalCityRadius(c.id) + 80) / PLANET_RADIUS,
      baseElev: c.baseElev,
      isCity: true,
      frame: makeTangentFrame(centerDir, c.baseElev),
    };
  }),
  ...EXTRA_REGION_SPECS.map((r) => {
    const centerDir = latLonToDir(r.latDeg, r.lonDeg);
    return {
      id: r.id,
      cityId: r.cityId,
      name: r.name,
      latDeg: r.latDeg,
      lonDeg: r.lonDeg,
      centerDir,
      angularRadius: r.radiusM / PLANET_RADIUS,
      baseElev: r.baseElev,
      isCity: false,
      frame: makeTangentFrame(centerDir, r.baseElev),
    };
  }),
];

// Great-circle highway arcs connecting all regions & poles around the planet
export const HIGHWAY_LINKS: Array<[RegionId, RegionId]> = [
  ['central', 'forja_sur'],
  ['forja_sur', 'puerto_delta'],
  ['central', 'cumbre_alta'],
  ['cumbre_alta', 'canon_oeste'],
  ['canon_oeste', 'villa_olivar'],
  ['villa_olivar', 'bazar_alba'],
  ['central', 'zona_pruebas'],
  ['zona_pruebas', 'archipielago_este'],
  ['archipielago_este', 'bazar_alba'],
  ['central', 'vertice_norte'],
  ['vertice_norte', 'paso_polar_norte'],
  ['paso_polar_norte', 'canon_oeste'],
  ['puerto_delta', 'paso_polar_sur'],
  ['paso_polar_sur', 'estacion_meridiana'],
  ['estacion_meridiana', 'bazar_alba'],
  ['archipielago_este', 'costa_ambar'],
  ['puerto_delta', 'costa_ambar'],
  ['canon_oeste', 'altos_de_lumbre'],
  ['vertice_norte', 'altos_de_lumbre'],
  ['estacion_meridiana', 'nova_austral'],
  ['canon_oeste', 'nova_austral'],
];

const REGION_BY_ID = new Map<RegionId, RegionDef>(PLANET_REGIONS.map((r) => [r.id, r]));
const CENTRAL_FRAME = REGION_BY_ID.get('central')!.frame;
const AMBER_FRAME = REGION_BY_ID.get('costa_ambar')!.frame;
const AUSTRAL_FRAME = REGION_BY_ID.get('nova_austral')!.frame;

export function getRegionDef(id: RegionId): RegionDef {
  return REGION_BY_ID.get(id)!;
}

const HIGHWAY_CORRIDORS = HIGHWAY_LINKS.map(([aId, bId]) => {
  const a = REGION_BY_ID.get(aId)!;
  const b = REGION_BY_ID.get(bId)!;
  const n = new THREE.Vector3().crossVectors(a.centerDir, b.centerDir);
  if (n.lengthSq() < 1e-6) n.set(0, 1, 0);
  else n.normalize();
  const spanAngle = Math.acos(clamp(a.centerDir.dot(b.centerDir), -1, 1));
  return { a, b, normal: n, spanAngle };
});

/** Continuous seamless elevation in meters relative to PLANET_RADIUS at unit direction `unitDir` */
function getBasePlanetElevation(unitDir: THREE.Vector3): number {
  const x = unitDir.x;
  const y = unitDir.y;
  const z = unitDir.z;

  // 1. Continuous continental / ocean spherical harmonics (no pole pinches)
  const cont =
    Math.sin(x * 2.1 + 0.4) * Math.cos(z * 1.9 - 0.3) * 14.0 +
    Math.cos(y * 2.4 + x * 1.6) * 9.5 +
    Math.sin((x + y + z) * 4.5) * 4.2 +
    4.0;

  let h = cont < 0 ? cont * 0.9 - 1.5 : 2.2 + cont * 0.85;

  // Broad rural ridges share exactly the same height function with physics.
  // The following city plateaus and highway beds retain precedence.
  const inland = smoothstep(3,15,h);
  const ridge = Math.pow(1-Math.pow(Math.sin(x*8.2+z*5.4-y*3.1),2),2);
  h += inland * (ridge*27 + Math.sin(x*17+y*9)*Math.cos(z*13-y*7)*4.5);

  // Polar mountain caps gently raised away from pass corridors
  const polarCap = smoothstep(0.86, 0.99, Math.abs(y));
  if (polarCap > 0) {
    h = Math.max(h, 4.5 + polarCap * 10.0);
  }

  // 2. Smooth urban plateaus & coastal harbor shaping per region
  for (let i = 0; i < PLANET_REGIONS.length; i++) {
    const r = PLANET_REGIONS[i];
    const dot = clamp(x * r.centerDir.x + y * r.centerDir.y + z * r.centerDir.z, -1, 1);
    const ang = Math.acos(dot);
    const outer = r.angularRadius * 1.48;
    if (ang > outer) continue;

    const blend = 1 - smoothstep(r.angularRadius * 0.72, outer, ang);
    if (r.id === 'puerto_delta') {
      // Southern bay dips gently under SEA_LEVEL while dock apron stays at PROMENADE_Y
      const southDot = x * r.frame.forward.x + y * r.frame.forward.y + z * r.frame.forward.z;
      const localZApprox = southDot * PLANET_RADIUS;
      if (localZApprox < -12) {
        const seaT = smoothstep(-12, -135, localZApprox);
        const bayH = PROMENADE_Y * (1 - seaT) - 7.5 * seaT;
        h = h * (1 - blend) + bayH * blend;
      } else {
        h = h * (1 - blend) + PROMENADE_Y * blend;
      }
    } else if (r.id === 'cumbre_alta') {
      // Northern ridge bump over Cumbre Alta tunnel
      const fwdDot = x * r.frame.forward.x + y * r.frame.forward.y + z * r.frame.forward.z;
      const rightDot = x * r.frame.right.x + y * r.frame.right.y + z * r.frame.right.z;
      const localZ = fwdDot * PLANET_RADIUS;
      const localX = Math.abs(rightDot * PLANET_RADIUS);
      const ridge =
        localZ > 55 && localZ < 115 && localX > 16
          ? Math.exp(-Math.pow((localZ - 84) / 22, 2)) * 20.0
          : 0;
      h = h * (1 - blend) + (r.baseElev + ridge) * blend;
    } else {
      h = h * (1 - blend) + r.baseElev * blend;
    }
  }

  // The eastern waterfront faces a shallow basin with a beach and a deeper central channel.
  if (unitDir.dot(AMBER_FRAME.up) > .84) {
    const east = unitDir.dot(AMBER_FRAME.right) * PLANET_RADIUS;
    const south = unitDir.dot(AMBER_FRAME.forward) * PLANET_RADIUS;
    const shore = Math.hypot((east - 475) / 301, (south + 12 + 28 * Math.sin(east / 92)) / 340);
    if (shore < 1) {
      const depth = 1 - smoothstep(.27, 1, shore);
      h += (-12 - h) * depth;
    }
  }

  // The southern island has sheltered shoulders for its outer wards. Two deep
  // tidal entrances remain between them, below the new viaducts.
  if (unitDir.dot(AUSTRAL_FRAME.up) > .96) {
    const east=unitDir.dot(AUSTRAL_FRAME.right)*PLANET_RADIUS;
    const south=unitDir.dot(AUSTRAL_FRAME.forward)*PLANET_RADIUS;
    const radius=Math.hypot(east,south);
    if (radius>160) {
      const angle=Math.atan2(east,south);
      const shoreline=365+51*Math.cos(angle*2-.8)+19*Math.sin(angle*5);
      const platform=smoothstep(160,207,radius)*(1-smoothstep(shoreline-16,shoreline+35,radius));
      const terrace=8+1.8*Math.sin(east*.023)+1.1*Math.cos(south*.026);
      h+=Math.max(0,terrace-h)*platform;
    }
  }

  // 3. Carve / bridge connecting great-circle highways cleanly above sea level
  for (let i = 0; i < HIGHWAY_CORRIDORS.length; i++) {
    const hc = HIGHWAY_CORRIDORS[i];
    const planeDist = Math.abs(x * hc.normal.x + y * hc.normal.y + z * hc.normal.z) * PLANET_RADIUS;
    if (planeDist > 37) continue;
    const da = Math.acos(clamp(x * hc.a.centerDir.x + y * hc.a.centerDir.y + z * hc.a.centerDir.z, -1, 1));
    const db = Math.acos(clamp(x * hc.b.centerDir.x + y * hc.b.centerDir.y + z * hc.b.centerDir.z, -1, 1));
    if (da + db > hc.spanAngle + 0.05) continue;

    const widthT = 1 - smoothstep(11, 36.5, planeDist);
    const t = hc.spanAngle > 1e-4 ? clamp(da / hc.spanAngle, 0, 1) : 0.5;
    const roadH = hc.a.baseElev * (1 - t) + hc.b.baseElev * t;
    // Keep highway bed above ocean surface except let bridges carry road colliders if over sea
    if (h > -1.2) {
      h = h * (1 - widthT * 0.85) + roadH * (widthT * 0.85);
    }
  }

  return h;
}

const SITE_GRADES=WORLD_SITE_SPECS.map(([id,x,z])=>{
  const frame=getRegionDef(id).frame;
  const dir=frame.centerDir.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(frame.right,x).addScaledVector(frame.forward,z).normalize();
  return {id,dir,height:getBasePlanetElevation(dir)};
});
const PLAZA_GRADES = (['canon_oeste', 'archipielago_este'] as const).map(id => {
  const { centerDir: dir, frame } = getRegionDef(id);
  const nearestSite = SITE_GRADES.reduce((a, b) => dir.dot(a.dir) > dir.dot(b.dir) ? a : b);
  // Continue the neighbouring site's grade at the plaza centre, with a level town square.
  const height = (PLANET_RADIUS + nearestSite.height) / dir.dot(nearestSite.dir) - PLANET_RADIUS;
  return { dir, height, northernFork: id === 'canon_oeste' ? frame.forward : undefined };
});
const RELIEF_REGION_BUFFERS = PLANET_REGIONS.map(region => ({
  dir: region.centerDir,
  inner: region.angularRadius * PLANET_RADIUS + 24,
  outer: region.angularRadius * PLANET_RADIUS + 156,
}));

function reliefBufferWeight(dir: THREE.Vector3, center: THREE.Vector3, inner: number, outer: number): number {
  const dot = dir.dot(center);
  if (dot <= Math.cos(outer / PLANET_RADIUS)) return 1;
  if (dot >= Math.cos(inner / PLANET_RADIUS)) return 0;
  return smoothstep(inner, outer, Math.acos(clamp(dot, -1, 1)) * PLANET_RADIUS);
}

function reliefAwayFromRegions(dir: THREE.Vector3): number {
  let weight = 1;
  for (const region of RELIEF_REGION_BUFFERS) {
    weight = Math.min(weight, reliefBufferWeight(dir, region.dir, region.inner, region.outer));
    if (weight === 0) return 0;
  }
  for (const grade of SITE_GRADES) {
    weight = Math.min(weight, reliefBufferWeight(dir, grade.dir, 146, 240));
    if (weight === 0) return 0;
  }
  return weight;
}

/** Keep existing access paths and their verge grades when raising nearby ridges. */
function reliefAwayFromHighways(dir: THREE.Vector3): number {
  let weight = 1;
  for (const { a, b, normal, spanAngle } of HIGHWAY_CORRIDORS) {
    const plane = Math.abs(dir.dot(normal));
    if (plane > Math.sin(143 / PLANET_RADIUS)) continue;
    if (dir.angleTo(a.centerDir) + dir.angleTo(b.centerDir) > spanAngle + 0.045) continue;
    weight = Math.min(weight, smoothstep(63, 143, Math.asin(plane) * PLANET_RADIUS));
    if (weight === 0) return 0;
  }
  return weight;
}

function getAnalyticElevation(dir:THREE.Vector3, originalScatter=false):number {
  let h=getBasePlanetElevation(dir);
  for(const grade of SITE_GRADES){
    const dot=dir.dot(grade.dir);if(dot<Math.cos(125/PLANET_RADIUS))continue;
    const distance=Math.acos(clamp(dot,-1,1))*PLANET_RADIUS;
    const blend=1-smoothstep(82,125,distance);
    const plane=(PLANET_RADIUS+grade.height)/dot-PLANET_RADIUS;
    h=h*(1-blend)+plane*blend;
  }
  for (const plaza of PLAZA_GRADES) {
    const dot = dir.dot(plaza.dir);
    if (dot <= Math.cos(170 / PLANET_RADIUS)) continue;
    const north = plaza.northernFork ? -dir.dot(plaza.northernFork) * PLANET_RADIUS : 0;
    const extension = 78 * smoothstep(10, 52, north);
    const blend = 1 - smoothstep(62 + extension, 91 + extension, Math.acos(clamp(dot, -1, 1)) * PLANET_RADIUS);
    // The square is planar; both branches of the northern fork meet at a shared radial grade.
    const base = (PLANET_RADIUS + plaza.height) / Math.max(dot, Math.cos(32 / PLANET_RADIUS)) - PLANET_RADIUS;
    h += (base - h) * blend;
  }
  if (h > 3.5) {
    const original=sampleMountainRise(dir,PLANET_RADIUS);
    const mountain = originalScatter ? original : Math.max(original,centralSkylineRise(dir,CENTRAL_FRAME,PLANET_RADIUS)) + foothillRise(dir, PLANET_RADIUS);
    if (mountain > 0) h += mountain * smoothstep(3.5, 15, h)
      * reliefAwayFromRegions(dir) * reliefAwayFromHighways(dir);
  } else if (h < -3.2) {
    h -= sampleOceanDepression(dir, -h) * reliefAwayFromRegions(dir);
  }
  const volcanic=originalScatter ? 0 : volcanicRise(dir,PLANET_RADIUS);
  if(volcanic>0)h+=volcanic*reliefAwayFromRegions(dir)*reliefAwayFromHighways(dir);
  return h;
}

// Physics intersects the exact, cached triangles used by the visible terrain.
// This also avoids running all region/noise functions for every collision substep.
export const TERRAIN_WIDTH_SEGMENTS=256;
export const TERRAIN_HEIGHT_SEGMENTS=168;
let terrainVertices:Float32Array|null=null;
let scatterVertices:Float32Array|null=null;
let maxTerrainRadius=PLANET_RADIUS;
const terrainRay=new THREE.Ray(new THREE.Vector3(),new THREE.Vector3());
const terrainA=new THREE.Vector3(),terrainB=new THREE.Vector3(),terrainC=new THREE.Vector3(),terrainPoint=new THREE.Vector3();
let terrainFallbacks=0;
let localTerrain:TerrainRefinement|undefined;
function ensureTerrainVertices(originalScatter=false):Float32Array {
  const cached=originalScatter ? scatterVertices : terrainVertices;
  if(cached)return cached;
  const w=TERRAIN_WIDTH_SEGMENTS,h=TERRAIN_HEIGHT_SEGMENTS;
  const vertices=new Float32Array((w+1)*(h+1)*3),dir=new THREE.Vector3();
  for(let y=0;y<=h;y++)for(let x=0;x<=w;x++){
    const phi=x/w*Math.PI*2,theta=y/h*Math.PI;
    dir.set(-Math.cos(phi)*Math.sin(theta),Math.cos(theta),Math.sin(phi)*Math.sin(theta));
    const radius=PLANET_RADIUS+getAnalyticElevation(dir,originalScatter),offset=(y*(w+1)+x)*3;
    maxTerrainRadius=Math.max(maxTerrainRadius,radius);
    vertices[offset]=dir.x*radius;vertices[offset+1]=dir.y*radius;vertices[offset+2]=dir.z*radius;
  }
  if(originalScatter){scatterVertices=vertices;return vertices;}
  terrainVertices=vertices;
  const platforms=SITE_GRADES.filter(site=>site.id==='canon_oeste'||site.id==='archipielago_este').map(site=>{
    const elevation=getUndamagedElevation(site.dir);
    return {frame:makeTangentFrame(site.dir,elevation),radius:PLANET_RADIUS+elevation};
  });
  localTerrain=new TerrainRefinement(vertices,w,h,CENTRAL_FRAME,PLANET_RADIUS,platforms);
  maxTerrainRadius=Math.max(maxTerrainRadius,localTerrain.outerRadius);
  return vertices;
}
/** The hull contains every terrain triangle, including the highest possible crater rim. */
export function getTerrainOuterRadius():number {
  ensureTerrainVertices();
  // TerrainDamage caps crater depth at 9.5 m and adds at most 25.5% at the rim.
  return maxTerrainRadius+2.5;
}
export function createTerrainGeometry():THREE.SphereGeometry {
  const geometry=new THREE.SphereGeometry(PLANET_RADIUS,TERRAIN_WIDTH_SEGMENTS,TERRAIN_HEIGHT_SEGMENTS);
  (geometry.attributes.position as THREE.BufferAttribute).array.set(ensureTerrainVertices());
  localTerrain!.refineGeometry(geometry);geometry.computeVertexNormals();return geometry;
}
function sampleTerrainTriangle(a:number,b:number,c:number,vertices:Float32Array):number {
  terrainA.fromArray(vertices,a*3);terrainB.fromArray(vertices,b*3);terrainC.fromArray(vertices,c*3);
  if(!terrainRay.intersectTriangle(terrainA,terrainB,terrainC,false,terrainPoint))return NaN;
  if(vertices===terrainVertices)localTerrain?.surface(a,b,terrainRay,terrainPoint,terrainA,terrainB,terrainC);
  return terrainPoint.length()-PLANET_RADIUS;
}
function sampleTerrainCell(cx:number,cy:number,vertices:Float32Array):number {
  const w=TERRAIN_WIDTH_SEGMENTS,h=TERRAIN_HEIGHT_SEGMENTS;
  if(cy<0||cy>=h)return NaN;cx=(cx+w)%w;
  const a=cy*(w+1)+cx+1,b=a-1,c=(cy+1)*(w+1)+cx,d=c+1;
  let result=cy!==0?sampleTerrainTriangle(a,b,d,vertices):NaN;
  if(!Number.isFinite(result)&&cy!==h-1)result=sampleTerrainTriangle(b,c,d,vertices);return result;
}
function sampleElevation(unitDir:THREE.Vector3,originalScatter:boolean):number {
  const vertices=ensureTerrainVertices(originalScatter),w=TERRAIN_WIDTH_SEGMENTS,h=TERRAIN_HEIGHT_SEGMENTS;
  if(Math.abs(unitDir.y)>.9999999999)return Math.abs(vertices[(unitDir.y>0?0:h*(w+1))*3+1])-PLANET_RADIUS;
  const phi=(Math.atan2(unitDir.z,-unitDir.x)+Math.PI*2)%(Math.PI*2),theta=Math.acos(clamp(unitDir.y,-1,1));
  const x=Math.min(w-1,Math.floor(phi/(Math.PI*2)*w)),y=Math.min(h-1,Math.floor(theta/Math.PI*h));
  terrainRay.direction.copy(unitDir);
  const result=sampleTerrainCell(x,y,vertices);if(Number.isFinite(result))return result;
  for(const dy of [-1,0,1])for(const dx of [-1,0,1])if(dx||dy){const neighbor=sampleTerrainCell(x+dx,y+dy,vertices);if(Number.isFinite(neighbor))return neighbor;}
  terrainFallbacks++;return getAnalyticElevation(unitDir,originalScatter);
}
export function getUndamagedElevation(unitDir:THREE.Vector3):number {
  return sampleElevation(unitDir,false);
}
/** Choose persistent vegetation identities and seeds independently from later changes to terrain relief. */
export function getNaturePlacementElevation(unitDir:THREE.Vector3):number {
  return sampleElevation(unitDir,true);
}
export function getPlanetElevation(unitDir: THREE.Vector3): number {
  return getUndamagedElevation(unitDir) + terrainDamage.displacement(unitDir);
}

/** Ground extrema in the tangent frame of a rigid foundation, including the interior of its footprint. */
export function footprintGround(position:THREE.Vector3, rotation:THREE.Quaternion, width:number,depth:number):[number,number] {
  const normal=new THREE.Vector3(0,1,0).applyQuaternion(rotation),p=new THREE.Vector3(),radial=new THREE.Vector3();
  const nx=Math.ceil(width/1.5),nz=Math.ceil(depth/1.5);
  let low=Infinity, high=-Infinity;
  for(let ix=0;ix<=nx;ix++) for(let iz=0;iz<=nz;iz++) {
    p.set(width*(ix/nx-.5),0,depth*(iz/nz-.5)).applyQuaternion(rotation).add(position);
    radial.copy(p).normalize();
    const offset=(PLANET_RADIUS+getPlanetElevation(radial)-p.length())/radial.dot(normal);
    low=Math.min(low,offset);high=Math.max(high,offset);
  }
  return [low,high];
}

/** Reserve city platforms, settlements and both verges of intercity roads. */
export function canExcavateTerrain(dir: THREE.Vector3): boolean {
  return reliefAwayFromRegions(dir) > 0 && reliefAwayFromHighways(dir) > 0;
}
export function getTerrainStats(){return {vertices:(TERRAIN_WIDTH_SEGMENTS+1)*(TERRAIN_HEIGHT_SEGMENTS+1)+(localTerrain?.positions.length??0)/3,fallbacks:terrainFallbacks};}

export function getPlanetSurface(unitDir: THREE.Vector3, h = getPlanetElevation(unitDir)): SurfaceType {
  if (h <= SEA_LEVEL + 0.15) return 'water';
  for (let i = 0; i < CITIES.length; i++) {
    const c = PLANET_REGIONS[i];
    const dot = unitDir.dot(c.centerDir);
    const ang = Math.acos(clamp(dot, -1, 1));
    if (ang < c.angularRadius * 0.88) {
      return c.id === 'forja_sur' || c.id === 'zona_pruebas' || c.id === 'puerto_delta' ? 'concrete' : 'asphalt';
    }
  }
  if (h < 2.2) return 'sand';
  return 'grass';
}

const _dirTmp = new THREE.Vector3();

/** Helper mapping flat legacy world position or 3D planet position cleanly */
export function getTerrainHeightAtPos(pos: THREE.Vector3): number {
  getUpAt(pos, _dirTmp);
  return getPlanetElevation(_dirTmp);
}

export function getNearestCityAtPos(pos: THREE.Vector3): CityInfo {
  getUpAt(pos, _dirTmp);
  let best = CITIES[0];
  let bestDot = -2;
  for (let i = 0; i < CITIES.length; i++) {
    const reg = PLANET_REGIONS[i];
    const d = _dirTmp.dot(reg.centerDir);
    if (d > bestDot) {
      bestDot = d;
      best = CITIES[i];
    }
  }
  return best;
}

export function getCoastalFactorAtPos(pos: THREE.Vector3): number {
  getUpAt(pos, _dirTmp);
  const elev = getPlanetElevation(_dirTmp);
  if (elev <= 1.0) return 1.0;
  if (elev >= 12.0) return 0.12;
  return clamp(1 - (elev - 1.0) / 11.0, 0.12, 1.0);
}

/** Central street start right on equatorial Central city surface */
export function getCentralStartWorldPos(): THREE.Vector3 {
  const central = getRegionDef('central');
  const out = new THREE.Vector3();
  placeOnSphere(central.frame, 17.8, 0.28, 37.5, out);
  return out;
}

export function getTestArenaStartWorldPos(): THREE.Vector3 {
  const arena = getRegionDef('zona_pruebas');
  const out = new THREE.Vector3();
  placeOnSphere(arena.frame, 0, 0.28, 28, out);
  return out;
}

export function getLocalSolarHours(worldHours:number,pos:THREE.Vector3):number {
  const noon=6+Math.atan2(pos.z,pos.x)*12/Math.PI;
  return ((worldHours-noon+12)%24+24)%24;
}

/** Continuous 24-hour world clock driving sunlight orbit & city day/night schedules */
export class WorldClock {
  public timeHours = 9.25; // Start at pleasant morning 09:15

  public advance(realDt: number): void {
    const hoursPerSec = 24 / GAMEPLAY_CONFIG.planet.dayLengthSec;
    this.timeHours = (this.timeHours + realDt * hoursPerSec) % 24;
  }

  public setTimeHours(h: number): void {
    this.timeHours = ((h % 24) + 24) % 24;
  }

  public getDayPhaseLabel(position?:THREE.Vector3): string {
    const h = position?getLocalSolarHours(this.timeHours,position):this.timeHours;
    if (h >= 6 && h < 11.5) return 'Mañana';
    if (h >= 11.5 && h < 17) return 'Mediodía / Tarde';
    if (h >= 17 && h < 20) return 'Atardecer';
    return 'Noche';
  }

  public formatClock(position?:THREE.Vector3): string {
    const localHours=position?getLocalSolarHours(this.timeHours,position):this.timeHours;
    const totalMins = Math.floor(localHours * 60) % (24 * 60);
    const hh = Math.floor(totalMins / 60);
    const mm = totalMins % 60;
    return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
  }

  /** Sun direction orbits around planet tilted ecliptic so Central sees morning sun & full day/night cycle */
  public getSunDir(out = new THREE.Vector3()): THREE.Vector3 {
    const theta = ((this.timeHours - 6) / 24) * Math.PI * 2;
    return out.set(Math.cos(theta), 0.32 * Math.sin(theta) + 0.18, Math.sin(theta)).normalize();
  }
}
