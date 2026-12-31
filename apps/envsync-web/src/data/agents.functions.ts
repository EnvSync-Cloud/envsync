import { createServerFn } from "@tanstack/react-start";

import { unlessDpopChallenge } from "@/lib/app-error";
import { api, apiJson } from "@/server/api.server";
import { eachOf } from "@/server/keys.server";

import { loadPeople } from "./projects.functions";

export type Action = "read" | "inject";
/** A place an agent may use. An `env` of null means every environment of the project. */
export type Rule = { id: string; agent: string; project: string; env: string | null; path: string; action: Action };
export type Agent = {
  id: string;
  name: string;
  kind: "agent" | "ci";
  keyHint: string;
  minutes: number;
  status: "active" | "ended" | "revoked";
  tokenEnds: string;
  by: string;
  rules: Rule[];
};
/** An agent someone started on their own computer with an Access Group. */
export type Running = { id: string; group: string; computer: string; who: string; until: string; waiting: boolean };
export type Use = {
  id: string;
  agent: string;
  key: string;
  project: string | null;
  env: string | null;
  action: Action;
  allowed: boolean;
  why: string;
  at: string;
};
export type ConnectorState = "ready" | "waiting" | "again";
export type Connector = {
  id: string;
  name: string;
  brand: string | null;
  kind: "api" | "mcp";
  host: string;
  into: string | null;
  state: ConnectorState;
};
export type Group = {
  id: string;
  name: string;
  project: string | null;
  env: string | null;
  stepUp: boolean;
  connectors: Connector[];
};
export type SecretAsk = {
  id: string;
  key: string;
  project: string | null;
  env: string | null;
  given: boolean;
  /** Whether the project already has a value under this name. */
  saved: boolean;
};

type RawIdentity = {
  id: string;
  name: string;
  kind: "agent" | "ci";
  device_key_hint: string;
  credential: "token" | "dpop";
  access_name: string | null;
  token_expires_at: string;
  token_lifetime_seconds: number;
  status: "active" | "revoked";
  created_by: string;
};
type RawPolicy = { id: string; project_id: string; env_id: string; path_prefix: string; action: Action };
type RawUse = {
  id: string;
  identity_id: string;
  project_id: string | null;
  env_id: string | null;
  path: string | null;
  action: string;
  decision: "allow" | "deny";
  reason: string;
  created_at: string;
};
type RawConnector = {
  id: string;
  name: string;
  kind: string;
  host: string;
  env_name: string | null;
  logo_url: string | null;
  status: "active" | "pending_auth" | "needs_reauth";
};
type RawGroup = {
  id: string;
  name: string;
  app_id: string | null;
  env_type_id: string | null;
  step_up_required: boolean;
  integrations: RawConnector[];
};
type RawAsk = {
  reference: string;
  name: string;
  app_id: string | null;
  env_type_id: string | null;
  status: "active" | "pending_collection";
};

const MACHINES = "/api/machine_vault";
const VAULT = "/api/token_vault";
const EVERY = "*";
const segment = encodeURIComponent;

const send = <T>(path: string, body?: unknown, method = "POST") =>
  apiJson<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const STATES = { active: "ready", pending_auth: "waiting", needs_reauth: "again" } as const;

/** The API names a logo by its file, `/logos/connectors/<brand>.svg`. */
export const brandOf = (logo: string | null) => logo?.match(/^\/logos\/connectors\/([\w-]+)\.svg$/)?.[1] ?? null;

const toGroup = (raw: RawGroup): Group => ({
  id: raw.id,
  name: raw.name,
  project: raw.app_id,
  env: raw.env_type_id,
  stepUp: raw.step_up_required,
  connectors: raw.integrations.map((one) => ({
    id: one.id,
    name: one.name,
    brand: brandOf(one.logo_url),
    kind: one.kind === "mcp" ? "mcp" : "api",
    host: one.host,
    into: one.env_name,
    state: STATES[one.status],
  })),
});

const toRule =
  (agent: string) =>
  (raw: RawPolicy): Rule => ({
    id: raw.id,
    agent,
    project: raw.project_id,
    env: raw.env_id === EVERY ? null : raw.env_id,
    path: raw.path_prefix,
    action: raw.action,
  });

const readRules = async (id: string) =>
  (await apiJson<{ policies: RawPolicy[] }>(`${MACHINES}/identities/${segment(id)}/policies`)).policies;

const WHY: Record<string, string> = {
  matched_policy: "It is allowed there",
  no_policies: "Nothing is allowed yet",
  no_matching_policy: "Nobody allowed this",
  project_mismatch: "Not allowed in this project",
  env_mismatch: "Not allowed in this environment",
  path_mismatch: "Outside its folder",
  tree_unscoped: "Its group has no project",
  tree_not_found: "Its group was deleted",
  path_invalid: "The key's name isn't valid",
  revoked: "Its token was revoked",
  expired: "Its token ran out",
  secret_read_failed: "The secret couldn't be read",
};
const whyOf = (reason: string) =>
  WHY[reason] ??
  (reason.startsWith("device_") ? "It couldn't prove which computer it is" : reason.replaceAll("_", " "));

const USES = { machine_identity_read: "read", machine_identity_inject: "inject" } as const;

const toUses = (raw: RawUse): Use[] => {
  const action = USES[raw.action as keyof typeof USES];
  if (!action) return [];
  return [
    {
      id: raw.id,
      agent: raw.identity_id,
      key: raw.path?.replace(/^\//, "") || "Everything there",
      project: raw.project_id,
      env: raw.env_id === EVERY ? null : raw.env_id,
      action,
      allowed: raw.decision === "allow",
      why: whyOf(raw.reason),
      at: raw.created_at,
    },
  ];
};

function statusOf(raw: RawIdentity): Agent["status"] {
  if (raw.status === "revoked") return "revoked";
  return new Date(raw.token_expires_at).getTime() > Date.now() ? "active" : "ended";
}

/** What agents asked the Token Vault for, and whether each project has that key already. */
async function readAsks(): Promise<SecretAsk[]> {
  const { items } = await apiJson<{ items: RawAsk[] }>(`${VAULT}/requests`);
  const places = new Set(
    items.flatMap((ask) =>
      ask.status === "pending_collection" && ask.app_id && ask.env_type_id ? [`${ask.app_id} ${ask.env_type_id}`] : [],
    ),
  );
  const names = await eachOf([...places], async (place) => {
    const [app_id = "", env_type_id = ""] = place.split(" ");
    const where = { app_id, env_type_id };
    const kinds = await Promise.all([
      api.environmentVariables.getEnvs(where).catch(unlessDpopChallenge([])),
      api.secrets.getSecrets(where).catch(unlessDpopChallenge([])),
    ]);
    return [place, new Set(kinds.flat().map(({ key }) => key))] as const;
  });
  const known = new Map(names);
  return items.map((ask) => ({
    id: ask.reference,
    key: ask.name,
    project: ask.app_id,
    env: ask.env_type_id,
    given: ask.status === "active",
    saved: !!known.get(`${ask.app_id} ${ask.env_type_id}`)?.has(ask.name),
  }));
}

export const loadAgents = createServerFn().handler(async () => {
  const vault = await apiJson<{
    enabled: boolean;
    process_enabled: boolean;
    auto_approve_non_protected: boolean;
  }>(`${VAULT}/settings`);
  const [{ identities }, { entries }, people, asks, groups] = await Promise.all([
    apiJson<{ identities: RawIdentity[] }>(`${MACHINES}/identities`),
    apiJson<{ entries: RawUse[] }>(`${MACHINES}/audit`),
    loadPeople(),
    // Both answer with an error while the vault is off.
    vault.enabled ? readAsks() : [],
    vault.enabled
      ? apiJson<{ access_groups: RawGroup[] }>(`${MACHINES}/access-groups`).then((found) =>
          found.access_groups.map(toGroup),
        )
      : [],
  ]);
  const nameOf = (id: string) => people.find((one) => one.id === id)?.name ?? "Someone who left";
  const live = identities.filter((raw) => raw.credential === "token" || statusOf(raw) === "active");
  const rules = new Map(
    await eachOf(live, async ({ id, status }) => [
      id,
      status === "revoked" ? [] : (await readRules(id)).map(toRule(id)),
    ] as const),
  );
  const rulesOf = (id: string) => rules.get(id) ?? [];

  return {
    vault: { on: vault.enabled, switchable: vault.process_enabled, asksAlways: !vault.auto_approve_non_protected },
    groups,
    asks,
    uses: entries.flatMap(toUses),
    names: Object.fromEntries(
      identities.map((raw) => [
        raw.id,
        raw.credential === "token" ? raw.name : `${nameOf(raw.created_by)}'s agent on ${raw.name}`,
      ]),
    ),
    agents: live
      .filter((raw) => raw.credential === "token")
      .map(
        (raw): Agent => ({
          id: raw.id,
          name: raw.name,
          kind: raw.kind,
          keyHint: raw.device_key_hint,
          minutes: Math.round(raw.token_lifetime_seconds / 60),
          status: statusOf(raw),
          tokenEnds: raw.token_expires_at,
          by: raw.created_by,
          rules: rulesOf(raw.id),
        }),
      ),
    running: live
      .filter((raw) => raw.credential === "dpop")
      .map((raw): Running => {
        const group = groups.find((one) => one.name === raw.access_name);
        const inside = ({ project, env }: Rule) => project === group?.project && (!env || env === group.env);
        return {
          id: raw.id,
          group: raw.access_name ?? "",
          computer: raw.name,
          who: nameOf(raw.created_by),
          until: raw.token_expires_at,
          waiting: !rulesOf(raw.id).some(inside),
        };
      }),
  };
});
export type AgentsPage = Awaited<ReturnType<typeof loadAgents>>;

const allow = (agent: string, rule: Omit<Rule, "id" | "agent">) =>
  send(
    `${MACHINES}/identities/${segment(agent)}/policies`,
    { project_id: rule.project, env_id: rule.env ?? EVERY, path_prefix: rule.path, action: rule.action },
    "PUT",
  );

type NewAgent = {
  name: string;
  kind: "agent" | "ci";
  deviceKey: string;
  minutes: number;
  rule: Omit<Rule, "id" | "agent"> | null;
};

export const addAgent = createServerFn({ method: "POST" })
  .validator((input: NewAgent) => input)
  .handler(async ({ data: { name, kind, deviceKey, minutes, rule } }) => {
    const { identity, token } = await send<{ identity: { id: string }; token: string }>(`${MACHINES}/identities`, {
      name,
      kind,
      device_key: deviceKey,
      lifetime_seconds: minutes * 60,
    });
    // The token is shown once, so losing it to a failed rule would be worse than a missing rule.
    const ruled = !rule || (await allow(identity.id, rule).then(() => true, () => false));
    return { id: identity.id, token, ruled };
  });

export const renewAgentToken = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    const { token } = await send<{ token: string }>(`${MACHINES}/identities/${segment(id)}/rotate`);
    return token;
  });

export const revokeAgent = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await send(`${MACHINES}/identities/${segment(id)}/revoke`);
  });

export const addRule = createServerFn({ method: "POST" })
  .validator((input: Omit<Rule, "id">) => input)
  .handler(async ({ data: { agent, ...rule } }) => {
    await allow(agent, rule);
  });

const dropRule = (agent: string, id: string) =>
  send(`${MACHINES}/identities/${segment(agent)}/policies/${segment(id)}`, undefined, "DELETE");

export const removeRule = createServerFn({ method: "POST" })
  .validator((input: { agent: string; id: string }) => input)
  .handler(async ({ data: { agent, id } }) => {
    await dropRule(agent, id);
  });

/** The API has no "approve". An agent with nothing allowed waits, and a rule for its group lets it in. */
export const letIn = createServerFn({ method: "POST" })
  .validator((input: { id: string; project: string; env: string | null }) => input)
  .handler(async ({ data: { id, project, env } }) => {
    for (const action of ["inject", "read"] as const) await allow(id, { project, env, path: "/", action });
  });

/** Its rules go too. They would let it straight back in the next time it starts. */
export const stopRunning = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await send(`${MACHINES}/identities/${segment(id)}/revoke`);
    for (const rule of await readRules(id)) await dropRule(id, rule.id);
  });

const groupPath = (name: string) => `${MACHINES}/access-groups/${segment(name)}`;

export const createGroup = createServerFn({ method: "POST" })
  .validator((input: { name: string; project: string; env: string }) => input)
  .handler(async ({ data: { name, project, env } }) => {
    await send(`${MACHINES}/access-groups`, {
      name,
      app_id: project || null,
      env_type_id: env || null,
      step_up_required: false,
    });
  });

export const changeGroup = createServerFn({ method: "POST" })
  .validator((input: { name: string; project?: string; env?: string | null; stepUp?: boolean }) => input)
  .handler(async ({ data: { name, project, env, stepUp } }) => {
    await send(groupPath(name), { app_id: project, env_type_id: env, step_up_required: stepUp }, "PATCH");
  });

export const deleteGroup = createServerFn({ method: "POST" })
  .validator((input: { name: string; id: string }) => input)
  .handler(async ({ data: { name, id } }) => {
    await send(`${groupPath(name)}?id=${segment(id)}`, undefined, "DELETE");
  });
