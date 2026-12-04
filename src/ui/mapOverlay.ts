import * as THREE from 'three';
import type { CityId, HudSnapshot } from '../types';
import { getCityDistrict } from '../world/cityDistricts';
import { getHighwayProfiles } from '../world/roads';
import {
  CITIES, PLANET_RADIUS, PLANET_REGIONS, SEA_LEVEL,
  dirToLatLon, getPlanetElevation, getRegionDef, latLonToDir, placeOnSphere,
} from '../world/planet';

export const CITY_MAP_TYPES: Record<CityId, string> = {
  central: 'Metrópolis',
  forja_sur: 'Industrial',
  cumbre_alta: 'Montaña',
  puerto_delta: 'Marítima',
  vertice_norte: 'Tecnológica',
  bazar_alba: 'Comercial',
  estacion_meridiana: 'Logística',
  costa_ambar: 'Costera',
  altos_de_lumbre: 'Torres y terrazas',
  villa_olivar: 'Residencial',
  nova_austral: 'Industrial austral',
  zona_pruebas: 'Experimental',
};

const TERRAIN_COLORS = {
  abyss: [8, 18, 35],
  deep: [13, 31, 49],
  coastal: [23, 64, 77],
  shore: [109, 106, 76],
  green: [59, 82, 68],
  rock: [103, 100, 87],
  ridge: [172, 163, 142],
  snow: [174, 186, 182],
} as const;

type Color = readonly [number, number, number];
type Point = readonly [number, number];
type Bounds = { x: number; y: number; w: number; h: number };
type MapPin = { x: number; y: number; radius: number; name: string; type?: string; cityId?: CityId; color: string };

function terrainInk(h: number): [Color, Color, number] {
  const { abyss, deep, coastal, shore, green, rock, ridge } = TERRAIN_COLORS;
  if (h < SEA_LEVEL - 15) return [abyss, deep, THREE.MathUtils.smoothstep(h, SEA_LEVEL - 105, SEA_LEVEL - 15)];
  if (h < SEA_LEVEL) return [deep, coastal, THREE.MathUtils.smoothstep(h, SEA_LEVEL - 15, SEA_LEVEL)];
  if (h < SEA_LEVEL + 2.6) return [shore, green, THREE.MathUtils.smoothstep(h, SEA_LEVEL, SEA_LEVEL + 2.6)];
  if (h > 52) return [rock, ridge, THREE.MathUtils.smoothstep(h, 52, 166)];
  return [green, rock, THREE.MathUtils.smoothstep(h, 5, 52)];
}

function drawCityGlyph(ctx: CanvasRenderingContext2D, cityId: CityId, x: number, y: number, scale = 1): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (cityId) {
    case 'central':
      ctx.moveTo(-6, 6); ctx.lineTo(-6, -1); ctx.lineTo(-2, -1); ctx.lineTo(-2, 6);
      ctx.moveTo(-2, -4); ctx.lineTo(2, -4); ctx.lineTo(2, 6);
      ctx.moveTo(2, 1); ctx.lineTo(6, 1); ctx.lineTo(6, 6);
      ctx.moveTo(0, -6); ctx.lineTo(0, -4);
      ctx.moveTo(-7, 6); ctx.lineTo(7, 6);
      break;
    case 'forja_sur':
      ctx.moveTo(-6, 6); ctx.lineTo(-6, -2); ctx.lineTo(-2, 0); ctx.lineTo(-2, -2);
      ctx.lineTo(2, 0); ctx.lineTo(2, -5); ctx.lineTo(5, -5); ctx.lineTo(6, 6); ctx.closePath();
      ctx.moveTo(-3, 3); ctx.lineTo(-2, 3); ctx.moveTo(1, 3); ctx.lineTo(2, 3);
      break;
    case 'puerto_delta':
      ctx.arc(0, -4, 1.6, 0, Math.PI * 2);
      ctx.moveTo(0, -2.3); ctx.lineTo(0, 6);
      ctx.moveTo(-3.5, 0); ctx.lineTo(3.5, 0);
      ctx.moveTo(-6, 2); ctx.quadraticCurveTo(-6, 7, 0, 6);
      ctx.quadraticCurveTo(6, 7, 6, 2);
      break;
    case 'cumbre_alta':
      ctx.moveTo(-7, 5); ctx.lineTo(-1, -5); ctx.lineTo(6, 5); ctx.closePath();
      ctx.moveTo(-3.5, -1); ctx.lineTo(-1, 1); ctx.lineTo(1, -2);
      break;
    case 'vertice_norte':
      ctx.moveTo(-6, 5); ctx.lineTo(-6, 0); ctx.lineTo(0, -5); ctx.lineTo(6, 0);
      ctx.lineTo(6, 5); ctx.closePath();
      ctx.moveTo(0, 5); ctx.lineTo(0, 0);
      ctx.moveTo(-2, 1); ctx.lineTo(2, 1);
      break;
    case 'bazar_alba':
      ctx.moveTo(-6, -5); ctx.lineTo(6, -5); ctx.lineTo(7, -1); ctx.lineTo(-7, -1); ctx.closePath();
      ctx.moveTo(-5, -1); ctx.lineTo(-5, 5); ctx.lineTo(5, 5); ctx.lineTo(5, -1);
      ctx.moveTo(0, -5); ctx.lineTo(0, -1); ctx.moveTo(0, 2); ctx.lineTo(0, 5);
      break;
    case 'estacion_meridiana':
      ctx.moveTo(1, -6); ctx.lineTo(-5, 1); ctx.lineTo(-1, 1); ctx.lineTo(-2, 6);
      ctx.lineTo(5, -1); ctx.lineTo(1, -1); ctx.closePath();
      break;
    case 'costa_ambar':
      ctx.moveTo(-5, 3); ctx.lineTo(2, -6); ctx.lineTo(2, 3); ctx.closePath();
      ctx.moveTo(-7, 5); ctx.quadraticCurveTo(-4, 7, -1, 5); ctx.quadraticCurveTo(2, 7, 6, 5);
      break;
    case 'altos_de_lumbre':
      ctx.moveTo(-6, 6); ctx.lineTo(-6, 1); ctx.lineTo(-3, 1); ctx.lineTo(-3, -3);
      ctx.lineTo(0, -3); ctx.lineTo(0, -6); ctx.lineTo(3, -6); ctx.lineTo(3, 1);
      ctx.lineTo(6, 1); ctx.lineTo(6, 6); ctx.closePath();
      break;
    case 'villa_olivar':
      ctx.moveTo(-6, 4); ctx.quadraticCurveTo(-4, -5, 6, -5); ctx.quadraticCurveTo(5, 5, -6, 4);
      ctx.moveTo(-6, 6); ctx.lineTo(3, -2);
      break;
    case 'nova_austral':
      ctx.moveTo(-6, 6); ctx.lineTo(-6, 0); ctx.lineTo(-3, -3); ctx.lineTo(0, 0);
      ctx.lineTo(3, -3); ctx.lineTo(6, 0); ctx.lineTo(6, 6); ctx.closePath();
      ctx.moveTo(-3, 3); ctx.lineTo(3, 3);
      break;
    case 'zona_pruebas':
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.moveTo(-6, 0); ctx.lineTo(-2, 0); ctx.moveTo(2, 0); ctx.lineTo(6, 0);
      ctx.moveTo(0, -6); ctx.lineTo(0, -2); ctx.moveTo(0, 2); ctx.lineTo(0, 6);
      break;
  }
  ctx.stroke();
  ctx.restore();
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(x, y - radius); ctx.lineTo(x + radius, y);
  ctx.lineTo(x, y + radius); ctx.lineTo(x - radius, y); ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#0a1723';
  ctx.lineWidth = 1.3;
  ctx.fill();
  ctx.stroke();
}

function drawMapPolygon(ctx: CanvasRenderingContext2D, polygon: readonly Point[], cx: number, cy: number, scale: number): void {
  ctx.beginPath();
  polygon.forEach(([x, z], i) => {
    if (i === 0) ctx.moveTo(cx + x * scale, cy - z * scale);
    else ctx.lineTo(cx + x * scale, cy - z * scale);
  });
  ctx.closePath();
}

const miniUp = new THREE.Vector3();
const miniNorth = new THREE.Vector3();
const miniEast = new THREE.Vector3();
const miniRight = new THREE.Vector3();
const miniForward = new THREE.Vector3();
const miniDir = new THREE.Vector3();
const miniOrigin = new THREE.Vector3();
const cachedMiniOrigin = new THREE.Vector3(Infinity, Infinity, Infinity);
let cachedMiniNorthAngle = Infinity;
let cachedMiniRange = 0;
let cachedMiniTerrain: HTMLCanvasElement | null = null;

function fillMinimapBasis(snap: HudSnapshot): void {
  miniOrigin.fromArray(snap.playerPos);
  miniUp.copy(miniOrigin).normalize();
  miniNorth.set(0, 1, 0).addScaledVector(miniUp, -miniUp.y);
  if (miniNorth.lengthSq() < 1e-8) miniNorth.set(0, 0, 1).addScaledVector(miniUp, -miniUp.z);
  miniNorth.normalize();
  miniEast.crossVectors(miniNorth, miniUp).normalize();
  const sine = Math.sin(snap.mapNorthAngle), cosine = Math.cos(snap.mapNorthAngle);
  miniRight.copy(miniEast).multiplyScalar(cosine).addScaledVector(miniNorth, sine);
  miniForward.copy(miniNorth).multiplyScalar(cosine).addScaledVector(miniEast, -sine);
}

function getMinimapTerrain(snap: HudSnapshot): HTMLCanvasElement {
  const angleChange = snap.mapNorthAngle - cachedMiniNorthAngle;
  if (cachedMiniTerrain && cachedMiniOrigin.distanceToSquared(miniOrigin) < 144
    && Math.abs(Math.atan2(Math.sin(angleChange), Math.cos(angleChange))) < 0.08
    && Math.abs(cachedMiniRange - snap.mapRangeM) < 8) return cachedMiniTerrain;

  const tile = cachedMiniTerrain ?? document.createElement('canvas');
  const size = 24;
  tile.width = tile.height = size;
  const ctx = tile.getContext('2d')!;
  const pixels = ctx.createImageData(size, size);
  const span = snap.mapRangeM / 0.46;
  const frost = THREE.MathUtils.smoothstep(Math.abs(snap.latDeg), 58, 84);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    miniDir.copy(miniUp).multiplyScalar(PLANET_RADIUS)
      .addScaledVector(miniRight, ((x + 0.5) / size - 0.5) * span)
      .addScaledVector(miniForward, (0.5 - (y + 0.5) / size) * span).normalize();
    const h = getPlanetElevation(miniDir);
    const [a, b, t] = terrainInk(h);
    const snow = h >= SEA_LEVEL ? frost : 0;
    const p = (x + y * size) * 4;
    for (let c = 0; c < 3; c++) {
      const base = THREE.MathUtils.lerp(a[c], b[c], t);
      pixels.data[p + c] = THREE.MathUtils.lerp(base, TERRAIN_COLORS.snow[c], snow) * 0.61;
    }
    pixels.data[p + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  cachedMiniOrigin.copy(miniOrigin);
  cachedMiniNorthAngle = snap.mapNorthAngle;
  cachedMiniRange = snap.mapRangeM;
  cachedMiniTerrain = tile;
  return tile;
}

const districtLandmarks = new Map<CityId, THREE.Vector3[]>();
function getDistrictLandmarks(cityId: CityId): THREE.Vector3[] {
  const cached = districtLandmarks.get(cityId);
  if (cached) return cached;
  const frame = getRegionDef(cityId).frame;
  const points = getCityDistrict(cityId)?.landmarks.map(({x, z}) => {
    const pos = new THREE.Vector3();
    placeOnSphere(frame, x, 0, z, pos);
    return pos;
  }) ?? [];
  districtLandmarks.set(cityId, points);
  return points;
}

/** Camera-relative radar, using the same roads, footprints and terrain as the level. */
export function drawMinimap(canvas: HTMLCanvasElement, snap: HudSnapshot, cityLandmark?: THREE.Vector3): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width, h = canvas.height, cx = w * 0.5, cy = h * 0.5;
  const radius = w * 0.46, scale = radius / snap.mapRangeM;
  const currentCity = CITIES.find(city => city.id === snap.currentCity);

  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#101f2b';
  ctx.fill();
  ctx.save();
  ctx.clip();
  fillMinimapBasis(snap);
  ctx.drawImage(getMinimapTerrain(snap), 0, 0, w, h);

  for (const city of snap.localMapItems.cities) {
    ctx.beginPath();
    ctx.arc(cx + city.dx * scale, cy - city.dz * scale, Math.max(8, city.radius * scale), 0, Math.PI * 2);
    ctx.fillStyle = city.color + '13';
    ctx.fill();
    ctx.strokeStyle = city.color + '6b';
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  ctx.lineCap = 'round';
  ctx.strokeStyle = '#101d26';
  ctx.lineWidth = Math.max(4, 11 * scale);
  ctx.beginPath();
  for (const [ax, az, bx, bz] of snap.mapRoads) {
    ctx.moveTo(cx + ax * scale, cy - az * scale);
    ctx.lineTo(cx + bx * scale, cy - bz * scale);
  }
  ctx.stroke();
  ctx.strokeStyle = '#879497';
  ctx.lineWidth *= 0.57;
  ctx.stroke();

  ctx.fillStyle = '#66757b';
  for (const poly of snap.mapSurfaces) {
    drawMapPolygon(ctx, poly, cx, cy, scale);
    ctx.fill();
  }
  ctx.fillStyle = '#b4ae9da4';
  ctx.strokeStyle = '#111e2ac7';
  ctx.lineWidth = 0.75;
  for (const poly of snap.mapBuildings) {
    drawMapPolygon(ctx, poly, cx, cy, scale);
    ctx.fill();
    ctx.stroke();
  }

  if (currentCity) {
    const cityGeometry = cityLandmark ? [cityLandmark] : getDistrictLandmarks(currentCity.id);
    for (const point of cityGeometry) {
      miniDir.subVectors(point, miniOrigin);
      const x = cx + miniDir.dot(miniRight) * scale;
      const y = cy - miniDir.dot(miniForward) * scale;
      if (Math.hypot(x - cx, y - cy) > radius - 7) continue;
      ctx.fillStyle = '#0a1723';
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = currentCity.color;
      drawCityGlyph(ctx, currentCity.id, x, y, 0.68);
    }
  }

  ctx.strokeStyle = '#edf1de28';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 5]);
  for (const r of [radius * 0.36, radius * 0.67]) {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.setLineDash([]);

  if (snap.mapObjective) {
    const o = snap.mapObjective, length = Math.hypot(o.dx, o.dz);
    const factor = Math.min(scale, (radius - 7) / Math.max(0.01, length));
    diamond(ctx, cx + o.dx * factor, cy - o.dz * factor, 6, '#fbbf24');
  }
  ctx.fillStyle = '#e2e8f0';
  for (const [dx, dz] of snap.localMapItems.vehicles) {
    ctx.fillRect(cx + dx * scale - 1.6, cy - dz * scale - 1.6, 3.2, 3.2);
  }
  for (const [points, color, dotRadius] of [
    [snap.localMapItems.npcs, '#7cdbff', 2.1], [snap.localMapItems.enemies, '#ff706e', 3.4],
  ] as const) {
    ctx.fillStyle = color;
    for (const [dx, dz] of points) {
      ctx.beginPath(); ctx.arc(cx + dx * scale, cy - dz * scale, dotRadius, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.translate(cx, cy);
  ctx.rotate(snap.mapHeroAngle);
  ctx.fillStyle = '#e5ffee';
  ctx.strokeStyle = '#102a32';
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.moveTo(0, -8); ctx.lineTo(6, 6); ctx.lineTo(0, 3); ctx.lineTo(-6, 6); ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const compassRadius = w * 0.39;
  const nx = cx + Math.sin(snap.mapNorthAngle) * compassRadius, ny = cy - Math.cos(snap.mapNorthAngle) * compassRadius;
  ctx.font = '700 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#eef7f7'; ctx.strokeStyle = '#061522'; ctx.lineWidth = 3;
  ctx.strokeText('N', nx, ny); ctx.fillText('N', nx, ny);

  const badge = (currentCity ? CITY_MAP_TYPES[currentCity.id] + ' · ' : '') + Math.round(snap.mapRangeM) + ' m';
  ctx.font = '700 10px system-ui';
  const labelWidth = ctx.measureText(badge).width + 18;
  ctx.fillStyle = '#0a1723';
  ctx.beginPath(); ctx.roundRect(cx - labelWidth / 2, h - 23, labelWidth, 16, 8); ctx.fill();
  ctx.fillStyle = '#deefe9'; ctx.fillText(badge, cx, h - 15);
  ctx.textBaseline = 'alphabetic';
  ctx.strokeStyle = 'rgba(125, 208, 196, 0.76)';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cx, cy, radius + 2, 0, 2 * Math.PI); ctx.stroke();
}

let atlasCache: HTMLCanvasElement | null = null;

function drawPlanetRelief(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const detail = document.createElement('canvas');
  const w = detail.width = Math.ceil(width / 2.7), h = detail.height = Math.ceil(height / 2.7);
  const brush = detail.getContext('2d')!;
  const pixels = brush.createImageData(w, h);
  const elevations = new Float32Array(w * h);
  const dir = new THREE.Vector3();
  for (let y = 0; y < h; y++) {
    const latDeg = 90 - (y + 0.5) / h * 180;
    for (let x = 0; x < w; x++) {
      latLonToDir(latDeg, (x + 0.5) / w * 360 - 180, dir);
      elevations[x + y * w] = getPlanetElevation(dir);
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const index = x + y * w, elev = elevations[index];
    const west = elevations[(x + w - 1) % w + y * w];
    const north = elevations[x + Math.max(0, y - 1) * w];
    const [a, b, t] = terrainInk(elev);
    const snow = elev >= SEA_LEVEL ? THREE.MathUtils.smoothstep(Math.abs(90 - (y + 0.5) / h * 180), 58, 84) : 0;
    const coast = elev >= SEA_LEVEL && Math.min(west, north) < SEA_LEVEL;
    const contour = elev - SEA_LEVEL > 4 && (
      Math.floor((elev - SEA_LEVEL) / 10) !== Math.floor((west - SEA_LEVEL) / 10)
      || Math.floor((elev - SEA_LEVEL) / 10) !== Math.floor((north - SEA_LEVEL) / 10)
    );
    const light = THREE.MathUtils.clamp((elev - west + elev - north) * 1.5, -15, 15) + (coast ? 28 : contour ? -7 : 0);
    for (let c = 0; c < 3; c++) {
      const base = THREE.MathUtils.lerp(a[c], b[c], t);
      pixels.data[index * 4 + c] = THREE.MathUtils.lerp(base, TERRAIN_COLORS.snow[c], snow) + light;
    }
    pixels.data[index * 4 + 3] = 255;
  }
  brush.putImageData(pixels, 0, 0);
  ctx.drawImage(detail, 0, 0, width, height);
}

function latLonToCanvas(latDeg: number, lonDeg: number, w: number, h: number): [number, number] {
  return [(lonDeg + 180) / 360 * w, (90 - latDeg) / 180 * h];
}

export function mapCanvasClickToLatLon(canvas: HTMLCanvasElement, clientX: number, clientY: number): [number, number] {
  const rect = canvas.getBoundingClientRect();
  const nx = THREE.MathUtils.clamp((clientX - rect.left) / rect.width, 0, 1);
  const ny = THREE.MathUtils.clamp((clientY - rect.top) / rect.height, 0, 1);
  return [90 - ny * 180, nx * 360 - 180];
}

function drawGraticule(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.strokeStyle = '#c4daca31';
  ctx.lineWidth = 0.7;
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  for (let lat = -60; lat <= 60; lat += 30) {
    const [, y] = latLonToCanvas(lat, 0, w, h);
    ctx.moveTo(0, y); ctx.lineTo(w, y);
  }
  for (let lon = -120; lon <= 120; lon += 60) {
    const [x] = latLonToCanvas(0, lon, w, h);
    ctx.moveTo(x, 0); ctx.lineTo(x, h);
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawHighwayPaths(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const route = new Path2D(), bridges = new Path2D();
  for (const road of getHighwayProfiles()) {
    let last: Point | null = null;
    for (const station of road.stations) {
      const { latDeg, lonDeg } = dirToLatLon(station.center);
      const next = latLonToCanvas(latDeg, lonDeg, w, h);
      if (!last || Math.abs(next[0] - last[0]) > w * 0.45) route.moveTo(...next);
      else {
        route.lineTo(...next);
        if (station.bridge) {
          bridges.moveTo(...last); bridges.lineTo(...next);
        }
      }
      last = next;
    }
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#101b24'; ctx.lineWidth = 3.2; ctx.stroke(route);
  ctx.strokeStyle = '#e6cda2'; ctx.lineWidth = 1.35; ctx.stroke(route);
  ctx.strokeStyle = '#8fdded'; ctx.stroke(bridges);
}

function intersects(a: Bounds, b: Bounds): boolean {
  const margin = 3;
  return a.x < b.x + b.w + margin && a.x + a.w + margin > b.x
    && a.y < b.y + b.h + margin && a.y + a.h + margin > b.y;
}

function drawPinLabels(ctx: CanvasRenderingContext2D, pins: MapPin[], w: number, h: number): void {
  const occupied: Bounds[] = pins.map(({x, y, radius}) =>
    ({x: x - radius, y: y - radius, w: radius * 2, h: radius * 2}));
  for (const pin of pins) {
    const font = pin.cityId ? '700 13px system-ui' : '600 11px system-ui';
    const typeFont = '600 10px system-ui';
    ctx.font = font;
    let width = ctx.measureText(pin.name).width + 16;
    if (pin.type) {
      ctx.font = typeFont;
      width = Math.max(width, ctx.measureText(pin.type).width + 16);
    }
    const height = pin.type ? 35 : 20;
    const { x, y, radius } = pin;
    const offset = radius + 6;
    const options = [
      {x: x + offset, y: y - height / 2}, {x: x - offset - width, y: y - height / 2},
      {x: x - width / 2, y: y - offset - height}, {x: x - width / 2, y: y + offset},
      {x: x + offset, y: y - offset - height}, {x: x + offset, y: y + offset},
      {x: x - offset - width, y: y - offset - height}, {x: x - offset - width, y: y + offset},
    ];
    let label: Bounds | undefined;
    for (const option of options) {
      const candidate = {
        x: THREE.MathUtils.clamp(option.x, 5, w - 5 - width),
        y: THREE.MathUtils.clamp(option.y, 5, h - 5 - height),
        w: width, h: height,
      };
      if (!occupied.some(previous => intersects(candidate, previous))) {
        label = candidate;
        occupied.push(candidate);
        break;
      }
    }
    if (!label) continue;
    ctx.fillStyle = '#0b1926e8';
    ctx.beginPath(); ctx.roundRect(label.x, label.y, label.w, label.h, 5); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = font; ctx.fillStyle = '#faf6e7';
    ctx.fillText(pin.name, label.x + 8, label.y + (pin.type ? 11 : 10));
    if (pin.type) {
      ctx.font = typeFont; ctx.fillStyle = pin.color;
      ctx.fillText(pin.type, label.x + 8, label.y + 25);
    }
  }
  ctx.textBaseline = 'alphabetic';
}

function buildAtlas(w: number, h: number): HTMLCanvasElement {
  if (atlasCache?.width === w && atlasCache.height === h) return atlasCache;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  drawPlanetRelief(ctx, w, h);
  drawGraticule(ctx, w, h);
  drawHighwayPaths(ctx, w, h);

  const pins: MapPin[] = CITIES.map(city => {
    const [x, y] = latLonToCanvas(city.latDeg, city.lonDeg, w, h);
    return { x, y, radius: 11, name: city.name, type: CITY_MAP_TYPES[city.id], cityId: city.id, color: city.color };
  });
  for (const reg of PLANET_REGIONS) {
    if (reg.isCity) continue;
    const [x, y] = latLonToCanvas(reg.latDeg, reg.lonDeg, w, h);
    pins.push({x, y: THREE.MathUtils.clamp(y, 9, h - 9), radius: 4, name: reg.name, color: '#d2dfdd'});
  }
  drawPinLabels(ctx, pins, w, h);
  for (const pin of pins) {
    if (pin.cityId) {
      ctx.fillStyle = '#0b1926';
      ctx.strokeStyle = pin.color;
      ctx.lineWidth = 1.7;
      ctx.beginPath(); ctx.arc(pin.x, pin.y, pin.radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      drawCityGlyph(ctx, pin.cityId, pin.x, pin.y);
    } else diamond(ctx, pin.x, pin.y, pin.radius, pin.color);
  }
  atlasCache = canvas;
  return canvas;
}

/** Interactive equirectangular atlas. Geographic cursor and rendering share one projection. */
export function drawFullWorldMap(canvas: HTMLCanvasElement, snap: HudSnapshot,
  landmarks: readonly { pos: THREE.Vector3 }[] = []): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(buildAtlas(w, h), 0, 0);

  const pos = new THREE.Vector3();
  for (const landmark of landmarks) {
    const { latDeg, lonDeg } = dirToLatLon(pos.copy(landmark.pos).normalize());
    const [x, y] = latLonToCanvas(latDeg, lonDeg, w, h);
    diamond(ctx, x, THREE.MathUtils.clamp(y, 5, h - 5), 4, '#edc687');
  }
  for (const a of snap.activities) {
    if (a.status === 'completed') continue;
    const { latDeg, lonDeg } = dirToLatLon(pos.fromArray(a.pos).normalize());
    const [ax, ay] = latLonToCanvas(latDeg, lonDeg, w, h);
    diamond(ctx, ax, ay, a.status === 'active' ? 5.5 : 4, a.status === 'active' ? '#ffd075' : '#84e2af');
  }
  if (snap.customMarker) {
    const [mx, my] = latLonToCanvas(snap.customMarker.latDeg, snap.customMarker.lonDeg, w, h);
    ctx.strokeStyle = '#f5a5ef';
    ctx.lineWidth = 1.75;
    ctx.beginPath(); ctx.arc(mx, my, 8, 0, Math.PI * 2); ctx.stroke();
    diamond(ctx, mx, my, 4.5, '#f5a5ef');
  }
  const [hx, hy] = latLonToCanvas(snap.latDeg, snap.lonDeg, w, h);
  ctx.strokeStyle = '#0a1723'; ctx.lineWidth = 2; ctx.fillStyle = '#f4fff7';
  ctx.beginPath(); ctx.arc(hx, hy, 4.25, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}
