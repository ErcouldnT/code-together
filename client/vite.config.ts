import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const shared = fileURLToPath(new URL("../shared", import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@shared": shared },
  },
  build: {
    // The editor (Quill, Yjs, highlight.js) is one ~850 kB chunk, and pdfmake
    // and its fonts are two of similar size that load only when a PDF is
    // asked for. Past 900 kB something new has crept in: look before raising.
    chunkSizeWarningLimit: 900,
  },
  server: {
    // `npm run dev` in one shell, `npm run client:dev` in another.
    proxy: {
      "/socket.io": { target: "http://localhost:5000", ws: true },
    },
  },
});
