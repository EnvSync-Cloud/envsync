import { expect, test } from "bun:test";

import { toCsv } from "./csv";

test("quotes cells and disarms formulas", () => {
  const csv = toCsv(["Person", "Details"], [["Ann", 'a "b", c'], ["=1+1", "-x"]]);
  expect(csv).toBe('\uFEFFPerson,Details\r\n"Ann","a ""b"", c"\r\n"\'=1+1","\'-x"');
});
