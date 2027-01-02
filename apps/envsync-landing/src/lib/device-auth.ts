import { AuthApiError } from "@/lib/auth-api";

const CODE_KEY = "envsync.device.user_code";
const PENDING_KEY = "envsync.device.pending";

export function normalizeDeviceUserCode(value: string): string {
  const trimmed = value.trim().toUpperCase();
  const spaced = trimmed.match(/^([A-Z0-9]{4})\s+([A-Z0-9]{4})$/);
  if (spaced) return `${spaced[1]}-${spaced[2]}`;
  const compact = trimmed.match(/^([A-Z0-9]{4})([A-Z0-9]{4})$/);
  if (compact) return `${compact[1]}-${compact[2]}`;
  if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(trimmed)) return trimmed;
  return "";
}

function store(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function rememberDeviceUserCode(code: string) {
  const normalized = normalizeDeviceUserCode(code);
  const memory = store();
  if (!memory || !normalized) return;
  memory.setItem(CODE_KEY, normalized);
  memory.setItem(PENDING_KEY, "1");
}

export function readDeviceUserCode(): string {
  return normalizeDeviceUserCode(store()?.getItem(CODE_KEY) ?? "");
}

export function readDevicePending(): boolean {
  return store()?.getItem(PENDING_KEY) === "1" && Boolean(readDeviceUserCode());
}

export function clearDeviceState() {
  const memory = store();
  memory?.removeItem(CODE_KEY);
  memory?.removeItem(PENDING_KEY);
}

export function readDeviceCsrfCookie(): string {
  try {
    const cookie = globalThis.document?.cookie ?? "";
    const match = cookie.match(/(?:^|; )envsync_device_csrf=([^;]*)/);
    return match?.[1] ? decodeURIComponent(match[1]) : "";
  } catch {
    return "";
  }
}

const BROWSER_CODES = new Set(["MFA_REQUIRED", "MIGRATION_REQUIRED", "INTERACTION_REQUIRED"]);

export function deviceNeedsBrowserSignIn(error: unknown): boolean {
  return error instanceof AuthApiError && BROWSER_CODES.has(error.code);
}

export function deviceErrorMessage(error: unknown): string {
  if (error instanceof AuthApiError) {
    if (error.code === "DEVICE_RATE_LIMITED" || error.status === 429) {
      return "Too many attempts. Wait a few minutes and try again.";
    }
    if (error.code === "DEVICE_CODE_EXPIRED") return "That code has expired. Start again from the terminal.";
    if (error.code === "DEVICE_CODE_INVALID") return "That code is invalid or has expired.";
    if (error.code === "DEVICE_CONFLICT") return "This code was already approved or denied.";
    if (error.code === "DEVICE_SESSION") return "Sign in again to approve this device.";
    if (error.code === "DEVICE_DENIED") return "This account can't approve the device. Sign in again.";
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return "We couldn't finish that. Try again.";
}
