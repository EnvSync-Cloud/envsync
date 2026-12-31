import { signOut } from "@/data/session.functions";
import { deleteDeviceKey } from "@/lib/dpop-key";
import { forgetTokenHash } from "@/lib/dpop-proof";

/** Revoke on the server, drop the HttpOnly cookies, then delete this origin's device key. */
export async function endBrowserSession() {
  try {
    return await signOut();
  } finally {
    forgetTokenHash();
    await deleteDeviceKey();
  }
}
