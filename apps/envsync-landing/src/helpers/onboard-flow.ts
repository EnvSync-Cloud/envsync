import { runtimeConfig } from "@/utils/runtime-config";

export function otpDigits(value: string) {
  return value.replace(/\D/g, "").slice(0, 6);
}

export function canSubmitOtp(value: string) {
  return otpDigits(value).length === 6;
}

export function onboardCompleteUrl(
  completeUrl: string,
  nonce: string,
  dashboardBaseUrl = runtimeConfig.appBaseUrl,
) {
  const url = new URL(completeUrl);
  const expected = new URL(dashboardBaseUrl);
  if (url.origin !== expected.origin || url.pathname !== "/onboard/complete") {
    throw new Error("Sign-in link was not a dashboard onboarding URL.");
  }
  url.searchParams.set("n", nonce);
  return url.toString();
}
