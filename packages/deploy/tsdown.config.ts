import { fileURLToPath } from "node:url";
import { defineConfig, type UserConfig } from "tsdown";

const deployCoreSource = fileURLToPath(new URL("../deploy-core/src/index.ts", import.meta.url));

const shared: UserConfig = {
	format: "esm",
	platform: "node",
	target: "node18",
	outDir: "dist",
	fixedExtension: false,
	sourcemap: false,
	dts: false,
	alias: {
		"@envsync-cloud/deploy-core": deployCoreSource,
	},
	banner: {
		js: "#!/usr/bin/env node",
	},
	outputOptions: {
		codeSplitting: false,
	},
};

/**
 * OSS deploy CLI: owns the full engine (cli + helpers). Published dist is self-contained.
 * Enterprise package imports the engine via `@envsync-cloud/deploy/cli` (OSS → never imports EE).
 * One build per entry, so neither file depends on a shared chunk.
 */
export default defineConfig([
	{ ...shared, entry: { index: "src/index.ts" }, clean: ["dist/index.js"] },
	{ ...shared, entry: { cli: "src/cli.ts" }, clean: ["dist/cli.js"] },
]);
