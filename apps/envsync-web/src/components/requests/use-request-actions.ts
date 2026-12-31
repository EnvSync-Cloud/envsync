import { useRouter } from "@tanstack/react-router";

import { toast } from "@/components/ui/toast";
import {
  approveRequest,
  cancelRequest,
  createRequest,
  promote,
  rejectRequest,
} from "@/data/requests.functions";
import type { Environment } from "@/data/session.functions";
import { useAct } from "@/lib/use-shell";

type Create = Omit<Parameters<typeof createRequest>[0]["data"], "envId">;
type Promote = Omit<Parameters<typeof promote>[0]["data"], "envId">;

/** Creating answers with the new request's ID, or false when it didn't work. */
export function useRequestActions() {
  const act = useAct();
  const router = useRouter();
  const failed = "The request wasn't created";
  const waits = (env: Environment) => `${env.name} stays as it is until someone approves.`;
  return {
    create: (env: Environment, data: Create) =>
      act(() => createRequest({ data: { ...data, envId: env.id } }), {
        done: "Change request created",
        description: waits(env),
        failed,
      }),
    promote: (env: Environment, data: Promote) =>
      act(() => promote({ data: { ...data, envId: env.id } }), {
        done: "Promotion request created",
        description: waits(env),
        failed,
      }),
    approve: async (id: string, applied: string) => {
      const done = await act(() => approveRequest({ data: id }), {
        done: "Change request approved",
        description: applied,
        failed: "The change couldn't be applied",
      });
      // The API marks it as failed, which the page doesn't know yet.
      if (done === false) await router.invalidate({ sync: true });
    },
    reject: async (id: string, reason: string) => {
      const done = await act(() => rejectRequest({ data: { id, reason } }));
      if (done === false) return false;
      toast("Change request rejected", { description: "Nothing changed." });
      return true;
    },
    cancel: async (id: string) => {
      const done = await act(() => cancelRequest({ data: id }));
      if (done !== false) toast("Change request cancelled");
    },
  };
}
