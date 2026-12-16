import { defineConfig } from 'vite';

// Relative base: the same build works on GitHub Pages (/proof-of-wire/) and locally.
export default defineConfig({
  base: './',
  server: { fs: { allow: ['..'] } }, // design/, deploy/ and vectors/ live in the repo root
  define: { global: 'globalThis' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
