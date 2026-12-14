/**
 * Property cases for the policy path helpers in
 * `services/machine-identity.service.ts` (`canonicalizePath`, `pathMatchesPrefix`
 * only). The generator uses a fixed seed, so every failure is reproducible.
 *
 * The rule under test: a policy prefix covers only paths inside it at a segment
 * boundary, and dot segments in the request path can never widen that prefix.
 */
import { describe, expect, test } from "bun:test";

import { canonicalizePath, pathMatchesPrefix } from "@/services/machine-identity.service";

const SEED = 0x5eed_0140;

function mulberry32(seed: number) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const ALPHABET = ["a", "b", "c", "service", "v1", "secrets", "x", "y"] as const;

/** Independent resolver used as the reference semantics in the properties. */
function resolveSegments(input: string): string | null {
	if (input.includes("%") || input.includes("\\") || input.includes("\u0000")) return null;
	const resolved: string[] = [];
	for (const segment of input.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (resolved.length === 0) return null;
			resolved.pop();
			continue;
		}
		resolved.push(segment);
	}
	return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
}

function insidePrefix(prefix: string, target: string): boolean {
	const policy = resolveSegments(prefix);
	const canonical = resolveSegments(target);
	if (!policy || !canonical) return false;
	if (policy === "/") return true;
	return canonical === policy || canonical.startsWith(`${policy}/`);
}

function randomPath(rnd: () => number, depth: number): string {
	const segments = Array.from({ length: depth }, () => ALPHABET[Math.floor(rnd() * ALPHABET.length)]);
	return `/${segments.join("/")}`;
}

describe("canonical path shape", () => {
	test("canonicalizePath rejects percent backslash and nul", () => {
		for (const input of [
			"/a/b%2f..%2fc",
			"%2E%2E/escape",
			"/a%b",
			"%",
			"/a/b\\c",
			"\\",
			"/a/b\u0000c",
			"\u0000",
			"/a/\u0000",
			"/a/b%00c",
		]) {
			expect(canonicalizePath(input)).toBeNull();
		}
		// The plain forms of the same paths stay valid.
		expect(canonicalizePath("/a/b/c")).toBe("/a/b/c");
	});

	test("canonicalizePath resolves dot segments and trims shape", () => {
		expect(canonicalizePath("/")).toBe("/");
		expect(canonicalizePath("")).toBe("/");
		expect(canonicalizePath("a/b")).toBe("/a/b");
		expect(canonicalizePath("/a//b///c/")).toBe("/a/b/c");
		expect(canonicalizePath("/a/./b/")).toBe("/a/b");
		expect(canonicalizePath("/a/b/../c")).toBe("/a/c");
		expect(canonicalizePath("/a/b/..")).toBe("/a");
		expect(canonicalizePath("/a/..")).toBe("/");
		expect(canonicalizePath("/../a")).toBeNull();
		expect(canonicalizePath("/a/../../b")).toBeNull();
		expect(canonicalizePath("   ")).toBeNull();
		expect(canonicalizePath(`/${"a".repeat(501)}`)).toBeNull();
		expect(canonicalizePath(`/${"a".repeat(499)}`)).toBe(`/${"a".repeat(499)}`);
	});

	test("pathMatchesPrefix keeps to segment boundaries", () => {
		expect(pathMatchesPrefix("/", "/anything/deep")).toBe(true);
		expect(pathMatchesPrefix("/a/b", "/a/b")).toBe(true);
		expect(pathMatchesPrefix("/a/b", "/a/b/c")).toBe(true);
		expect(pathMatchesPrefix("/a/b", "/a/b/c/d")).toBe(true);
		expect(pathMatchesPrefix("/a/b", "/a/c")).toBe(false);
		expect(pathMatchesPrefix("/a/b", "/a/bc")).toBe(false);
		expect(pathMatchesPrefix("/a/b", "/a")).toBe(false);
		expect(pathMatchesPrefix("/a/b", "/a/b/../c")).toBe(false);
		expect(pathMatchesPrefix("/a/b", "/a/b%2f..%2fc")).toBe(false);
		expect(pathMatchesPrefix("/a/b", "not a path")).toBe(false);
	});
});

describe("path properties (fixed seed)", () => {
	test("property dot segments cannot escape the prefix", () => {
		const rnd = mulberry32(SEED);
		const cases: Array<{ prefix: string; raw: string }> = [];
		for (let index = 0; index < 64; index += 1) {
			const depth = 1 + Math.floor(rnd() * 5);
			const prefix = randomPath(rnd, depth);
			const escapes = 1 + Math.floor(rnd() * 3);
			const raw = `${prefix}${"/..".repeat(escapes)}/escape`;
			cases.push({ prefix, raw });

			// One dot segment that stays inside never escapes either.
			const inner = `${prefix}/leaf/../kept`;
			expect(pathMatchesPrefix(prefix, inner)).toBe(insidePrefix(prefix, inner));
			expect(canonicalizePath(inner)?.startsWith(`${canonicalizePath(prefix)}/`) ?? false).toBe(true);
		}

		expect(cases.length).toBeGreaterThanOrEqual(40);
		for (const { prefix, raw } of cases) {
			expect(pathMatchesPrefix(prefix, raw)).toBe(false);
			const canonical = canonicalizePath(raw);
			// The resolved form is either rejected or lands outside the prefix.
			if (canonical !== null) {
				expect(canonical.startsWith(`${canonicalizePath(prefix)}/`)).toBe(false);
			}
		}
	});

	test("property the matcher agrees with the reference semantics on generated paths", () => {
		const rnd = mulberry32(SEED ^ 0x2718);
		let matched = 0;
		for (let index = 0; index < 96; index += 1) {
			const prefix = randomPath(rnd, 1 + Math.floor(rnd() * 4));
			const target = randomPath(rnd, 1 + Math.floor(rnd() * 5));
			expect(pathMatchesPrefix(prefix, target)).toBe(insidePrefix(prefix, target));

			const nested = `${prefix}${randomPath(rnd, 1 + Math.floor(rnd() * 2))}`;
			expect(pathMatchesPrefix(prefix, nested)).toBe(true);
			expect(pathMatchesPrefix(prefix, `${prefix}suffix`)).toBe(false);
			if (pathMatchesPrefix(prefix, target)) matched += 1;
		}
		// The generated set exercises both sides of the predicate.
		expect(matched).toBeGreaterThan(0);
		expect(matched).toBeLessThan(96);
	});

	test("property a rejected path matches no prefix", () => {
		const rnd = mulberry32(SEED ^ 0x0bad);
		for (let index = 0; index < 48; index += 1) {
			const prefix = randomPath(rnd, 1 + Math.floor(rnd() * 4));
			const bad = `${randomPath(rnd, 3)}%2f${index}`;
			expect(canonicalizePath(bad)).toBeNull();
			expect(pathMatchesPrefix(prefix, bad)).toBe(false);
		}
	});
});
