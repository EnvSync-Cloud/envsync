import "@tanstack/react-start/server-only";
import { AppError } from "@/lib/app-error";

import { apiJson } from "./api.server";
import { serverEnv } from "./env.server";
import { sealedStore } from "./store.server";

type Connector = { group: string; integrationId: string };

const MINUTES = 15;
const waiting = sealedStore<Connector>("connector");

/** Where a service sends someone back to. Registered with each service, so it must not change. */
export const connectorCallback = () => `${serverEnv().appUrl}/org/agent-access/oauth/callback`;

/** Call before opening a service's own page. It returns with only `state` to go by. */
export const rememberConnector = (state: string, connector: Connector) =>
  waiting.write(state, connector, MINUTES * 60);

export async function finishConnector(code: string, state: string): Promise<Connector> {
  const connector = await waiting.take(state);
  if (!connector) throw new AppError("This took too long and has expired. Start again.", 400);
  const { group, integrationId } = connector;
  await apiJson(
    `/api/machine_vault/access-groups/${encodeURIComponent(group)}/oauth/${encodeURIComponent(integrationId)}/callback`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, state, redirect_uri: connectorCallback() }),
    },
  );
  return connector;
}
