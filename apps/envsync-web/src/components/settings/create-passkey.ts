import { beginPasskey, finishPasskey } from "@/data/account.functions";
import { AppError } from "@/lib/app-error";
import { decodeCreateOptions, encodeAttestation } from "@/lib/webauthn";

/** Runs the browser's own prompt. Resolves to false when the person closes it. */
export async function createPasskey(name: string) {
  if (!window.PublicKeyCredential) throw new AppError("This browser can't use passkeys.", 0);
  const { challenge, options } = await beginPasskey();
  const publicKey = decodeCreateOptions(JSON.parse(options) as Record<string, unknown>);
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({ publicKey });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "";
    if (reason === "NotAllowedError" || reason === "AbortError") return false;
    if (reason === "InvalidStateError") throw new AppError("This device already has a passkey for you.", 0);
    throw new AppError("This browser couldn't make a passkey here.", 0);
  }
  if (!credential) return false;
  const answer = JSON.stringify(encodeAttestation(credential as PublicKeyCredential));
  await finishPasskey({ data: { challenge, credential: answer, name } });
  return true;
}
