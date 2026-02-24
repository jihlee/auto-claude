import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:18888",
      "/health": "http://127.0.0.1:18888",
      "/ws": {
        target: "ws://127.0.0.1:18888",
        ws: true,
      },
    },
  },
});
