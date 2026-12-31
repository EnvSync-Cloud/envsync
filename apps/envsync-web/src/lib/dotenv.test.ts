import { describe, expect, test } from "bun:test";

import { parseDotenv, writeDotenv } from "./dotenv";

const read = (text: string) => Object.fromEntries(parseDotenv(text).map(({ key, value }) => [key, value]));

describe("parseDotenv", () => {
  test("reads plain, exported and spaced lines, and skips comments", () => {
    expect(read("# note\nA=1\r\nexport B=two\n\n  C = three words \n")).toEqual({ A: "1", B: "two", C: "three words" });
  });

  test("keeps = and # that belong to a value", () => {
    expect(read("URL=postgres://a:b#c@host/db?x=1\nB=1 # a note\nC=\"1 # kept\" # gone")).toEqual({
      URL: "postgres://a:b#c@host/db?x=1",
      B: "1",
      C: "1 # kept",
    });
  });

  test("reads quotes: double ones have escapes, single ones don't", () => {
    expect(read(String.raw`A="line\nnext \"q\" \$x"` + "\n" + String.raw`B='raw\n$x'`)).toEqual({
      A: 'line\nnext "q" $x',
      B: String.raw`raw\n$x`,
    });
  });

  test("reads a value that spans lines", () => {
    const [key, after] = parseDotenv('KEY="-----BEGIN-----\nabc=\n-----END-----"\nB=1');
    expect(key).toMatchObject({ line: 1, value: "-----BEGIN-----\nabc=\n-----END-----", problem: null });
    expect(after).toMatchObject({ line: 4, key: "B", value: "1" });
  });

  test("a quote that never closes doesn't swallow the rest", () => {
    expect(read('A="open\nB=1')).toEqual({ A: '"open', B: "1" });
  });

  test("names what is wrong with a line", () => {
    const problems = parseDotenv(`lower=1\nNOPE\nEMPTY=\nQUOTED=""\nNOTE= # later\n${"K".repeat(256)}=1\nBIG=${"x".repeat(10_001)}`);
    expect(problems.map(({ problem }) => problem)).toEqual([
      "Not a valid key",
      "No = on this line",
      "No value",
      "No value",
      "No value",
      "Key is too long",
      "Value is too long",
    ]);
  });
});

test("what writeDotenv writes, parseDotenv reads back", () => {
  const rows = [
    { key: "PLAIN", value: "a=b" },
    { key: "SPACED", value: " a # b " },
    { key: "HARD", value: 'q"\\$`\'\r\nnext' },
  ];
  expect(parseDotenv(writeDotenv(rows)).map(({ key, value }) => ({ key, value }))).toEqual(rows);
});
