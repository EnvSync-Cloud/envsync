import { signOut } from "@/data/session.functions";
import { leave } from "@/lib/leave";

/** After losing this organization: on to another one, or out when there is none. */
export const leaveForGood = async (hasOthers: boolean) => leave(hasOthers ? "/projects" : await signOut());
