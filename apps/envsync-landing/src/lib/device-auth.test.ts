import { afterEach, expect, test } from "bun:test";

import { AuthApiError } from "@/lib/auth-api";
import {
  clearDeviceState,
  deviceErrorMessage,
  deviceNeedsBrowserSignIn,
  normalizeDeviceUserCode,
  readDevicePending,
  readDeviceUserCode,
  rememberDeviceUserCode,
} from "@/lib/device-auth";

const store = new Map<string, string>();
const previous = globalThis.sessionStorage;

function installStorage() {
  globalThis.sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

installStorage();

afterEach(() => {
  store.clear();
  globalThis.sessionStorage = previous;
  installStorage();
});

test("normalizes the terminal code and clears it after the flow ends", () => {
  expect(normalizeDeviceUserCode(" abcd efgh ")).toBe("ABCD-EFGH");
  expect(normalizeDeviceUserCode("not a code")).toBe("");
  rememberDeviceUserCode("wxyz-qrst");
  expect(readDeviceUserCode()).toBe("WXYZ-QRST");
  expect(readDevicePending()).toBe(true);
  clearDeviceState();
  expect(readDevicePending()).toBe(false);
  expect(readDeviceUserCode()).toBe("");
});

test("invalid, expired, and rate-limited codes stay readable", () => {
  expect(deviceErrorMessage(new AuthApiError("raw", "DEVICE_CODE_EXPIRED", 400))).toContain("expired");
  expect(deviceErrorMessage(new AuthApiError("raw", "DEVICE_CODE_INVALID", 404))).toContain("invalid");
  expect(deviceErrorMessage(new AuthApiError("raw", "DEVICE_RATE_LIMITED", 429))).toContain("Too many");
  expect(deviceErrorMessage(new AuthApiError("raw", "DEVICE_CONFLICT", 409))).toContain("already");
  expect(deviceNeedsBrowserSignIn(new AuthApiError("mfa", "MFA_REQUIRED", 403))).toBe(true);
  expect(deviceNeedsBrowserSignIn(new AuthApiError("no", "INVALID_CREDENTIALS", 401))).toBe(false);
});
