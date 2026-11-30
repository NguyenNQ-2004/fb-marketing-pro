import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, __dirname, 'VITE_');
  const demoFlag = process.env.VITE_DEMO_MODE ?? env.VITE_DEMO_MODE;
  const desktopFlag = process.env.VITE_DESKTOP_MODE ?? env.VITE_DESKTOP_MODE;
  if (command === 'build' && desktopFlag !== 'true' && demoFlag !== 'true' && !(demoFlag === 'false' && env.VITE_API_BASE_URL)) {
    throw new Error('Explicit DEMO or configured real API mode is required. New full-stack integration is IMPLEMENTED_NOT_TESTED; production acceptance is still required.');
  }
  const manifestPath = path.resolve(__dirname, '../extension/manifest.json');
  const latestExtensionVersion = fs.existsSync(manifestPath)
    ? (JSON.parse(fs.readFileSync(manifestPath, 'utf8')).version ?? '1.7.5')
    : '1.7.5';
  return {
    base: desktopFlag === 'true' ? './' : '/',
    define: {
      __LATEST_EXTENSION_VERSION__: JSON.stringify(String(latestExtensionVersion)),
    },
    build: { target: 'es2022' },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      proxy: { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false } },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
