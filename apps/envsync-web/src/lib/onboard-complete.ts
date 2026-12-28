export const ONBOARD_SIGNIN_FAILED_MESSAGE =
  "Sign-in could not be completed. Try again.";

export function parseOnboardCompleteParams(search: string) {
  const params = new URLSearchParams(search);
  return {
    sessionId: params.get("sid")?.trim() || "",
    nonce: params.get("n")?.trim() || "",
  };
}

export async function finishOnboardComplete(input: {
  sessionId: string;
  nonce: string;
  completeSession: (sessionId: string, nonce: string) => Promise<void>;
  reloadSession: () => Promise<void>;
  navigateHome: () => void;
}) {
  await input.completeSession(input.sessionId, input.nonce);
  await input.reloadSession();
  input.navigateHome();
}
