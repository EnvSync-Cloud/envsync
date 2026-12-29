import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

const ROOT = import.meta.dir;
const PARTS = ["ui", "drawings", "site"];
const FEATURES = ["cookies", "dashboard", "home", "onboarding", "product", "use-case"];

/** What each folder may import from. Types are free to come from anywhere. */
const ALLOWED: Record<string, string[]> = {
  content: ["content", "lib"],
  lib: ["lib", "content"],
  telemetry: ["telemetry", "lib", "content"],
  "components/ui": ["components/ui", "lib", "content"],
  "components/drawings": ["components/drawings", "components/ui", "lib", "content"],
  ...Object.fromEntries(
    FEATURES.map((name) => [
      `components/${name}`,
      [name, ...PARTS]
        .map((folder) => `components/${folder}`)
        .concat("components", "lib", "content"),
    ]),
  ),
};

const folderOf = (path: string) => {
  const [top, second, third] = path.split("/");
  return top === "components" && third ? `${top}/${second}` : top;
};

const FILES = [...new Glob("**/*.{ts,tsx}").scanSync(ROOT)]
  .filter((file) => !/\.test\.|routeTree/.test(file))
  .map((file) => ({ file, text: readFileSync(`${ROOT}/${file}`, "utf8") }));

const importsOf = (text: string) =>
  [...text.matchAll(/^import (?!type )[^;]*?from "@\/([^"]+)";/gms)].map(([, path]) => path);

test("folders only import what is below them", () => {
  const wrong = FILES.flatMap(({ file, text }) => {
    const allowed = ALLOWED[folderOf(file)];
    if (!allowed) return [];
    return importsOf(text)
      .filter((path) => !allowed.includes(folderOf(path)))
      .map((path) => `${file} → ${path}`);
  });
  expect(wrong).toEqual([]);
});

test("telemetry is never part of the first download", () => {
  const wrong = FILES.filter(
    ({ file, text }) =>
      !file.startsWith("telemetry/") &&
      importsOf(text).some((path) => folderOf(path) === "telemetry"),
  );
  expect(wrong.map(({ file }) => file)).toEqual([]);
});
