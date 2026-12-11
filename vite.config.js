import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// Appli publiée sur GitHub Pages : https://paulandre14-cmyk.github.io/PPPT-App/
const BASE = "/PPPT-App/";

export default defineConfig({
  base: BASE,
  define: { __BUILD_DATE__: JSON.stringify(new Date().toISOString()) },
  build: { rollupOptions: { output: { manualChunks: { vendor: ["react", "react-dom", "@supabase/supabase-js"], icones: ["lucide-react"] } } } },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "Tripode — Terrain",
        short_name: "Tripode",
        description: "Appli de l'agence Tripode Architecture : relevés PPPT et rapports photos",
        theme_color: "#0656a2",
        background_color: "#F4F4F5",
        display: "standalone",
        start_url: BASE,
        scope: BASE,
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Module PPPT (page autonome) compris : tout fonctionne hors ligne
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        globIgnores: ["**/heic-to-*.js"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: `${BASE}index.html`,
        navigateFallbackDenylist: [/\/pppt\//],
      },
    }),
  ],
});
