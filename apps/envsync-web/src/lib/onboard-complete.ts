export const ONBOARD_SIGNIN_FAILED_MESSAGE =
  "Sign-in could not be completed. Try again.";

export function parseOnboardCompleteParams(search: string) {
  const params = new URLSearchParams(search);
  return {
    sessionId: params.get("sid")?.trim() || "",
    nonce: params.get("n")?.trim() || "",
  };
}
