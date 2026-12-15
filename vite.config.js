import { defineConfig } from 'vite';

// base './' = relative asset paths, so the build works from any folder (GitHub Pages project sites live at /<repo>/).
export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5173, strictPort: false },
  build: {
    target: ['es2020', 'safari14', 'firefox90', 'chrome90'], sourcemap: false, modulePreload: false, chunkSizeWarningLimit: 2500,
    rollupOptions: { output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : id.includes('rapier') ? 'rapier' : undefined) } },
  },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
