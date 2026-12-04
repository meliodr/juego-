import * as THREE from 'three';
import type { FrontageStyle } from './frontage';

const covers = new Map<FrontageStyle, THREE.MeshStandardMaterial>();

/** Finish only the horizontal roof plates. The wall coping has its own stone material. */
export function rooftopFinish(style: FrontageStyle): THREE.MeshStandardMaterial {
  const cached = covers.get(style);
  if (cached) return cached;
  const paving = style === 'terracotta' || style === 'limestone';
  const side = 256;
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = side;
  const ctx = sheet.getContext('2d')!;
  const height = document.createElement('canvas');
  height.width = height.height = side;
  const relief = height.getContext('2d')!;
  const undercoat = {terracotta:'#92735d',limestone:'#ab9e89',brick:'#7b7c78',slate:'#65706f'}[style];
  let seed = 1741;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  ctx.fillStyle = undercoat; ctx.fillRect(0, 0, side, side);
  relief.fillStyle = '#909090'; relief.fillRect(0, 0, side, side);
  const rows = paving ? 12 : 8, cols = paving ? 9 : 2;
  const w = side / cols, h = side / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = -1; col < cols; col++) {
      const x = (col + (row % 2) * .5) * w, y = row * h;
      ctx.fillStyle = 'rgba(34,32,29,' + (.018 + random() * .12) + ')';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = paving ? 'rgba(52,46,38,.46)' : 'rgba(38,41,39,.54)';
      ctx.fillRect(x, y, w, 1.4); ctx.fillRect(x, y, 1.1, h);
      ctx.fillStyle = 'rgba(237,226,202,.32)'; ctx.fillRect(x, y + 1.4, w, 1);
      relief.fillStyle = paving ? '#505050' : '#bfbfbf';
      relief.fillRect(x, y, w, 1.3); relief.fillRect(x, y, 1, h);
    }
  }
  // Low-contrast aggregate and fine grit break up long stretches without glittering in the mipmaps.
  for (let i = 0; i < 5200; i++) {
    const x = random() * side, y = random() * side;
    ctx.fillStyle = i % 2 ? 'rgba(242,232,207,.12)' : 'rgba(54,51,47,.14)';
    ctx.fillRect(x, y, .8 + random(), .6 + random());
  }
  const color = new THREE.CanvasTexture(sheet), bump = new THREE.CanvasTexture(height);
  color.colorSpace = THREE.SRGBColorSpace;
  color.anisotropy = bump.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({
    name: paving ? 'Cubierta de baldosas ' + style : 'Cubierta de lámina mineral ' + style,
    map: color, bumpMap: bump, roughness: paving ? .89 : .95, bumpScale: .012
  });
  covers.set(style, mat);
  return mat;
}
