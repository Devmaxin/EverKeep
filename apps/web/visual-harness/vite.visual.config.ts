import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const harnessDir = path.resolve(__dirname);
const webSrcDir = path.resolve(__dirname, "../src");

/**
 * Isolated local-only Vite configuration for visually inspecting Everkeep's
 * authenticated page components with static fabricated test fixtures.
 *
 * Security invariants:
 * - Separate entry point (visual-harness/index.html); NEVER used by `vite build`.
 * - No `/api` proxy (zero connection to local/production Worker or D1).
 * - Aliases ONLY AuthContext to a static fabricated mock inside this harness.
 */
export default defineConfig({
  root: harnessDir,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      {
        find: /^(.*)\/context\/AuthContext(\.tsx)?$/,
        replacement: path.resolve(harnessDir, "mocks/MockAuthContext.tsx"),
      },
      {
        find: "@everkeep-src",
        replacement: webSrcDir,
      },
    ],
  },
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    fs: {
      allow: [path.resolve(__dirname, "..")],
    },
  },
});
