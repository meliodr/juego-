import * as THREE from 'three';

const finishes = {
  travertine: { name: 'Travertino de Central', tint: 0xd2bd99, roughness: .83, metalness: 0, relief: .023, meters: 2.8 },
  copper: { name: 'Cobre patinado', tint: 0x8c6b4c, roughness: .7, metalness: .78, relief: .008, meters: 2.2 },
  terracotta: { name: 'Terracota cocida', tint: 0xab694b, roughness: .9, metalness: 0, relief: .016, meters: 1.8 },
  concrete: { name: 'Hormigón visto', tint: 0xa4aaa6, roughness: .88, metalness: 0, relief: .021, meters: 2.5 },
} as const;
export type ArchitecturalFinish = keyof typeof finishes;
const materials = new Map<ArchitecturalFinish, THREE.MeshStandardMaterial>();
const tiles = new Map<ArchitecturalFinish, HTMLCanvasElement>();

export function architecturalSurface(finish: ArchitecturalFinish): THREE.MeshStandardMaterial {
  let material = materials.get(finish);
  if (material) return material;
  const spec = finishes[finish];
  material = new THREE.MeshStandardMaterial({ name: spec.name, color: spec.tint,
    roughness: spec.roughness, metalness: spec.metalness, bumpScale: spec.relief });
  material.userData.surfaceTileMeters = spec.meters;
  materials.set(finish, material);
  return material;
}

function tileFrom(sheet: HTMLImageElement, column: number, row: number): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = sheet.naturalWidth / 2;
  tile.height = sheet.naturalHeight / 2;
  tile.getContext('2d')!.drawImage(sheet, column * tile.width, row * tile.height, tile.width,
    tile.height, 0, 0, tile.width, tile.height);
  return tile;
}

function texture(tile: HTMLCanvasElement, color: boolean): THREE.CanvasTexture {
  const result = new THREE.CanvasTexture(tile);
  result.wrapS = result.wrapT = THREE.RepeatWrapping;
  result.anisotropy = 4;
  if (color) result.colorSpace = THREE.SRGBColorSpace;
  return result;
}

/** Decode before building the near and distant façade atlases, so both bake the same wall. */
export async function loadArchitecturalSurfaces(): Promise<void> {
  const load = async (name: string) => {
    const image = new Image();
    image.src = './assets/arquitectura/' + name + '.webp';
    await image.decode();
    return image;
  };
  try {
    const [colorSheet, finishSheet] = await Promise.all([load('revestimientos'), load('relieve-acabado')]);
    const order: ArchitecturalFinish[] = ['travertine', 'copper', 'terracotta', 'concrete'];
    order.forEach((finish, i) => {
      const tint = tileFrom(colorSheet, i % 2, Math.floor(i / 2));
      const packed = texture(tileFrom(finishSheet, i % 2, Math.floor(i / 2)), false);
      tiles.set(finish, tint);
      const material = architecturalSurface(finish);
      material.color.set(0xffffff);
      material.map = texture(tint, true);
      // R stores shallow relief, G stores roughness and B distinguishes exposed copper from oxide.
      material.bumpMap = material.roughnessMap = packed;
      material.roughness = 1;
      if (finish === 'copper') { material.metalnessMap = packed; material.metalness = 1; }
      material.needsUpdate = true;
    });
  } catch {
    // The painted base materials also serve offline builds missing the optional atlas.
  }
}

export function paintCladding(ctx: CanvasRenderingContext2D, finish: ArchitecturalFinish, opacity: number): void {
  const tile = tiles.get(finish);
  if (!tile) return;
  ctx.save();
  ctx.globalAlpha = opacity;
  // One panel spans several slabs. Paint windows and joints afterwards to preserve their finish.
  const size = 192;
  for (let y = 0; y < ctx.canvas.height; y += size)
    for (let x = 0; x < ctx.canvas.width; x += size) ctx.drawImage(tile, x, y, size, size);
  ctx.restore();
}

/** Keep stone veins and board impressions the same size on a column and on a tower plinth. */
export function scaleCladdingUVs(geometry: THREE.BoxGeometry | THREE.CylinderGeometry,
  material: THREE.Material, width: number, height: number, depth: number): void {
  const span = material.userData.surfaceTileMeters;
  if (!span) return;
  const {uv, normal} = geometry.attributes;
  for (let i = 0; i < uv.count; i++) {
    const cap = Math.abs(normal.getY(i)) > .9;
    const sideWidth = geometry.type === 'CylinderGeometry' ? Math.PI * width :
      Math.abs(normal.getX(i)) > .9 ? depth : width;
    uv.setXY(i, uv.getX(i) * (cap ? width : sideWidth) / span, uv.getY(i) * (cap ? depth : height) / span);
  }
}
