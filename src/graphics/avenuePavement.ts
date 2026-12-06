import * as THREE from 'three';

export const INNER_ZEBRA = { start: 35, end: 38.3 } as const;

export function avenuePavement() {
  const width = 512, height = 896;
  const stone = '#aaa69a';
  let seed = 418;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function sheet() {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    return {canvas, ctx:canvas.getContext('2d')!};
  }
  const scans = new Map<string, {color: THREE.Texture; normal: THREE.Texture}>();
  function applyScan(material: THREE.MeshStandardMaterial, tile: 'asphalt_04' | 'concrete_pavement_03') {
    if (typeof document.createElementNS !== 'function') return;
    let scan = scans.get(tile);
    const sidewalk = tile === 'concrete_pavement_03';
    const repeats = new THREE.Vector2(sidewalk ? 3.3 : 4.2, 8.5);
    if (!scan) {
      const load = (kind: string) => {
        const map = new THREE.TextureLoader().load('./assets/central/' + tile + '_' + kind + '_1k.jpg');
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.anisotropy = 8;
        map.repeat.copy(repeats);
        return map;
      };
      scan = { color:load('diff'), normal:load('nor_gl') };
      scan.color.colorSpace = THREE.SRGBColorSpace;
      scans.set(tile, scan);
    }
    material.normalMap = scan.normal;
    material.normalScale.setScalar(sidewalk ? .66 : .48);
    const detail = scan.color;
    material.onBeforeCompile = shader => {
      shader.uniforms.uPavementScan = {value:detail};
      shader.uniforms.uDetailScale = {value:repeats};
      shader.uniforms.uSurfaceFinish = {value:sidewalk ? new THREE.Vector2(.55, 4.2) : new THREE.Vector2(.55, 1.9)};
      shader.fragmentShader = 'uniform sampler2D uPavementScan; uniform vec2 uDetailScale; uniform vec2 uSurfaceFinish;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
        '#include <map_fragment>\ndiffuseColor.rgb *= uSurfaceFinish.x + texture2D(uPavementScan, vMapUv*uDetailScale).rgb * uSurfaceFinish.y;');
    };
  }
  function finish(canvas: HTMLCanvasElement, roughness: number, sidewalk = false) {
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const material = new THREE.MeshStandardMaterial({map, roughness});
    applyScan(material, sidewalk ? 'concrete_pavement_03' : 'asphalt_04');
    return material;
  }
  const asphalt = sheet();
  asphalt.ctx.fillStyle = '#565755';
  asphalt.ctx.fillRect(0, 0, width, height);
  for (let i = 0; i < 4000; i++) {
    asphalt.ctx.fillStyle = i % 3 === 0 ? 'rgba(201,194,176,.19)' : 'rgba(24,29,28,.15)';
    asphalt.ctx.fillRect(random()*width, random()*height, 1 + random()*1.7, 1 + random()*1.7);
  }
  // Resealed cracks and patch joints stay below the road paint.
  asphalt.ctx.strokeStyle = 'rgba(36,37,33,.39)';
  asphalt.ctx.lineWidth = 1.9;
  for (let i = 0; i < 8; i++) {
    let x = random()*width, y = random()*height;
    asphalt.ctx.beginPath(); asphalt.ctx.moveTo(x,y);
    for (let j = 0; j < 7; j++) {
      x += random()*10-4; y += 2+random()*12; asphalt.ctx.lineTo(x,y);
    }
    asphalt.ctx.stroke();
  }
  const unmarked = finish(asphalt.canvas, .93);
  const cache = new Map<string, THREE.MeshStandardMaterial>();
  function lanes(centerZ: number, alongAvenue: boolean) {
    const crossing = alongAvenue && (Math.abs(centerZ) === 35 || Math.abs(centerZ) === 70);
    const key = crossing ? String(centerZ) : 'straight';
    const known = cache.get(key);
    if (known) return known;
    const {canvas, ctx} = sheet();
    ctx.drawImage(asphalt.canvas, 0, 0);
    // Box top UV has v=1 at local -Z. About 25.6 pixels per metre.
    for (let y = 0; y < height; y++) {
      const z = centerZ - 18 + y * 36 / height;
      const dist = Math.abs(z);
      if (crossing && dist >= INNER_ZEBRA.end && dist <= 61.7) continue;
      if (crossing && ((dist > INNER_ZEBRA.start && dist < INNER_ZEBRA.end) || (dist > 61.7 && dist < 65))) {
        ctx.fillStyle = '#c9c9b8';
        for (let x = 28; x < width-28; x += 25) ctx.fillRect(x, y, 12, 1);
        continue;
      }
      ctx.fillStyle = '#bda46d';
      ctx.fillRect(251, y, 2.5, 1); ctx.fillRect(259, y, 2.5, 1);
      ctx.fillStyle = '#b8bcb2';
      ctx.fillRect(8, y, 2.6, 1); ctx.fillRect(501, y, 2.6, 1);
      if (y % 113 < 47) { ctx.fillRect(128, y, 2.8, 1); ctx.fillRect(382, y, 2.8, 1); }
    }
    if (crossing) {
      // Only approaching traffic sees a stop line. Both arrows point toward the zebra crossing.
      const direction = Math.sign(centerZ) * (Math.abs(centerZ) === 35 ? 1 : -1);
      const stopZ = Math.sign(centerZ) * (Math.abs(centerZ) === 35 ? 33.8 : 66.2);
      const stopY = (stopZ - centerZ + 18) * height / 36;
      const firstLane = direction > 0 ? 256 : 0;
      ctx.fillStyle = '#c7c7b9';
      ctx.fillRect(firstLane + 11, stopY - 3, 234, 6);
      for (const laneX of [firstLane + 64, firstLane + 192]) {
        const tip = stopY - direction * 85;
        const shoulder = tip - direction * 28;
        const tail = tip - direction * 82;
        ctx.beginPath();
        ctx.moveTo(laneX, tip);
        ctx.lineTo(laneX + 12, shoulder);
        ctx.lineTo(laneX + 4, shoulder + direction * 2);
        ctx.lineTo(laneX + 4, tail);
        ctx.lineTo(laneX - 4, tail);
        ctx.lineTo(laneX - 4, shoulder + direction * 2);
        ctx.lineTo(laneX - 12, shoulder);
        ctx.closePath();
        ctx.fill();
      }
    }
    const material = finish(canvas, .90);
    cache.set(key, material);
    return material;
  }
  const walk = sheet();
  const ctx = walk.ctx;
  ctx.fillStyle = '#aaa69c';
  ctx.fillRect(0, 0, width, height);
  const rowH = 32, tileW = 59;
  for (let row = 0; row < height / rowH; row++) {
    for (let col = -1; col < width / tileW; col++) {
      const x = col * tileW + (row % 2) * tileW / 2;
      const lightness = 71 + random() * 3;
      ctx.fillStyle = `hsl(41 8% ${lightness}%)`;
      ctx.fillRect(x + .25, row * rowH + .25, tileW - .45, rowH - .45);
    }
  }
  ctx.fillStyle = stone;
  ctx.fillRect(0, 0, 18, height);
  ctx.fillStyle = 'rgba(50,49,44,.42)';
  for(let y=0; y<height; y+=37) ctx.fillRect(0, y, 18, 1.1);
  for (let i = 0; i < 2000; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(52,52,47,.12)' : 'rgba(240,237,220,.17)';
    ctx.fillRect(random()*width, random()*height, 1.5, 1.1);
  }
  const boulevard = sheet();
  const pavers = boulevard.ctx;
  pavers.drawImage(walk.canvas, 0, 0);
  // A two-tone stone wave runs along the tree line. Each tessera belongs to the pavement texture.
  const borderStart = 164, borderEnd = 252;
  pavers.fillStyle = '#968d7c';
  pavers.fillRect(borderStart, 0, borderEnd - borderStart, height);
  for (let y = 0; y < height; y += 4) {
    const wave = 208 + 15 * Math.sin(2 * Math.PI * y / 128);
    for (let x = borderStart; x < borderEnd; x += 4) {
      const edge = Math.min(x - borderStart, borderEnd - 4 - x);
      const basalt = edge === 0 || Math.abs(x + 2 - wave) < 7.5;
      const ochre = edge === 8;
      const lightness = (basalt ? 36 : ochre ? 55 : 72) + random() * 8;
      pavers.fillStyle = `hsl(${basalt ? '153 6%' : ochre ? '34 29%' : '40 18%'} ${lightness}%)`;
      pavers.fillRect(x + .2, y + .2, 3.65, 3.65);
    }
  }
  const promenade = finish(boulevard.canvas, .89, true);
  promenade.map!.wrapT = THREE.RepeatWrapping;
  return { lanes, unmarked, sidewalk: finish(walk.canvas, .91, true), promenade, materials: cache };
}

/** Keep the stonework aligned, including where the sidewalks split around the intersections. */
export function alignPromenadePavers(geometry: THREE.BoxGeometry, centerZ: number, side: number) {
  const uv = geometry.attributes.uv, position = geometry.attributes.position, normal = geometry.attributes.normal;
  const length = 896 * 13.15 / 512; // Equal-sized tesserae across and along the 13.15 m sidewalk.
  for (let i = 0; i < uv.count; i++) {
    if (normal.getY(i) > .9) uv.setY(i, -(centerZ + side * position.getZ(i)) / length);
  }
}
