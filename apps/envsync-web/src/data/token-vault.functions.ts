import { createServerFn } from "@tanstack/react-start";

import { api, apiJson } from "@/server/api.server";
import { eachOf } from "@/server/keys.server";
import { readProjects } from "@/server/projects.server";

/** A stand-in an agent can use in place of a value. */
export type Reference = { id: string; key: string; project: string; env: string };
type Place = { project: string; env: string };

const VAULT = "/api/token_vault";

const send = <T>(path: string, body: unknown, method = "POST") =>
  apiJson<T>(`${VAULT}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const readStanding = async ({ project, env }: Place) => {
  const where = new URLSearchParams({ app_id: project, env_type_id: env });
  const { items } = await apiJson<{ items: { reference: string; name: string }[] }>(`${VAULT}/references?${where}`);
  return items.map((item): Reference => ({ id: item.reference, key: item.name, project, env }));
};

/** The API doesn't say where a reference belongs, so this asks about each environment in turn. */
export const loadReferences = createServerFn().handler(async () => {
  const projects = await readProjects();
  const places = projects.flatMap(({ id, environments }) => environments.map((env) => ({ project: id, env: env.id })));
  return (await eachOf(places, readStanding)).flat();
});

export const loadVariableNames = createServerFn()
  .validator((place: Place) => place)
  .handler(async ({ data: { project, env } }) => {
    const variables = await api.environmentVariables.getEnvs({ app_id: project, env_type_id: env });
    return variables.map(({ key }) => key);
  });

export const createReference = createServerFn({ method: "POST" })
  .validator((input: Place & { key: string }) => input)
  .handler(async ({ data: { project, env, key } }) => {
    // A folder with the name of one key holds that key alone.
    await send("/attachments", { app_id: project, env_type_id: env, path_prefix: key });
  });

export const setAsksAlways = createServerFn({ method: "POST" })
  .validator((asksAlways: boolean) => asksAlways)
  .handler(async ({ data: asksAlways }) => {
    await send("/settings", { auto_approve_non_protected: !asksAlways }, "PUT");
  });

/** Lets an agent use what is saved, or `value` for this one request. */
export const answerAsk = createServerFn({ method: "POST" })
  .validator((input: { id: string; value?: string }) => input)
  .handler(async ({ data: { id, value } }) => {
    if (value === undefined) await send(`/requests/${encodeURIComponent(id)}/authorize`, {});
    else await send(`/collections/${encodeURIComponent(id)}`, { value });
  });
