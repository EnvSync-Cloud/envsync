import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import packageJson from "./package.json" with { type: "json" };
import { HIDDEN_PATHS, PAGE_PATHS } from "./src/content/pages";
import { hostedRuntimeConfig, runtimeConfigScript } from "./src/lib/hosted-runtime-config";
import { redirectsFile } from "./src/lib/legacy-paths";

const appDir = import.meta.dirname;
const repoRoot = resolve(appDir, "../..");
const outDir = resolve(appDir, "dist");

/** Files that depend on the build's environment, written next to the prerendered pages. */
function deployFiles(): Plugin {
  return {
    name: "envsync-deploy-files",
    applyToEnvironment: (environment) => environment.name === "client",
    writeBundle() {
      const config = hostedRuntimeConfig(process.env);
      if (config) writeFileSync(resolve(outDir, "runtime-config.js"), runtimeConfigScript(config));
      writeFileSync(resolve(outDir, "_redirects"), redirectsFile("/auth"));
    },
  };
}

export default defineConfig({
  // One `.env` at the repo root serves every app.
  envDir: repoRoot,
  define: { __APP_VERSION__: JSON.stringify(packageJson.version) },
  resolve: { alias: { "@": resolve(appDir, "src") }, dedupe: ["react", "react-dom"] },
  server: {
    host: "0.0.0.0",
    port: 8002,
    strictPort: true,
    allowedHosts: ["localhost", "127.0.0.1", "lvh.me", "landing.lvh.me"],
  },
  preview: { host: "0.0.0.0", port: 8002 },
  // The deploy uploads `dist` as it is, so the server bundle, which only prerenders, stays out of it.
  environments: {
    client: { build: { outDir } },
    ssr: {
      build: { outDir: resolve(appDir, ".output/server") },
      // Other apps keep React 18 at the repo root. A package left outside the bundle would load that copy.
      resolve: { noExternal: true },
      // The dev server runs modules as they are and can't read CommonJS, so React is converted first.
      optimizeDeps: {
        noDiscovery: false,
        include: [
          "react",
          "react/jsx-runtime",
          "react/jsx-dev-runtime",
          "react-dom",
          "react-dom/server",
        ],
      },
    },
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      prerender: { enabled: true, crawlLinks: false, autoSubfolderIndex: false, failOnError: true },
      pages: PAGE_PATHS.map((path) => ({
        path,
        ...(HIDDEN_PATHS.includes(path) ? { sitemap: { exclude: true } } : {}),
      })),
      sitemap: { host: "https://envsync.cloud" },
      spa: {
        enabled: true,
        // Cloudflare maps dist/auth.html to /auth. Another output path leaves
        // /auth as 404.html, and the shell's own URL is not a route.
        maskPath: "/auth",
        prerender: { outputPath: "/auth" },
      },
    }),
    react(),
    deployFiles(),
  ],
});
