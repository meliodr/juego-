import * as THREE from 'three';

/** A neutral sky and a dark ground bounce for rough architectural reflections. */
export function makeSkyReflection(): THREE.DataTexture {
  const width = 128, height = 64;
  const pixels = new Uint8Array(width * height * 4);
  const zenith = new THREE.Color(0x729cce);
  const horizon = new THREE.Color(0xd5e5ef);
  const ground = new THREE.Color(0x34444a);
  const color = new THREE.Color();

  for (let row = 0; row < height; row++) {
    const elevation = -Math.cos(Math.PI * (row + 0.5) / height);
    for (let col = 0; col < width; col++) {
      const azimuth = (col + 0.5) * 2 * Math.PI / width;
      const clearSky = THREE.MathUtils.smoothstep(elevation, 0.02, 0.91);
      const skyEdge = THREE.MathUtils.smoothstep(elevation, -0.15, 0.11);
      const cloud = Math.sin(azimuth * 3 + elevation * 7) * Math.cos(azimuth * 5 - elevation * 9);
      color.copy(ground).lerpHSL(horizon, skyEdge).lerp(zenith, clearSky);
      color.multiplyScalar(1 + 0.17 * cloud * clearSky);
      const index = (row * width + col) * 4;
      pixels[index] = Math.round(color.r * 255);
      pixels[index + 1] = Math.round(color.g * 255);
      pixels[index + 2] = Math.round(color.b * 255);
      pixels[index + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(pixels, width, height);
  texture.name = 'Cielo ambiental';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function makeTerrainGrain(): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 923713;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const layers = [8, 24].map(cells => ({
    cells, values: Float32Array.from({ length: cells * cells }, random),
  }));
  // The unused green channel carries a periodic water-light pattern in the same texture.
  const cells = 7;
  const sites = Array.from({ length: cells*cells }, () => [.18 + random()*.64, .18 + random()*.64]);
  const caustic = (x: number, y: number): number => {
    const u = x*cells/size, v = y*cells/size, col = Math.floor(u), row = Math.floor(v);
    let first = 5, second = 5;
    for (let j=-1; j<=1; j++) for (let i=-1; i<=1; i++) {
      const site = sites[((row+j+cells)%cells)*cells + (col+i+cells)%cells];
      const dx = col+i+site[0]-u, dy = row+j+site[1]-v, sq = dx*dx+dy*dy;
      if (sq < first) { second = first; first = sq; } else second = Math.min(second,sq);
    }
    return 255 * (1 - THREE.MathUtils.smoothstep(Math.sqrt(second)-Math.sqrt(first), .012, .13));
  };
  const sample = (x: number, y: number, {cells, values}: typeof layers[number]) => {
    const u = x * cells / size, v = y * cells / size;
    const ix = Math.floor(u), iy = Math.floor(v);
    const xWeight = THREE.MathUtils.smoothstep(u - ix, 0, 1);
    const yWeight = THREE.MathUtils.smoothstep(v - iy, 0, 1);
    const a = iy * cells, b = ((iy + 1) % cells) * cells, right = (ix + 1) % cells;
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(values[a + ix], values[a + right], xWeight),
      THREE.MathUtils.lerp(values[b + ix], values[b + right], xWeight), yWeight,
    );
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const value = Math.round((0.53 * sample(x, y, layers[0]) + 0.32 * sample(x, y, layers[1]) + 0.15 * random()) * 255);
    const index = (y * size + x) * 4;
    pixels[index] = pixels[index + 2] = value;
    pixels[index + 1] = caustic(x,y);
    pixels[index + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.name = 'Grano continuo de suelo';
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
