import { existsSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

const localMusic = new URL('./public/audio/descargas/', import.meta.url);

export default defineConfig({
  base: './',
  define: {
    __LOCAL_MUSIC_FILES__: JSON.stringify(existsSync(localMusic) ? readdirSync(localMusic).filter(name => name.endsWith('.mp3')) : []),
    __BAHIA_MODEL_AVAILABLE__: existsSync(new URL('./public/assets/bahia-vector-v47r/Bahia_Vector_V47R_Malecon_18_piezas.glb', import.meta.url)),
    __H01_MODEL_AVAILABLE__: existsSync(new URL('./public/assets/hero-v49/H01-muscular.glb', import.meta.url)),
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
