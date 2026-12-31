import { expect, mock, test } from "bun:test";

mock.module("@tanstack/react-start/server-only", () => ({}));
const { safePath } = await import("./step-up.server");

test("only paths inside the dashboard are followed", () => {
  expect(safePath("/agents?tab=policies")).toBe("/agents?tab=policies");
  for (const path of ["//evil.example", "https://evil.example", "/\\evil.example", "agents", "/a\nb", ""]) {
    expect(safePath(path)).toBe("/projects");
  }
});
