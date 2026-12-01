import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./web', import.meta.url));

// Politique de sécurité du contenu (version publiée uniquement : le serveur de dev a besoin
// de websockets pour le rechargement à chaud). Seules sources autorisées : le site lui-même
// et les images de cartes TCGplayer. 'wasm-unsafe-eval' est requis par le moteur WebAssembly.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tcgplayer-cdn.tcgplayer.com",
  "connect-src 'self'",
  "media-src 'self' blob: mediastream:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const securityHeaders = {
  name: 'security-meta',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
  ],
};

export default defineConfig({
  root,
  // Chemins relatifs : l'appli fonctionne à la racine comme dans un sous-dossier (GitHub Pages).
  base: './',
  publicDir: 'public',
  plugins: [securityHeaders],
  build: {
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 0,
  },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  server: {
    host: true,
    fs: { allow: [fileURLToPath(new URL('.', import.meta.url))] },
  },
  preview: { host: true },
});
