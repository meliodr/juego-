import * as THREE from 'three';
import { shadeStoreGlass } from './storeGlass';
import { rooftopFinish } from './rooftopFinish';
import { shadeApartmentWindows } from './apartmentWindows';
import { getWindowIntensity } from './cityFacade';
import { paintCladding, type ArchitecturalFinish } from './architecturalSurfaces';

export type FrontageStyle = 'brick' | 'limestone' | 'terracotta' | 'slate';
const upperMaterials = new Map<string, THREE.MeshStandardMaterial>();
const finishMaps = new Map<string, THREE.CanvasTexture>();
const masonryFinishes: Record<FrontageStyle, ArchitecturalFinish> = {
  limestone: 'travertine', brick: 'terracotta', terracotta: 'terracotta', slate: 'concrete',
};

const finishes = {
  brick: { wall: '#ae7964', trim: '#d1b292', frame: '#393f39', glass: '#536b69', shop: 'CASA NÍSPERO' },
  limestone: { wall: '#c4bba7', trim: '#e1d2b9', frame: '#284f50', glass: '#68817c', shop: 'LIBRERÍA | TINTA' },
  terracotta: { wall: '#c29881', trim: '#dec5aa', frame: '#635047', glass: '#718180', shop: 'PANADERÍA ALBA' },
  slate: { wall: '#829091', trim: '#a6b0ac', frame: '#303f48', glass: '#63828c', shop: 'GALERÍA SUR' },
};

function canvasMap(draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function glazingFinish(store: boolean, entrance = false, repeatY = 1): THREE.CanvasTexture {
  const key = [store, entrance, repeatY].join('/');
  const cached = finishMaps.get(key);
  if (cached) return cached;
  // Red carries relief, green roughness, and blue the small metallic response of the fittings.
  const map = canvasMap(c => {
    c.fillStyle = 'rgb(158,213,0)'; c.fillRect(0,0,512,384);
    const rect = (color: string, x: number, y: number, w: number, h: number) => {
      c.fillStyle = color; c.fillRect(x,y,w,h);
    };
    const glass = 'rgb(99,52,30)', frame = 'rgb(140,113,137)', masonry = 'rgb(177,223,3)';
    if (store) {
      rect(frame,7,0,498,80); rect(glass,18,82,476,279);
      for (const x of [17,135,253,371,490]) rect(frame,x,82,5,284);
      rect(frame,16,136,480,5); rect(frame,17,340,477,20); rect(masonry,14,360,483,7);
      if (entrance) {
        rect(frame,257,142,110,216); rect(glass,263,149,97,189);
        rect('rgb(190,80,207)',276,235,4,39);
      }
    } else {
      for (const y of [27,219]) {
        rect(masonry,0,y-23,512,5);
        for (let bay=0;bay<3;bay++) {
          const x=28+bay*166;
          rect(masonry,x-6,y-7,130,144); rect(frame,x,y,118,127);
          rect(glass,x+4,y+4,110,118); rect(frame,x+55,y+3,4,123);
          rect(frame,x+3,y+43,112,4); rect(masonry,x-8,y+127,134,7);
        }
      }
    }
  });
  map.colorSpace = THREE.NoColorSpace;
  map.repeat.y = repeatY;
  map.offset.y = store ? 1 - repeatY : 0;
  finishMaps.set(key, map);
  return map;
}

// Each image belongs to a single physical wall panel, so a breach removes its entire storefront.
export function makeFrontage(style: FrontageStyle, firstRowHeight: number, buriedDepth = 3.5) {
  const {wall, trim, frame, glass, shop} = finishes[style];
  let seed = 2017;
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function masonry(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, 512, 384);
    paintCladding(ctx, masonryFinishes[style], style === 'brick' ? .55 : .74);
    ctx.fillStyle = 'rgba(37,33,26,0.21)';
    const blockHeight = style === 'brick' ? 9 : 29;
    const blockWidth = style === 'brick' ? 24 : 64;
    for (let y = 0; y < 384; y += blockHeight) {
      ctx.fillRect(0, y, 512, 1);
      for (let x = (y / blockHeight % 2) * blockWidth / 2; x < 512; x += blockWidth) {
        ctx.fillRect(x, y, 1, blockHeight);
      }
    }
    for (let i = 0; i < 3300; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,252,235,.095)' : 'rgba(43,37,31,.075)';
      ctx.fillRect(noise() * 512, noise() * 384, 1 + noise() * 3, 1 + noise() * 3);
    }
  }
  let upper = upperMaterials.get(style);
  if (!upper) {
  const map = canvasMap(ctx => {
    masonry(ctx);
    for (let level = 0; level < 2; level++) {
      const y = 27 + 192 * level;
      ctx.fillStyle = trim;
      ctx.fillRect(0, y - 23, 512, 5);
      ctx.fillStyle = 'rgba(38,43,41,.4)';
      ctx.fillRect(0, y - 18, 512, 4);
      for (let i = 0; i < 3; i++) {
        const x = 28 + i * 166;
        ctx.fillStyle = trim;
        ctx.fillRect(x - 6, y - 7, 130, 144);
        ctx.fillStyle = frame;
        ctx.fillRect(x, y, 118, 127);
        const reflection = ctx.createLinearGradient(0, y, 0, y + 127);
        reflection.addColorStop(0, glass);
        reflection.addColorStop(.47, '#758883');
        reflection.addColorStop(1, '#313c3c');
        ctx.fillStyle = reflection;
        ctx.fillRect(x + 4, y + 4, 110, 118);
        const depth = 11 + Math.floor(noise() * 33);
        ctx.fillStyle = 'rgba(211,200,167,.76)';
        ctx.fillRect(x + 5, y + 4, 49, depth);
        for (let j = 8; j < depth; j += 6) {
          ctx.fillStyle = 'rgba(47,49,43,.45)';
          ctx.fillRect(x + 5, y + j, 49, 2);
        }
        ctx.fillStyle = frame;
        ctx.fillRect(x + 55, y + 3, 4, 123);
        ctx.fillRect(x + 3, y + 43, 112, 4);
        ctx.fillStyle = trim;
        ctx.fillRect(x - 8, y + 127, 134, 7);
        ctx.fillStyle = 'rgba(35,32,26,.38)';
        ctx.fillRect(x - 6, y + 134, 131, 5);
      }
    }
  });
    const finishMap = glazingFinish(false);
    upper = new THREE.MeshStandardMaterial({map, roughness:1, metalness:.62,
      roughnessMap:finishMap, metalnessMap:finishMap, bumpMap:finishMap, bumpScale:.023});
    upper.userData.windowReveals = true;
    shadeApartmentWindows(upper, getWindowIntensity);
    upperMaterials.set(style,upper);
  }
  let singleFloor = upperMaterials.get(style + '/one');
  if (!singleFloor) {
    singleFloor = upper.clone();
    singleFloor.map = upper.map!.clone();
    singleFloor.map.repeat.y = .5;
    const finish = glazingFinish(false, false, .5);
    singleFloor.roughnessMap = singleFloor.metalnessMap = singleFloor.bumpMap = finish;
    singleFloor.userData.windowRows = 1;
    shadeApartmentWindows(singleFloor, getWindowIntensity);
    upperMaterials.set(style + '/one', singleFloor);
  }
  function storefront(entrance: boolean) {
    const map = canvasMap(ctx => {
      masonry(ctx);
      ctx.fillStyle = '#484742';
      ctx.fillRect(7, 0, 498, 84);
      ctx.fillStyle = frame;
      ctx.fillRect(9, 6, 494, 67);
      ctx.fillStyle = trim;
      ctx.fillRect(9, 8, 494, 2);
      if (entrance) {
        ctx.fillStyle = '#e5d9be';
        ctx.font = '500 29px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillText(shop, 256, 51);
      }
      const interior = ctx.createLinearGradient(0, 79, 0, 359);
      interior.addColorStop(0, '#273331');
      interior.addColorStop(.24, '#696257');
      interior.addColorStop(.69, '#a79875');
      interior.addColorStop(1, '#4c514a');
      ctx.fillStyle = interior;
      ctx.fillRect(18, 82, 476, 284);
      // Rear displays, shelves and pendants behind street-level glazing.
      for (let bay = 0; bay < 4; bay++) {
        const x = 32 + bay * 115;
        ctx.fillStyle = '#45453d';
        ctx.fillRect(x, 140, 79, 138);
        for (let shelf = 0; shelf < 3; shelf++) {
          const y = 173 + shelf * 36;
          for (let item = 0; item < 8; item++) {
            const h = 9 + noise() * 15;
            ctx.fillStyle = ['#947e5c', '#826356', '#7b8b71', '#b09e7a'][Math.floor(noise()*4)];
            ctx.fillRect(x + 4 + item * 9, y - h, 6, h);
          }
          ctx.fillStyle = '#c0ad8e';
          ctx.fillRect(x, y, 78, 3);
        }
        ctx.fillStyle = '#504c40';
        ctx.fillRect(x + 35, 82, 1.5, 36);
        ctx.fillStyle = '#d7ba83';
        ctx.beginPath(); ctx.ellipse(x + 36, 122, 15, 5, 0, 0, Math.PI*2); ctx.fill();
      }
      const sheen = ctx.createLinearGradient(0, 80, 170, 310);
      sheen.addColorStop(0, 'rgba(142,176,184,.54)');
      sheen.addColorStop(.62, 'rgba(139,169,176,.22)');
      sheen.addColorStop(1, 'rgba(62,95,98,.27)');
      ctx.fillStyle = sheen;
      ctx.fillRect(18, 82, 476, 284);
      ctx.fillStyle = frame;
      for (const x of [17, 135, 253, 371, 490]) ctx.fillRect(x, 82, 5, 284);
      ctx.fillRect(16, 136, 480, 5);
      ctx.fillRect(17, 340, 477, 20);
      ctx.fillStyle = '#baae96';
      ctx.fillRect(14, 360, 483, 7);
      if (entrance) {
        ctx.fillStyle = '#474c48';
        ctx.fillRect(257, 142, 110, 216);
        ctx.fillStyle = glass;
        ctx.fillRect(263, 149, 97, 189);
        ctx.fillStyle = '#c8bd9f';
        ctx.fillRect(276, 235, 4, 39);
      }
    });
    // The original shell skirt reaches 3.5 m below grade.
    map.repeat.y = firstRowHeight / (firstRowHeight - buriedDepth);
    map.offset.y = 1 - map.repeat.y;
    const finishMap = glazingFinish(true, entrance, map.repeat.y);
    const material = new THREE.MeshStandardMaterial({map, roughness:1, metalness:.64,
      roughnessMap:finishMap, metalnessMap:finishMap, bumpMap:finishMap, bumpScale:.025});
    material.userData.recessedGlazing = true;
    shadeStoreGlass(material,style,entrance);
    return material;
  }
  return {
    upper, singleFloor,
    door: storefront(true), display: storefront(false), roof: rooftopFinish(style),
    cap: new THREE.MeshStandardMaterial({color:trim, roughness:.92}),
  };
}

// Store glazing is recessed within the original 65 cm wall. The drip edge and
// fascia keep the full outside profile, including when the panel becomes rubble.
export function makeStorePanel(depthAxis: 'x' | 'z') {
  const rings = [[0,1], [.51,1], [.53,.67], [.88,.67], [.89,1], [.94,1], [.96,.87], [1,.87]];
  const geometry = new THREE.BoxGeometry(1, 1, 1, 1, rings.length - 1, 1);
  const positions = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < positions.count; i++) {
    const previousY = positions.getY(i) + .5;
    const [height, width] = rings[Math.round(previousY * (rings.length - 1))];
    positions.setY(i, height - .5);
    if (depthAxis === 'x') positions.setX(i, positions.getX(i) * width);
    else positions.setZ(i, positions.getZ(i) * width);
    if (Math.abs(geometry.attributes.normal.getY(i)) < .5) uv.setY(i, height);
  }
  geometry.computeVertexNormals();
  return geometry;
}
