import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { layout, physical, rootRoute } from "@tanstack/virtual-file-routes";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type PluginOption, type UserConfig } from "vite";

const appDir = import.meta.dirname;
const repoRoot = resolve(appDir, "../..");
const enterprise = process.env.VITE_SERVER_LICENSE !== "oss";

/** Proprietary pages, which an open source build leaves out altogether. */
const enterpriseRoutes = enterprise
  ? [physical("", "../../../../packages/envsync-enterprise-web/src/routes")]
  : [];

const routes = rootRoute("__root.tsx", [
  physical("", "open"),
  layout("app", "app.tsx", [physical("", "app"), ...enterpriseRoutes]),
]);

export default defineConfig(async ({ command, mode }): Promise<UserConfig> => {
  // Set only by `build:cf` and `deploy:preview`. `bun run build` leaves this unset.
  // The plugin is imported only then: loading it under `bun --bun` crashes the Bun build.
  const cloudflareBuild = process.env.CLOUDFLARE_BUILD === "1";
  // The server reads its settings when it runs. In development they come from the repo's `.env`.
  if (command === "serve") {
    const file = loadEnv(mode, process.env.ENVSYNC_ENV_DIR ?? repoRoot, "");
    for (const [name, value] of Object.entries(file)) process.env[name] ??= value;
  }
  const plugins: PluginOption[] = [tailwindcss(), tanstackStart({ router: { virtualRouteConfig: routes } }), react()];
  if (cloudflareBuild) {
    const { cloudflare } = await import("@cloudflare/vite-plugin");
    plugins.unshift(cloudflare({ viteEnvironment: { name: "ssr" } }));
  }
  const config: UserConfig = {
    envDir: repoRoot,
    define: { __ENTERPRISE__: JSON.stringify(enterprise) },
    resolve: {
      alias: {
        "bun-redis-runtime": resolve(
          appDir,
          cloudflareBuild ? "src/server/bun-redis.stub.ts" : "src/server/bun-redis.server.ts",
        ),
        "durable-session-runtime": resolve(
          appDir,
          cloudflareBuild ? "src/server/durable-session.server.ts" : "src/server/durable-session.stub.ts",
        ),
        "@": resolve(appDir, "src"),
        "@shell": resolve(appDir, "src"),
        "@enterprise-modules": enterprise
          ? resolve(repoRoot, "packages/envsync-enterprise-web/src/modules.ts")
          : resolve(appDir, "src/lib/enterprise-modules.stub.ts"),
      },
      dedupe: ["react", "react-dom", "@tanstack/react-router", "@tanstack/react-start"],
    },
    // Part of the runtime. Without this, the scan for packages gives up and pages reload while in use.
    optimizeDeps: { exclude: ["bun"] },
    server: {
      host: "0.0.0.0",
      port: 8001,
      strictPort: true,
      allowedHosts: ["app.lvh.me", ".localhost", "127.0.0.1"],
      fs: { allow: [repoRoot] },
    },
    plugins,
  };
  // The Cloudflare plugin owns the Worker bundle. The Bun image still inlines every package.
  if (!cloudflareBuild) {
    config.environments = {
      ssr: {
        build: { rollupOptions: { external: ["bun"] } },
        // The image carries only this app's output, so every package has to be in it.
        resolve: { noExternal: true, external: ["bun"] },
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
    };
  }
  return config;
});
