import { defineConfig } from 'vite';

// Set NO_OPEN=1 to stop the dev server from opening a browser tab.
const open = !process.env.NO_OPEN;

export default defineConfig({
  base: './',
  server: { host: 'localhost', port: 5173, open },
  preview: { host: 'localhost', port: 4173, open },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
