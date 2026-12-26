import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

/*
 * Read through loadEnv, not process.env.
 *
 * Vite does not put .env files on process.env -- it exposes only VITE_-prefixed
 * keys, and only to the client bundle. A config that reads process.env
 * therefore sees an API_PROXY_TARGET written in .env as undefined and silently
 * falls back to localhost, which looks exactly like the backend being down.
 * loadEnv with an empty prefix reads every key from the .env files without
 * leaking any of them into the bundle.
 */
export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '');
  const apiTarget =
    process.env.API_PROXY_TARGET ?? fileEnv.API_PROXY_TARGET ?? 'http://localhost:5000';

  return {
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
  };
});
