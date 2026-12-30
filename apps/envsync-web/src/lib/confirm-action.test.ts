import { describe, expect, test } from "bun:test";

import { confirmAction, registerConfirmHost, type PendingConfirm } from "./confirm-action";

const question = { title: "Delete team Payments?", description: "This can't be undone.", action: "Delete team" };

describe("confirmAction", () => {
  test("never goes ahead when nothing can ask", async () => {
    expect(await confirmAction(question)).toBe(false);
  });

  test("passes the question on and returns the answer", async () => {
    const asked: PendingConfirm[] = [];
    const release = registerConfirmHost((pending) => asked.push(pending));

    const yes = confirmAction(question);
    asked[0].resolve(true);
    expect(await yes).toBe(true);
    expect(asked[0].title).toBe(question.title);

    const no = confirmAction(question);
    asked[1].resolve(false);
    expect(await no).toBe(false);

    release();
    expect(await confirmAction(question)).toBe(false);
  });
});
