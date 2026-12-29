import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const API_PORT = process.env.API_PORT || "8787";

export default defineConfig({
  root: path.resolve(rootDir, "web"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "web/src"),
    },
  },
  build: {
    outDir: path.resolve(rootDir, "dist"),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": `http://127.0.0.1:${API_PORT}`,
      "/d": `http://127.0.0.1:${API_PORT}`,
      "/dav": `http://127.0.0.1:${API_PORT}`,
    },
  },
});
