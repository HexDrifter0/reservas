import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The embeddable widget: one self-contained classic script at /w.js, loaded by
// customers' websites. Built after the pages, into the same dist/ folder.
export default defineConfig({
  publicDir: false,
  build: {
    target: 'es2020',
    emptyOutDir: false,
    sourcemap: false,
    lib: { entry: resolve(__dirname, 'src/widget.ts'), formats: ['iife'], name: 'ReservasWidget', fileName: () => 'w.js' },
  },
});
