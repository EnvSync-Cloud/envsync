import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "bun:test";

const roots = [
	path.resolve(import.meta.dir, "../../src"),
	path.resolve(import.meta.dir, "../../../envsync-enterprise/src"),
	path.resolve(import.meta.dir, "../../../envsync-enterprise-web/src"),
].filter(directory => existsSync(directory));

function sourceFiles(directory: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(directory)) {
		if (entry === "node_modules" || entry.endsWith(".test.ts") || entry.endsWith(".test.tsx")) continue;
		const full = path.join(directory, entry);
		if (statSync(full).isDirectory()) {
			files.push(...sourceFiles(full));
			continue;
		}
		if (full.endsWith(".ts") || full.endsWith(".tsx")) files.push(full);
	}
	return files;
}

function stripComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function extractCalls(source: string, callee: string): string[] {
	const bodies: string[] = [];
	let from = 0;
	while (from < source.length) {
		const start = source.indexOf(callee, from);
		if (start < 0) break;
		const open = start + callee.length;
		if (source[open] !== "(") {
			from = open;
			continue;
		}
		let depth = 0;
		let end = open;
		for (; end < source.length; end += 1) {
			const char = source[end];
			if (char === "(") depth += 1;
			else if (char === ")") {
				depth -= 1;
				if (depth === 0) break;
			}
		}
		bodies.push(source.slice(open + 1, end));
		from = end + 1;
	}
	return bodies;
}

function splitArgs(body: string): string[] {
	const args: string[] = [];
	let current = "";
	let depth = 0;
	let quote: string | null = null;
	for (let index = 0; index < body.length; index += 1) {
		const char = body[index] ?? "";
		if (quote) {
			current += char;
			if (char === quote && body[index - 1] !== "\\") quote = null;
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") {
			quote = char;
			current += char;
			continue;
		}
		if (char === "(" || char === "[" || char === "{") {
			depth += 1;
			current += char;
			continue;
		}
		if (char === ")" || char === "]" || char === "}") {
			depth = Math.max(0, depth - 1);
			current += char;
			continue;
		}
		if (char === "," && depth === 0) {
			if (current.trim()) args.push(current.trim());
			current = "";
			continue;
		}
		current += char;
	}
	if (current.trim()) args.push(current.trim());
	return args;
}

describe("AuthorizationService.check org scope", () => {
	test("non-org checks pass an org id into the permission cache", () => {
		const calls: Array<{ file: string; args: string[] }> = [];
		for (const file of roots.flatMap(sourceFiles)) {
			const source = stripComments(readFileSync(file, "utf8"));
			for (const body of extractCalls(source, "AuthorizationService.check")) {
				calls.push({ file, args: splitArgs(body) });
			}
		}

		expect(calls.length).toBeGreaterThan(0);
		for (const call of calls) {
			if (call.args.length >= 5) {
				expect(call.args[4], call.file).toMatch(/org_?id/i);
				continue;
			}
			expect(call.args[2], `${call.file} ${call.args.join(", ")}`).toBe('"org"');
		}
	});

	test("app and env_type batch checks carry orgId", () => {
		const literals: string[] = [];
		for (const file of roots.flatMap(sourceFiles)) {
			const source = stripComments(readFileSync(file, "utf8"));
			for (const match of source.matchAll(/\{[^{}]*objectType:\s*"(app|env_type)"[^{}]*\}/g)) {
				literals.push(`${file}: ${match[0]}`);
				expect(match[0], file).toMatch(/orgId/);
			}
		}
		expect(literals.length).toBeGreaterThan(0);
	});
});
