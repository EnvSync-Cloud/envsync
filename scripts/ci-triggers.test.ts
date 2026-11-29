import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "bun:test";

const root = path.resolve(import.meta.dir, "..");

function jobBody(text: string, job: string): string {
	const lines = text.split("\n");
	const start = lines.findIndex(line => line === `  ${job}`);
	if (start < 0) {
		throw new Error(`missing job ${job}`);
	}
	const body: string[] = [];
	for (const line of lines.slice(start + 1)) {
		if (line.startsWith("  ") && !line.startsWith("   ")) {
			break;
		}
		body.push(line);
	}
	return body.join("\n");
}

function onBlock(text: string): string {
	const lines = text.split("\n");
	const start = lines.findIndex(line => line === "on:");
	if (start < 0) {
		throw new Error("workflow has no on block");
	}
	const block = [lines[start]];
	for (const line of lines.slice(start + 1)) {
		if (line !== "" && !line.startsWith(" ") && !line.startsWith("\t")) {
			break;
		}
		block.push(line);
	}
	return block.join("\n");
}

test("full CI runs on pull requests and a main image push, not on dev pushes", () => {
	const text = readFileSync(path.join(root, ".github/workflows/ci.yaml"), "utf8");
	const on = onBlock(text);
	expect(on).toContain("pull_request:");
	expect(on).toContain("workflow_dispatch:");
	expect(on).toContain("push:");
	const pushBranches = on.split("push:")[1] ?? "";
	expect(pushBranches).toContain("- main");
	expect(pushBranches).not.toContain("- dev");
	for (const job of ["secret-scan:", "build-cli:", "test-mock:", "test-e2e:", "ui-e2e:"]) {
		expect(jobBody(text, job)).toContain("github.event_name != 'push'");
	}
	expect(text).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");
	expect(text).toContain("github.event_name }}-${{ github.ref }}");
	expect(text).toContain("cancel-in-progress: true");
});

test("dev push publishes CLI artifacts for nightly.link", () => {
	const text = readFileSync(path.join(root, ".github/workflows/dev-build.yml"), "utf8");
	const on = onBlock(text);
	expect(on).toContain("push:");
	expect(on).toContain("- dev");
	expect(on).not.toContain("pull_request:");
	expect(text).toContain("actions/upload-artifact@v4");
	expect(text).toContain("tar -C dist");
	expect(text).toContain("name: envsync-${{ matrix.goos }}-${{ matrix.goarch }}");
	expect(text).toContain("https://nightly.link/EnvSync-Cloud/envsync/workflows/dev-build/dev/envsync-linux-amd64.zip");
	expect(text).toContain("group: dev-build");
	expect(text).toContain("cancel-in-progress: true");
});
