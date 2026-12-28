import { describe, expect, test } from "bun:test";

import { MASKED_SECRET_VALUE, revealedSecretRows, secretExportDotenv } from "./secret-export";

describe("secret export", () => {
  test("writes revealed values and skips masked or empty rows", () => {
    const rows = revealedSecretRows([
      { key: "API_KEY", value: "live-secret" },
      { key: "MASKED", value: MASKED_SECRET_VALUE },
      { key: "EMPTY", value: "" },
      { key: "NULLISH", value: null },
    ]);
    expect(rows).toEqual([{ key: "API_KEY", value: "live-secret" }]);
    expect(secretExportDotenv(rows)).toBe("API_KEY=live-secret");
  });
});
