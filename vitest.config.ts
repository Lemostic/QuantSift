import path from "node:path";
import { defineConfig } from "vitest/config";

// Unit-test config. Playwright owns the `e2e/` specs; Vitest must not pick
// them up. The `@` alias mirrors vite.config.ts because vitest.config.ts
// takes precedence over it.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    // `.rust-tmp/` is the in-tree TEMP directory used when the system TEMP is
    // not writable (Rust builds, and anything else that needs scratch space).
    // It is gitignored, but Vitest scans the whole project tree — a leftover
    // build or browser profile inside it would be collected as a test file.
    exclude: ["e2e/**", "node_modules/**", "dist/**", ".rust-tmp/**"],
  },
});
