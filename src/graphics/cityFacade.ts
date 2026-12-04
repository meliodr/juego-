import * as THREE from 'three';
import { paintCladding, type ArchitecturalFinish } from './architecturalSurfaces';

const CELL = 64;
const COLUMNS = 8;
const FLOORS = 6;
const WIDTH = CELL * COLUMNS;
const HEIGHT = CELL * FLOORS;
const climate = { windowIntensity: 0.28 };

/** Fade window interiors in as the sky loses daylight. */
export function setFacadeDaylight(daylight: number): void {
  climate.windowIntensity = THREE.MathUtils.lerp(1.22, 0.18, daylight);
}

export function getWindowIntensity(): number { return climate.windowIntensity; }

function sheet() {
  const surface = document.createElement('canvas');
  surface.width = WIDTH;
  surface.height = HEIGHT;
  return { surface, ctx: surface.getContext('2d')! };
}

function atlas(surface: HTMLCanvasElement, color: boolean): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(surface);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4 / COLUMNS, 2 / FLOORS);
  texture.anisotropy = 4;
  return texture;
}

/** Window recesses and stone rails share one material and one batch per façade. */
export function makeFacade(base: string, glass: string, line: string, seed: number,
  cladding: ArchitecturalFinish = 'concrete'): THREE.MeshStandardMaterial {
  const color = sheet();
  const emission = sheet();
  const finish = sheet();
  color.ctx.fillStyle = base;
  color.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  paintCladding(color.ctx, cladding, cladding === 'travertine' ? .84 : .48);
  emission.ctx.fillStyle = '#000';
  emission.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  finish.ctx.fillStyle = 'rgb(168,222,7)';
  finish.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  let state = seed + 613;
  const tint = new THREE.Color(glass);
  const mid = tint.clone().multiplyScalar(.60).getStyle();
  const low = tint.clone().multiplyScalar(.19).getStyle();
  const foot = tint.clone().multiplyScalar(.10).getStyle();
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  for (let floor = 0; floor < FLOORS; floor++) {
    const top = floor * CELL;
    color.ctx.fillStyle = 'rgba(11,24,30,.17)';
    color.ctx.fillRect(0, top, WIDTH, 3);
    color.ctx.fillStyle = 'rgba(229,232,222,.17)';
    color.ctx.fillRect(0, top + 3, WIDTH, 2);
    for (let column = 0; column < COLUMNS; column++) {
      const x = column * CELL + 5;
      const y = top + 9;
      const wide = column % 4 === 2;
      const width = wide ? 57 : 53;
      const intensity = random();
      color.ctx.fillStyle = line;
      color.ctx.fillRect(x - 2, y - 2, width + 4, 49);
      const pane = color.ctx.createLinearGradient(x, y, x + 12, y + 45);
      pane.addColorStop(0, glass);
      pane.addColorStop(0.32, mid);
      pane.addColorStop(0.70, low);
      pane.addColorStop(1, foot);
      color.ctx.fillStyle = pane;
      color.ctx.fillRect(x, y, width, 45);
      finish.ctx.fillStyle = 'rgb(201,113,146)';
      finish.ctx.fillRect(x - 2,y - 2,width + 4,49);
      finish.ctx.fillStyle = `rgb(72,${Math.round(43 + intensity * 33)},75)`;
      finish.ctx.fillRect(x, y, width, 45);
      finish.ctx.fillStyle = 'rgb(195,96,158)';
      finish.ctx.fillRect(Math.floor(x + width * .51),y,2,45);
      // Spandrels keep the stone piers and the vertical metal bands legible at skyline distance.
      if (cladding === 'travertine' || cladding === 'copper') {
        const stone = cladding === 'travertine';
        const jamb = stone ? 4 : 2;
        color.ctx.fillStyle = stone ? '#c2a57e' : '#627d7d';
        color.ctx.fillRect(x - 3, top + 2, jamb, CELL - 2);
        color.ctx.fillStyle = stone ? '#806e5e' : '#29474d';
        color.ctx.fillRect(x - 3 + jamb, top + 2, 1, CELL - 2);
      }
      color.ctx.fillStyle = 'rgba(17,32,42,.34)';
      color.ctx.fillRect(x, y, width, 3);
      color.ctx.fillRect(x + width - 2, y, 2, 45);

      if (intensity > 0.72) {
        const windowWidth = 11 + Math.floor(random() * 14);
        const shade = random() > 0.45 ? '#a8835b' : '#5e9ba3';
        const light = color.ctx.createLinearGradient(x, y + 14, x, y + 45);
        light.addColorStop(0, '#7d8c8b');
        light.addColorStop(1, shade);
        color.ctx.fillStyle = light;
        color.ctx.fillRect(x + 3, y + 14, windowWidth, 28);
        emission.ctx.fillStyle = shade;
        emission.ctx.fillRect(x + 3, y + 16, windowWidth, 24);
        color.ctx.fillStyle = 'rgba(249,218,163,.62)';
        color.ctx.fillRect(x + 4, y + 15, windowWidth - 2, 1);
      } else if (intensity > 0.4) {
        const blindDepth = 5 + Math.floor(random() * 17);
        color.ctx.fillStyle = 'rgba(190,198,192,.28)';
        for (let bar = 3; bar < blindDepth; bar += 3) {
          color.ctx.fillRect(x + 3, y + bar, width - 8, 1);
        }
      }

      color.ctx.fillStyle = 'rgba(19,35,42,.76)';
      color.ctx.fillRect(Math.floor(x + width * .51), y, 2, 45);
      color.ctx.fillStyle = 'rgba(206,224,224,.56)';
      color.ctx.fillRect(Math.floor(x + width * .51) + 2, y, 1, 45);
      color.ctx.fillRect(x, y + 44, width, 1);
    }
  }

  const finishMap = atlas(finish.surface, false);
  const material = new THREE.MeshStandardMaterial({
    map: atlas(color.surface, true),
    emissive: 0xffeddb,
    emissiveMap: atlas(emission.surface, true),
    roughness: 0.94,
    roughnessMap: finishMap,
    bumpMap: finishMap,
    bumpScale: .048,
    metalness: 0.52,
    metalnessMap: finishMap,
  });
  const intensityUniform = { get value() { return climate.windowIntensity; } };
  material.onBeforeCompile = shader => {
    shader.uniforms.uWindowIntensity = intensityUniform;
    shader.fragmentShader = 'uniform float uWindowIntensity;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uWindowIntensity;');
  };
  return material;
}
