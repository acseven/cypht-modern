import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "../modules/api_json/assets/app",
    emptyOutDir: true,
    manifest: true,
    sourcemap: false,
    // No inlined assets: the shell's CSP is script-src 'self'. It does allow inline styles (see modern_shell_csp).
    assetsInlineLimit: 0,
    rollupOptions: { input: "src/main.tsx" },
  },
  test: { environment: "jsdom", globals: true },
});
