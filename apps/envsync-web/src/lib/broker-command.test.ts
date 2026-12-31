import { expect, test } from "bun:test";

import { brokerCommand } from "./broker-command";

test("a plain name needs no quotes", () => {
  expect(brokerCommand("coding-agents", "claude", false)).toBe("envsync broker --access coding-agents run -- claude");
});

test("the proxy goes before the command", () => {
  expect(brokerCommand("ci", "other", true)).toBe(
    "envsync broker --access ci --proxy localhost:13337 run -- your-command",
  );
});

test("a shell reads any name back as it was", () => {
  for (const name of ["Coding agents", "it's $HOME", '`id`; "x" && rm', "--help me", "a\\b"]) {
    const command = brokerCommand(name, "codex", false).replace("envsync broker", "printf '%s\\n'");
    const { stdout } = Bun.spawnSync(["sh", "-c", command]);
    expect(stdout.toString().split("\n")).toEqual(["--access", name, "run", "--", "codex", ""]);
  }
});
