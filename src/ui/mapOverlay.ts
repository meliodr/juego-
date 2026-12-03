import * as THREE from 'three';
import { HudSnapshot } from '../types';
import { getHighwayProfiles } from '../world/roads';
import {
  CITIES,
  PLANET_REGIONS,
  dirToLatLon,
  getPlanetElevation,
  latLonToDir,
} from '../world/planet';

/**
 * Tangent-projected radar minimap around hero's local camera heading.
 */
export function drawMinimap(canvas: HTMLCanvasElement, snap: HudSnapshot): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rangeM = snap.mapRangeM;
  const scale = (w * 0.46) / rangeM;

  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = '#0c1f2e';
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.49, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.47, 0, Math.PI * 2);
  ctx.clip();

  // Concentric radar rings
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (const r of [w * 0.16, w * 0.31]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // City footprints in camera-local tangent coordinates
  for (const city of snap.localMapItems.cities) {
    const px = cx + city.dx * scale;
    const py = cy - city.dz * scale;
    ctx.fillStyle = `${city.color}28`;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(8, city.radius * scale), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `${city.color}88`;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // Actual navigable road graph and intact building sections in camera tangent space.
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#465c70'; ctx.lineWidth = Math.max(3, 9*scale);
  for (const [ax,az,bx,bz] of snap.mapRoads) {
    ctx.beginPath(); ctx.moveTo(cx+ax*scale,cy-az*scale); ctx.lineTo(cx+bx*scale,cy-bz*scale); ctx.stroke();
  }
  ctx.fillStyle='#263847';
  for (const poly of snap.mapSurfaces) {ctx.beginPath();poly.forEach(([x,z],i)=>i===0?ctx.moveTo(cx+x*scale,cy-z*scale):ctx.lineTo(cx+x*scale,cy-z*scale));ctx.closePath();ctx.fill();}
  ctx.fillStyle='#71869788'; ctx.strokeStyle='#adc1cf66'; ctx.lineWidth=0.7;
  for (const poly of snap.mapBuildings) {
    ctx.beginPath(); poly.forEach(([x,z],i)=>i===0?ctx.moveTo(cx+x*scale,cy-z*scale):ctx.lineTo(cx+x*scale,cy-z*scale)); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  if (snap.mapObjective) {
    const o = snap.mapObjective, len=Math.hypot(o.dx,o.dz), factor=Math.min(scale,w*0.4/Math.max(0.01,len));
    const x=cx+o.dx*factor, y=cy-o.dz*factor;
    ctx.strokeStyle='#fbbf24';ctx.fillStyle='#fbbf24';ctx.lineWidth=1.8;
    ctx.beginPath();ctx.moveTo(x,y-5);ctx.lineTo(x+5,y);ctx.lineTo(x,y+5);ctx.lineTo(x-5,y);ctx.closePath();ctx.stroke();
  }
  // Vehicles
  ctx.fillStyle = '#e2e8f0';
  for (const [dx, dz] of snap.localMapItems.vehicles) {
    ctx.fillRect(cx + dx * scale - 2, cy - dz * scale - 2, 4, 4);
  }

  // NPCs
  ctx.fillStyle = '#38bdf8';
  for (const [dx, dz] of snap.localMapItems.npcs) {
    ctx.beginPath();
    ctx.arc(cx + dx * scale, cy - dz * scale, 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Enemies
  ctx.fillStyle = '#ef4444';
  for (const [dx, dz] of snap.localMapItems.enemies) {
    ctx.beginPath();
    ctx.arc(cx + dx * scale, cy - dz * scale, 3.3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();ctx.translate(cx,cy);ctx.rotate(snap.mapHeroAngle);ctx.translate(-cx,-cy);
  // Hero center forward chevron
  ctx.fillStyle = '#34d6b5';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 7);
  ctx.lineTo(cx + 5, cy + 5);
  ctx.lineTo(cx, cy + 2);
  ctx.lineTo(cx - 5, cy + 5);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
  ctx.restore();
  const nx=cx+Math.sin(snap.mapNorthAngle)*w*0.40, ny=cy-Math.cos(snap.mapNorthAngle)*w*0.40;
  ctx.font='bold 12px system-ui';ctx.textAlign='center';ctx.fillStyle='#ffffff';ctx.strokeStyle='#061522';ctx.lineWidth=3;
  ctx.strokeText('N',nx,ny+4);ctx.fillText('N',nx,ny+4);
  ctx.font='10px system-ui';ctx.fillStyle='#d9e8f2';ctx.fillText(`${Math.round(rangeM)} m`,cx,h-10);

  ctx.strokeStyle = 'rgba(52,214,181,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.48, 0, Math.PI * 2);
  ctx.stroke();
}

let cachedMapBgCanvas: HTMLCanvasElement | null = null;
const _tmpDir = new THREE.Vector3();

function getOrBuildPlanetBackground(width: number, height: number): HTMLCanvasElement {
  if (cachedMapBgCanvas && cachedMapBgCanvas.width === width && cachedMapBgCanvas.height === height) {
    return cachedMapBgCanvas;
  }
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  const step = 4;
  for (let py = 0; py < height; py += step) {
    const latDeg = 90 - (py / height) * 180;
    for (let px = 0; px < width; px += step) {
      const lonDeg = (px / width) * 360 - 180;
      latLonToDir(latDeg, lonDeg, _tmpDir);
      const h = getPlanetElevation(_tmpDir);
      if (h <= 0.1) {
        ctx.fillStyle = h < -4 ? '#10324a' : '#184b6b';
      } else if (Math.abs(latDeg) > 68) {
        ctx.fillStyle = '#8fa4b8';
      } else if (h < 3.0) {
        ctx.fillStyle = '#c5b892';
      } else if (h < 14) {
        ctx.fillStyle = '#3c5c43';
      } else {
        ctx.fillStyle = '#5c5850';
      }
      ctx.fillRect(px, py, step, step);
    }
  }
  cachedMapBgCanvas = c;
  return c;
}

function latLonToCanvas(latDeg: number, lonDeg: number, w: number, h: number): [number, number] {
  const x = ((lonDeg + 180) / 360) * w;
  const y = ((90 - latDeg) / 180) * h;
  return [x, y];
}

export function mapCanvasClickToLatLon(canvas: HTMLCanvasElement, clientX: number, clientY: number): [number, number] {
  const rect = canvas.getBoundingClientRect();
  const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  const lonDeg = nx * 360 - 180;
  const latDeg = 90 - ny * 180;
  return [latDeg, lonDeg];
}

/**
 * Equirectangular global planet map with great-circle highways, poles, 7 cities + arena,
 * activities, custom spherical pin, and current hero lat/lon.
 */
export function drawFullWorldMap(canvas: HTMLCanvasElement, snap: HudSnapshot): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(getOrBuildPlanetBackground(w, h), 0, 0);

  // Graticule lines
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let lat = -60; lat <= 60; lat += 30) {
    const [, y] = latLonToCanvas(lat, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  for (let lon = -120; lon <= 120; lon += 60) {
    const [x] = latLonToCanvas(0, lon, w, h);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  // Use the same centerline as the visible deck and its support.
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.lineWidth = 2;
  for (const road of getHighwayProfiles()) {
    ctx.beginPath();
    let previousX: number | null = null;
    for (const station of road.stations) {
      const { latDeg, lonDeg } = dirToLatLon(station.center);
      const [x, y] = latLonToCanvas(latDeg, lonDeg, w, h);
      if (previousX === null || Math.abs(x - previousX) > w * 0.45) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      previousX = x;
    }
    ctx.stroke();
  }

  // Rural & polar stops
  for (const reg of PLANET_REGIONS) {
    if (reg.isCity) continue;
    const [rx, ry] = latLonToCanvas(reg.latDeg, reg.lonDeg, w, h);
    ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
    ctx.beginPath();
    ctx.arc(rx, ry, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(reg.name, rx, Math.max(14, Math.min(h - 6, ry - 7)));
  }

  // 7 Fictional Cities + Zona de Pruebas
  for (const c of CITIES) {
    const [cx, cy] = latLonToCanvas(c.latDeg, c.lonDeg, w, h);
    ctx.fillStyle = `${c.color}36`;
    ctx.strokeStyle = c.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, c.id === 'zona_pruebas' ? 11 : 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(c.name, cx, cy - 19);
  }

  // Activities projected from 3D world position to lat/lon
  const tmpPos = new THREE.Vector3();
  for (const a of snap.activities) {
    if (a.status === 'completed') continue;
    tmpPos.set(a.pos[0], a.pos[1], a.pos[2]).normalize();
    const { latDeg, lonDeg } = dirToLatLon(tmpPos);
    const [ax, ay] = latLonToCanvas(latDeg, lonDeg, w, h);
    ctx.fillStyle = a.status === 'active' ? '#f59e0b' : '#34d6b5';
    ctx.beginPath();
    ctx.arc(ax, ay, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#09121a';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // Custom spherical marker
  if (snap.customMarker) {
    const [mx, my] = latLonToCanvas(snap.customMarker.latDeg, snap.customMarker.lonDeg, w, h);
    ctx.strokeStyle = '#ec4899';
    ctx.fillStyle = '#ec4899';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(mx, my, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(mx, my, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Hero position marker
  const [hx, hy] = latLonToCanvas(snap.latDeg, snap.lonDeg, w, h);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#34d6b5';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(hx, hy, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Poles banner labels
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('POLO NORTE (+90°)', 12, 16);
  ctx.fillText('POLO SUR (-90°)', 12, h - 8);
}
