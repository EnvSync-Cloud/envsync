import { useState } from "react";

import { toast } from "@shell/components/ui/toast";
import { useAct } from "@shell/lib/use-shell";

import { sendNow } from "../../data/integrations.functions";
import { serviceName } from "./services";

const idOf = (projectId: string, service: string) => `${projectId}/${service}`;

/** Sends a project's values to one service. Resolves to the send, or to false when it couldn't start. */
export function useSend() {
  const act = useAct();
  const [running, setRunning] = useState<string[]>([]);
  const send = async (projectId: string, service: string) => {
    const id = idOf(projectId, service);
    if (running.includes(id)) return false;
    setRunning((current) => [...current, id]);
    const answer = await act(() => sendNow({ data: { projectId, service } }), { failed: "The send didn't start" });
    setRunning((current) => current.filter((one) => one !== id));
    if (!answer) return false;
    if (answer.state === "failed") toast.error("The send failed", { description: "Open it under Sends to see why." });
    else toast.success(`${serviceName(service)} is up to date`);
    return answer;
  };
  return { send, isSending: (projectId: string, service: string) => running.includes(idOf(projectId, service)) };
}
