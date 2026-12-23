export function parseOnboardCompleteParams(search: string) {
  const params = new URLSearchParams(search);
  return {
    sessionId: params.get("sid")?.trim() || "",
    nonce: params.get("n")?.trim() || "",
  };
}
