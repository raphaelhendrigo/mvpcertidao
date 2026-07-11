import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backendUrl = process.env.VITE_BACKEND_URL ?? `http://localhost:${process.env.APP_PORT ?? "8081"}`;

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  build: {
    outDir: "../../dist/client",
    emptyOutDir: true
  },
  server: {
    proxy: {
      "/api": backendUrl,
      "/health": backendUrl,
      "/version": backendUrl
    }
  }
});
