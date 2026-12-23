export function otpDigits(value: string) {
  return value.replace(/\D/g, "").slice(0, 6);
}

export function canSubmitOtp(value: string) {
  return otpDigits(value).length === 6;
}

export function onboardCompleteUrl(completeUrl: string, nonce: string) {
  const url = new URL(completeUrl);
  url.searchParams.set("n", nonce);
  return url.toString();
}
