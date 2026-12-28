export const CONSENT_COOKIE_NAME = "envsync_consent";
/** One year. Not a secret: the value is only `accept` or `reject`. */
export const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export type ConsentChoice = "accept" | "reject";
export type ConsentState = ConsentChoice | "absent" | "invalid";

export function consentCookieAssignment(choice: ConsentChoice): string {
  return `${CONSENT_COOKIE_NAME}=${choice}; path=/; max-age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax`;
}

export function readConsentChoice(cookieHeader?: string): ConsentState {
  const source = cookieHeader ?? (typeof document === "undefined" ? "" : document.cookie);
  const prefix = `${CONSENT_COOKIE_NAME}=`;
  let value: string | undefined;
  for (const part of source.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) value = trimmed.slice(prefix.length);
  }
  if (value === undefined) return "absent";
  if (value === "accept" || value === "reject") return value;
  return "invalid";
}

export function allowsProductAnalytics(cookieHeader?: string): boolean {
  return readConsentChoice(cookieHeader) === "accept";
}

export function writeConsentChoice(choice: ConsentChoice): void {
  document.cookie = consentCookieAssignment(choice);
}
