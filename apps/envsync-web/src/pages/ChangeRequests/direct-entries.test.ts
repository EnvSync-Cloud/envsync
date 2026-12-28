import { describe, expect, test } from "bun:test";

import { mapDirectEntries } from "./direct-entries";

describe("change request direct entries", () => {
  test("keeps multiple env and secret keys and drops blanks", () => {
    const envs = mapDirectEntries([
      { key: "host", value: "api.example" },
      { key: "  PORT  ", value: "8080" },
      { key: "   ", value: "ignored" },
    ]);
    const secrets = mapDirectEntries([
      { key: "db_pass", value: "one" },
      { key: "api_token", value: "two" },
    ]);
    expect(envs).toEqual([
      { key: "HOST", proposed_value: "api.example", operation: "CREATE" },
      { key: "PORT", proposed_value: "8080", operation: "CREATE" },
    ]);
    expect(secrets).toHaveLength(2);
    expect(secrets.map((entry) => entry.key)).toEqual(["DB_PASS", "API_TOKEN"]);
  });
});
