import { describe, expect, test } from "bun:test";

import { firstVisitGate } from "./first-visit-gate";

describe("firstVisitGate", () => {
  test("sends an empty self-host install to setup", () => {
    expect(firstVisitGate({ status: 200, firstVisit: true })).toBe("setup");
  });

  test("sends a token challenge to the setup page", () => {
    expect(firstVisitGate({ status: 401, code: "SETUP_TOKEN_INVALID" })).toBe("setup");
  });

  test("sends a closed install to login without reading the token", () => {
    expect(firstVisitGate({ status: 409, code: "FIRST_VISIT_COMPLETE" })).toBe("login");
    expect(firstVisitGate({ status: 200, firstVisit: false })).toBe("login");
  });

  test("stays put when setup is in progress or the response is unrecognized", () => {
    expect(firstVisitGate({ status: 409, code: "FIRST_VISIT_IN_PROGRESS" })).toBe("stay");
    expect(firstVisitGate({ status: 401, code: "AUTH_MISSING" })).toBe("stay");
    expect(firstVisitGate({ status: 500 })).toBe("stay");
  });
});
