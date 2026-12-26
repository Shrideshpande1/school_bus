import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:5000';

export default defineConfig({
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },

  server: {
    port: 5173,
    /**
     * Proxying the API through the dev server keeps the browser on one origin,
     * so the httpOnly refresh cookie behaves in development exactly as it will
     * behind Nginx in production — no SameSite surprises at deploy time.
     */
    /*
     * `API_PROXY_TARGET` overrides where the API lives, so a second stack can
     * be run beside the first — which is what a browser driver needs when it
     * has to be pointed at a rebuilt backend without stopping the one
     * somebody is using.
     */
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
      '/socket.io': { target: apiTarget, ws: true, changeOrigin: true },
    },
  },

  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        // Split the heavy, rarely-changing libraries so a UI tweak does not
        // force every parent to re-download the map and charting code.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          state: ['@reduxjs/toolkit', 'react-redux'],
          map: ['leaflet', 'react-leaflet'],
          charts: ['recharts'],
          // The organisation canvas. Only one screen loads it, and it is the
          // same size as the map, so it does not belong in the main bundle.
          flow: ['@xyflow/react', '@dagrejs/dagre'],
        },
      },
    },
  },

  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './tests/setup.js',
    include: ['tests/**/*.test.jsx', 'tests/**/*.test.js'],
  },
});
