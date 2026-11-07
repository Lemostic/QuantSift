import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// Generated native/sidecar artifacts can contain locked downloads while the
// sidecar is being built. Watching them makes Vite crash with EBUSY and causes
// the Tauri window to enter its repeated reconnect loop.
export const VITE_WATCH_IGNORED = ["**/src-tauri/**", "**/sidecar/**"];

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },

  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("@radix-ui")) return "radix-vendor";
          if (id.includes("framer-motion")) return "motion-vendor";
          if (id.includes("klinecharts")) return "chart-vendor";
          if (id.includes("lucide-react") || id.includes("@phosphor-icons")) {
            return "icons-vendor";
          }
          if (id.includes("zustand")) return "state-vendor";
          return "vendor";
        },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // Native and sidecar build trees are not frontend inputs.
      ignored: VITE_WATCH_IGNORED,
    },
  },
}));
