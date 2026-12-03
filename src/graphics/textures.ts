import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function toTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, isColor = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

export interface ProceduralTextureSet {
  concreteWarm: THREE.CanvasTexture;
  concreteBump: THREE.CanvasTexture;
  concreteDark: THREE.CanvasTexture;
  glassFacadeBlue: THREE.CanvasTexture;
  glassFacadeWarm: THREE.CanvasTexture;
  asphaltRoad: THREE.CanvasTexture;
  asphaltSidewalk: THREE.CanvasTexture;
  suitFabric: THREE.CanvasTexture;
  suitBump: THREE.CanvasTexture;
  armorBrushed: THREE.CanvasTexture;
  containerCorrugated: THREE.CanvasTexture;
  hazardPad: THREE.CanvasTexture;
  cloudPuff: THREE.CanvasTexture;
  softParticle: THREE.CanvasTexture;
  cliffRock: THREE.CanvasTexture;
}

let cachedSet: ProceduralTextureSet | null = null;

export function getProceduralTextures(): ProceduralTextureSet {
  if (cachedSet) return cachedSet;

  // 1. Warm architectural concrete (with panel joints & subtle weathering)
  const [concC, concCtx] = makeCanvas(512, 512);
  concCtx.fillStyle = '#c9c1b5';
  concCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 6000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 182 + Math.floor((Math.random() - 0.5) * 30);
    concCtx.fillStyle = `rgba(${v},${v - 5},${v - 12},0.22)`;
    concCtx.fillRect(x, y, 2 + Math.random() * 6, 2 + Math.random() * 4);
  }
  // Panel grid seams & tie holes
  concCtx.strokeStyle = 'rgba(72,66,58,0.34)';
  concCtx.lineWidth = 2;
  for (let y = 0; y < 512; y += 128) {
    concCtx.beginPath();
    concCtx.moveTo(0, y);
    concCtx.lineTo(512, y);
    concCtx.stroke();
    // Subtle weathering streak below seam
    const g = concCtx.createLinearGradient(0, y, 0, y + 26);
    g.addColorStop(0, 'rgba(70,65,58,0.16)');
    g.addColorStop(1, 'rgba(70,65,58,0)');
    concCtx.fillStyle = g;
    concCtx.fillRect(0, y, 512, 26);
  }
  for (let x = 0; x < 512; x += 256) {
    concCtx.beginPath();
    concCtx.moveTo(x, 0);
    concCtx.lineTo(x, 512);
    concCtx.stroke();
  }
  // Concrete bump map
  const [concBC, concBCtx] = makeCanvas(256, 256);
  concBCtx.fillStyle = '#808080';
  concBCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const v = 110 + Math.floor(Math.random() * 40);
    concBCtx.fillStyle = `rgb(${v},${v},${v})`;
    concBCtx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  concBCtx.strokeStyle = '#3c3c3c';
  concBCtx.lineWidth = 2;
  for (let y = 0; y < 256; y += 64) {
    concBCtx.beginPath();
    concBCtx.moveTo(0, y);
    concBCtx.lineTo(256, y);
    concBCtx.stroke();
  }

  // 2. Dark urban concrete / stone
  const [concDC, concDCtx] = makeCanvas(512, 512);
  concDCtx.fillStyle = '#7c7b78';
  concDCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 5000; i++) {
    const v = 105 + Math.floor((Math.random() - 0.5) * 32);
    concDCtx.fillStyle = `rgba(${v},${v},${v - 2},0.25)`;
    concDCtx.fillRect(Math.random() * 512, Math.random() * 512, 3 + Math.random() * 5, 2 + Math.random() * 3);
  }
  concDCtx.strokeStyle = 'rgba(35,36,38,0.4)';
  concDCtx.lineWidth = 2;
  for (let y = 0; y < 512; y += 64) {
    concDCtx.beginPath();
    concDCtx.moveTo(0, y);
    concDCtx.lineTo(512, y);
    concDCtx.stroke();
  }

  // 3. Blue-grey architectural glass facade (curtain wall with realistic interior depth)
  const buildGlassFacade = (tintA: string, tintB: string, mullion: string): THREE.CanvasTexture => {
    const [gc, gctx] = makeCanvas(512, 512);
    gctx.fillStyle = mullion;
    gctx.fillRect(0, 0, 512, 512);
    const cols = 8;
    const rows = 8;
    const pw = 512 / cols;
    const ph = 512 / rows;
    for (let r = 0; r < rows; r++) {
      // Spandrel horizontal band
      gctx.fillStyle = '#26323d';
      gctx.fillRect(0, r * ph, 512, ph * 0.22);
      for (let c = 0; c < cols; c++) {
        const x = c * pw + 3;
        const y = r * ph + ph * 0.22 + 2;
        const w = pw - 6;
        const h = ph * 0.78 - 4;
        const grad = gctx.createLinearGradient(x, y, x + w * 0.3, y + h);
        grad.addColorStop(0, tintA);
        grad.addColorStop(1, tintB);
        gctx.fillStyle = grad;
        gctx.fillRect(x, y, w, h);

        // Subtle interior blinds / room variation
        const seed = (r * 13 + c * 7) % 11;
        if (seed < 3) {
          gctx.fillStyle = 'rgba(220,235,245,0.16)';
          gctx.fillRect(x, y, w, h * 0.45);
        } else if (seed === 5) {
          gctx.fillStyle = 'rgba(255,228,180,0.14)';
          gctx.fillRect(x + 2, y + 4, w - 4, h - 8);
        }
        // Subtle sky reflection diagonal
        gctx.fillStyle = 'rgba(205,228,248,0.11)';
        gctx.beginPath();
        gctx.moveTo(x, y);
        gctx.lineTo(x + w * 0.65, y);
        gctx.lineTo(x, y + h * 0.65);
        gctx.closePath();
        gctx.fill();
      }
    }
    return toTexture(gc, 1, 1, true);
  };

  const glassFacadeBlue = buildGlassFacade('#496a80', '#2b4355', '#1d242b');
  const glassFacadeWarm = buildGlassFacade('#5c727e', '#3a4b55', '#2a2d30');

  // 4. Rough Asphalt Road with crisp lane markings
  const [roadC, roadCtx] = makeCanvas(512, 512);
  roadCtx.fillStyle = '#33363b';
  roadCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 12000; i++) {
    const v = 42 + Math.floor(Math.random() * 28);
    roadCtx.fillStyle = `rgb(${v},${v + 1},${v + 2})`;
    roadCtx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // Subtle tire wear tracks
  roadCtx.fillStyle = 'rgba(22,24,27,0.22)';
  roadCtx.fillRect(92, 0, 44, 512);
  roadCtx.fillRect(172, 0, 44, 512);
  roadCtx.fillRect(296, 0, 44, 512);
  roadCtx.fillRect(376, 0, 44, 512);
  // Outer edge white lines
  roadCtx.fillStyle = 'rgba(230,228,220,0.82)';
  roadCtx.fillRect(22, 0, 8, 512);
  roadCtx.fillRect(482, 0, 8, 512);
  // Double amber center line
  roadCtx.fillStyle = 'rgba(226,178,76,0.84)';
  roadCtx.fillRect(248, 0, 6, 512);
  roadCtx.fillRect(258, 0, 6, 512);
  // Dashed lane dividers
  roadCtx.fillStyle = 'rgba(225,225,222,0.72)';
  for (let y = 16; y < 512; y += 96) {
    roadCtx.fillRect(132, y, 6, 48);
    roadCtx.fillRect(374, y, 6, 48);
  }

  // 5. Sidewalk stone tiles
  const [swC, swCtx] = makeCanvas(256, 256);
  swCtx.fillStyle = '#b7b2a8';
  swCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2500; i++) {
    const v = 168 + Math.floor((Math.random() - 0.5) * 24);
    swCtx.fillStyle = `rgba(${v},${v - 3},${v - 7},0.3)`;
    swCtx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  swCtx.strokeStyle = 'rgba(80,76,70,0.45)';
  swCtx.lineWidth = 2;
  for (let p = 0; p < 256; p += 64) {
    swCtx.beginPath();
    swCtx.moveTo(0, p);
    swCtx.lineTo(256, p);
    swCtx.stroke();
    swCtx.beginPath();
    swCtx.moveTo(p, 0);
    swCtx.lineTo(p, 256);
    swCtx.stroke();
  }

  // 6. Technical graphite suit fabric weave + bump
  const [suitC, suitCtx] = makeCanvas(256, 256);
  suitCtx.fillStyle = '#2d3138';
  suitCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 4) {
    for (let x = 0; x < 256; x += 4) {
      const alt = ((x + y) / 4) % 2 === 0;
      suitCtx.fillStyle = alt ? '#343942' : '#262a30';
      suitCtx.fillRect(x, y, 3, 3);
    }
  }
  // Subtle micro-seam grid
  suitCtx.strokeStyle = 'rgba(15,17,20,0.45)';
  suitCtx.lineWidth = 1;
  for (let p = 0; p < 256; p += 64) {
    suitCtx.beginPath();
    suitCtx.moveTo(0, p);
    suitCtx.lineTo(256, p);
    suitCtx.stroke();
  }

  const [suitBC, suitBCtx] = makeCanvas(128, 128);
  suitBCtx.fillStyle = '#787878';
  suitBCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 4) {
    for (let x = 0; x < 128; x += 4) {
      const alt = ((x + y) / 4) % 2 === 0;
      suitBCtx.fillStyle = alt ? '#9c9c9c' : '#585858';
      suitBCtx.fillRect(x, y, 2, 2);
    }
  }

  // 7. Brushed armor texture
  const [armC, armCtx] = makeCanvas(256, 256);
  armCtx.fillStyle = '#b7bcc2';
  armCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const v = 175 + Math.floor((Math.random() - 0.5) * 18);
    armCtx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.35)`;
    armCtx.fillRect(0, y, 256, 1);
  }

  // 8. Corrugated shipping container texture
  const [contC, contCtx] = makeCanvas(256, 256);
  contCtx.fillStyle = '#ffffff';
  contCtx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 16) {
    const g = contCtx.createLinearGradient(x, 0, x + 16, 0);
    g.addColorStop(0, '#c6c9cc');
    g.addColorStop(0.45, '#f2f4f6');
    g.addColorStop(0.55, '#aeb3b8');
    g.addColorStop(1, '#d8dcdf');
    contCtx.fillStyle = g;
    contCtx.fillRect(x, 0, 16, 256);
  }

  // 9. Hazard industrial pad texture
  const [hazC, hazCtx] = makeCanvas(512, 512);
  hazCtx.fillStyle = '#5f6368';
  hazCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 3000; i++) {
    const v = 86 + Math.floor((Math.random() - 0.5) * 20);
    hazCtx.fillStyle = `rgba(${v},${v},${v},0.3)`;
    hazCtx.fillRect(Math.random() * 512, Math.random() * 512, 3, 3);
  }
  // Yellow-black border stripes
  hazCtx.save();
  hazCtx.lineWidth = 28;
  hazCtx.strokeStyle = '#d6a42b';
  hazCtx.strokeRect(20, 20, 472, 472);
  hazCtx.strokeStyle = '#222428';
  hazCtx.setLineDash([24, 24]);
  hazCtx.strokeRect(20, 20, 472, 472);
  hazCtx.restore();
  // Target ring
  hazCtx.strokeStyle = 'rgba(232,235,238,0.75)';
  hazCtx.lineWidth = 8;
  hazCtx.beginPath();
  hazCtx.arc(256, 256, 140, 0, Math.PI * 2);
  hazCtx.stroke();
  hazCtx.beginPath();
  hazCtx.arc(256, 256, 32, 0, Math.PI * 2);
  hazCtx.stroke();

  // 10. Soft Cumulus Cloud Puff sprite
  const [clC, clCtx] = makeCanvas(256, 256);
  clCtx.clearRect(0, 0, 256, 256);
  const drawPuff = (cx: number, cy: number, r: number, alpha: number) => {
    const g = clCtx.createRadialGradient(cx, cy - r * 0.15, r * 0.08, cx, cy, r);
    g.addColorStop(0, `rgba(255,252,246,${alpha})`);
    g.addColorStop(0.5, `rgba(238,243,250,${alpha * 0.72})`);
    g.addColorStop(0.82, `rgba(205,216,232,${alpha * 0.25})`);
    g.addColorStop(1, 'rgba(205,216,232,0)');
    clCtx.fillStyle = g;
    clCtx.beginPath();
    clCtx.arc(cx, cy, r, 0, Math.PI * 2);
    clCtx.fill();
  };
  drawPuff(128, 134, 88, 0.85);
  drawPuff(82, 146, 62, 0.75);
  drawPuff(174, 148, 60, 0.75);
  drawPuff(112, 98, 64, 0.82);
  drawPuff(154, 108, 56, 0.78);

  // 11. Soft radial particle (dust, mist, emerald spark)
  const [ptC, ptCtx] = makeCanvas(128, 128);
  const pg = ptCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  pg.addColorStop(0, 'rgba(255,255,255,1)');
  pg.addColorStop(0.4, 'rgba(255,255,255,0.65)');
  pg.addColorStop(1, 'rgba(255,255,255,0)');
  ptCtx.fillStyle = pg;
  ptCtx.fillRect(0, 0, 128, 128);

  // 12. Cliff rock strata
  const [rkC, rkCtx] = makeCanvas(256, 256);
  rkCtx.fillStyle = '#736c63';
  rkCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 6) {
    const shade = 95 + Math.floor(Math.sin(y * 0.14) * 18 + (Math.random() - 0.5) * 20);
    rkCtx.fillStyle = `rgb(${shade + 8},${shade + 2},${shade - 6})`;
    rkCtx.fillRect(0, y, 256, 6);
  }
  for (let i = 0; i < 2000; i++) {
    const v = 70 + Math.floor(Math.random() * 55);
    rkCtx.fillStyle = `rgba(${v},${v - 4},${v - 10},0.35)`;
    rkCtx.fillRect(Math.random() * 256, Math.random() * 256, 4, 2);
  }

  cachedSet = {
    concreteWarm: toTexture(concC, 2, 2, true),
    concreteBump: toTexture(concBC, 2, 2, false),
    concreteDark: toTexture(concDC, 2, 2, true),
    glassFacadeBlue,
    glassFacadeWarm,
    asphaltRoad: toTexture(roadC, 1, 1, true),
    asphaltSidewalk: toTexture(swC, 4, 4, true),
    suitFabric: toTexture(suitC, 3, 3, true),
    suitBump: toTexture(suitBC, 4, 4, false),
    armorBrushed: toTexture(armC, 2, 2, true),
    containerCorrugated: toTexture(contC, 3, 1, true),
    hazardPad: toTexture(hazC, 1, 1, true),
    cloudPuff: toTexture(clC, 1, 1, true),
    softParticle: toTexture(ptC, 1, 1, true),
    cliffRock: toTexture(rkC, 4, 4, true),
  };
  return cachedSet;
}
