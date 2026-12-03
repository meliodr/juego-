import { existsSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  define: {
    __BAHIA_MODEL_AVAILABLE__: existsSync(new URL('./public/assets/bahia-vector-v47r/Bahia_Vector_V47R_Malecon_18_piezas.glb', import.meta.url)),
    __H01_MODEL_AVAILABLE__: existsSync(new URL('./public/assets/hero-v49/H01-muscular.glb', import.meta.url)),
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
