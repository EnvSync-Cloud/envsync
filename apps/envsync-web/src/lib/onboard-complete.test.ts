import { expect, test } from "bun:test";

import { parseOnboardCompleteParams } from "./onboard-complete";

test("reads session id and nonce from the complete URL", () => {
  expect(parseOnboardCompleteParams("?sid=ob_abc&n=nonce-1")).toEqual({
    sessionId: "ob_abc",
    nonce: "nonce-1",
  });
  expect(parseOnboardCompleteParams("")).toEqual({ sessionId: "", nonce: "" });
});
