import { describe, expect, test } from "bun:test";

import { describeEdit, signInHint, signInProblem, stageOf } from "./key-setup";

describe("how far a key is", () => {
  const at = (hour: number) => `2026-05-01T0${hour}:00:00.000Z`;
  const pending = { source: "aws-kms", status: "pending" };

  test("a key EnvSync looks after is always in use", () => {
    expect(stageOf({ source: "managed", status: "active", checkedAt: null }, null)).toBe("in-use");
  });
  test("a new key has to be checked first", () => {
    expect(stageOf({ ...pending, checkedAt: null }, at(1))).toBe("pointed");
    expect(stageOf({ ...pending, checkedAt: at(2) }, at(1))).toBe("checked");
  });
  test("a check of the key before it doesn't count", () => {
    expect(stageOf({ ...pending, checkedAt: at(1) }, at(2))).toBe("pointed");
  });
  test("a key that stopped answering is broken", () => {
    expect(stageOf({ source: "aws-kms", status: "unavailable", checkedAt: at(1) }, at(1))).toBe("broken");
    expect(stageOf({ source: "aws-kms", status: "rotating", checkedAt: at(1) }, at(1))).toBe("in-use");
  });
});

describe("the sign-in for a cloud", () => {
  test("needs every part of it", () => {
    expect(signInProblem("aws-kms", "")).toStartWith("EnvSync needs");
    expect(signInProblem("aws-kms", "AKIA123")).toStartWith("Paste it as JSON");
    expect(signInProblem("aws-kms", '{"access_key_id":"a"}')).toBe("Add secret_access_key to it.");
    expect(signInProblem("azure-kv", "{}")).toBe("Add tenant_id, client_id and client_secret to it.");
    expect(signInProblem("azure-kv", "null")).toStartWith("Add tenant_id");
    expect(signInProblem("aws-kms", '{"access_key_id":"a","secret_access_key":"b"}')).toBeNull();
    expect(signInProblem("aws-kms", '{"accessKeyId":"a","secretAccessKey":"b"}')).toBeNull();
  });
  test("is described for each one", () => {
    expect(signInHint("aws-kms")).toEndWith("with access_key_id and secret_access_key.");
    expect(signInHint("gcp-kms")).toStartWith("The whole JSON file");
  });
});

test("an edit says what happened", () => {
  const toCloud = { field: "source", before: "managed", after: "aws-kms" };
  expect(describeEdit([toCloud, { field: "key_ref", before: null, after: "arn" }])).toStartWith("Pointed");
  expect(describeEdit([{ field: "source", before: "aws-kms", after: "managed" }])).toStartWith("Stopped");
  expect(describeEdit([{ field: "region", before: "a", after: "b" }])).toStartWith("Edited");
  expect(describeEdit([{ ...toCloud, rollback: true }])).toStartWith("Went back");
});
