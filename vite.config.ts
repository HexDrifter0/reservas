import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Pages: landing, demo restaurant, owner panel, customer booking page, demo privacy notice.
export default defineConfig({
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        demo: resolve(__dirname, 'demo/index.html'),
        admin: resolve(__dirname, 'admin/index.html'),
        b: resolve(__dirname, 'b/index.html'),
        r: resolve(__dirname, 'r/index.html'),
        privacidad: resolve(__dirname, 'privacidad.html'),
      },
    },
  },
});
