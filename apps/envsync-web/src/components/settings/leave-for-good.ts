import { leave } from "@/lib/leave";
import { endBrowserSession } from "@/lib/sign-out";

/** After losing this organization: on to another one, or out when there is none. */
export const leaveForGood = async (hasOthers: boolean) =>
  leave(hasOthers ? "/projects" : await endBrowserSession());
