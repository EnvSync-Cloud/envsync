import { initPostHog, optOutPostHog } from "@/telemetry/posthog";

import { writeConsentChoice, type ConsentChoice, type ConsentState } from "./consent-cookie";

export const OPEN_COOKIE_CHOICES_EVENT = "envsync:open-cookie-choices";

let shelfForcedOpen = false;

export function applyCookieChoice(choice: ConsentChoice): void {
  if (choice === "reject") {
    optOutPostHog();
    writeConsentChoice("reject");
  } else {
    writeConsentChoice("accept");
    initPostHog({ pageview: true });
  }
  shelfForcedOpen = false;
}

export function requestCookieChoices(): void {
  shelfForcedOpen = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_COOKIE_CHOICES_EVENT));
  }
}

export function shelfShouldOpen(state: ConsentState): boolean {
  if (shelfForcedOpen) return true;
  return state !== "accept" && state !== "reject";
}

export function resetConsentUiForTests(): void {
  shelfForcedOpen = false;
}
