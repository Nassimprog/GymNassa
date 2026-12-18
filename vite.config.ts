import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('./package.json', 'utf-8')) as { version: string };

// PWA manifest + service worker precache (build order step 1: "Scaffold").
// generateSW/Workbox runs at build time only — no runtime CDN dependency,
// consistent with the "no third-party CDNs at runtime" security requirement.
export default defineConfig(({ command, mode }) => {
  // Personal origins and host names come from .env.local or the shell.
  const env = loadEnv(mode, process.cwd(), '');
  const devConnectSrc = env.DEV_CSP_CONNECT_SRC?.trim() ?? '';
  const previewHosts = (env.PREVIEW_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean);

  return {
    // Baked in at build time, not read at runtime — so the Credits screen's
    // build info reflects what was actually compiled into *this* bundle,
    // not whatever happens to be in package.json or the clock at the moment
    // someone looks. The real point (spec-less, user-requested): confirming
    // after a `git pull` + rebuild that what's actually running is the new
    // code, not a stale cached bundle — the one thing a version number
    // alone (which this project doesn't bump per change) can't tell you.
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    plugins: [
      svelte(),
      // index.html's <meta http-equiv="Content-Security-Policy"> is for the dev
      // server only. Browsers enforce the INTERSECTION of every CSP in effect, so
      // if this tag also shipped, it would block origins that the real,
      // configurable nginx header allows. Builds strip it; the dev server adds
      // the origins from DEV_CSP_CONNECT_SRC.
      {
        name: 'strip-dev-csp-meta',
        transformIndexHtml(html: string) {
          if (command !== 'build') {
            return devConnectSrc ? html.replace("connect-src 'self'", () => `connect-src 'self' ${devConnectSrc}`) : html;
          }
          return html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*\/?>\n?/, '\n');
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'script',
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          // Everything is app shell + local data (PouchDB/IndexedDB); nothing
          // else needs runtime caching since CouchDB/Ollama calls must never
          // be served from cache.
          navigateFallback: '/index.html',
          // Notification taps (public/sw-notify.js): the rest timer's alert.
          importScripts: ['sw-notify.js'],
        },
        manifest: {
          id: '/',
          name: 'GymNassa',
          short_name: 'GymNassa',
          description: 'Local-first personal fitness tracker',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#0e1116',
          theme_color: '#0e1116',
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            {
              src: '/icons/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        devOptions: {
          // Lets the service worker be exercised in `vite dev` for testing
          // offline behaviour without a full production build each time.
          enabled: true,
          type: 'module',
        },
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          // Splits vendor deps from app code (Rollup's >500kB warning was one
          // single chunk otherwise). The real payoff isn't first-load size —
          // the service worker precaches everything regardless — it's that
          // PouchDB et al. rarely change between deploys, so routine app-code
          // updates only re-download the app chunk instead of the whole
          // bundle each time.
          manualChunks: (id) => {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('pouchdb')) return 'vendor-pouchdb';
            return 'vendor';
          },
        },
      },
    },
    server: {
      host: true,
    },
    preview: {
      allowedHosts: previewHosts,
    },
  };
});
