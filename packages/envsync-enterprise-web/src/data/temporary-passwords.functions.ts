import type {
  CreateDynamicSecretEngineRequest,
  DynamicSecretLeaseResponse,
} from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@shell/lib/app-error";
import { api } from "@shell/server/api.server";
import { eachOf } from "@shell/server/keys.server";

import { isAllowed } from "../components/common/password-rules";
import type { DatabaseForm, Kind, Lease } from "../components/passwords/databases";
import { ifAllowed } from "./allowed.server";
import { readDatabases } from "./databases.server";
import { addHost, readHosts, readRules } from "./password-rules.server";

/** The SDK's type leaves out who asked for it. */
const leaseFrom = (lease: DynamicSecretLeaseResponse & { created_by?: string | null }): Lease => ({
  id: lease.id,
  databaseId: lease.engine_id,
  projectId: lease.app_id,
  who: lease.created_by ?? null,
  at: lease.created_at,
  until: lease.expires_at,
  endedAt: lease.revoked_at,
});

export const loadPasswords = createServerFn({ method: "POST" })
  .validator((projectId: string) => projectId)
  .handler(async ({ data: projectId }) => {
    const [databases, rules, hosts, { user }] = await Promise.all([
      readDatabases(),
      readRules(),
      readHosts(),
      api.authentication.whoami(),
    ]);
    // Looking without a rule is refused, and every refusal lands in the activity log.
    const seen = databases.filter(({ id }) => rules && isAllowed(rules, user.id, "use", id));
    const leases = await eachOf(seen, ({ id }) => ifAllowed(api.dynamicSecrets.getDynamicSecretLeases(id), []));
    return {
      databases,
      rules: rules ?? [],
      hosts: hosts ?? [],
      seen: seen.map(({ id }) => id),
      leases: leases
        .flat()
        .map(leaseFrom)
        .filter((lease) => lease.projectId === projectId)
        .sort((a, b) => b.at.localeCompare(a.at)),
    };
  });

async function allowHost(host: string) {
  if (!(await readHosts())?.includes(host)) await addHost(host);
}

type Config = CreateDynamicSecretEngineRequest["config"];

/** The API documents these as its defaults, but refuses a database that comes without them. */
const NEW_USER: Record<Kind, string[]> = {
  postgres: [
    `CREATE ROLE "{{name}}" WITH LOGIN PASSWORD '{{password}}' VALID UNTIL '{{expiration}}';`,
    `GRANT CONNECT ON DATABASE "{{database}}" TO "{{name}}";`,
  ],
  mysql: [
    `CREATE USER '{{name}}'@'%' IDENTIFIED BY '{{password}}';`,
    `GRANT SELECT ON {{database}}.* TO '{{name}}'@'%';`,
  ],
};

function configFrom(form: DatabaseForm): Config {
  const longest = Number(form.minutes) * 60;
  return {
    host: form.host.trim().toLowerCase(),
    port: Number(form.port),
    database: form.database.trim(),
    superuser: { username: form.admin.trim(), password: form.password },
    default_ttl_seconds: Math.min(900, longest),
    max_ttl_seconds: longest,
    ssl: form.ssl,
  };
}

export const addDatabase = createServerFn({ method: "POST" })
  .validator((form: DatabaseForm) => form)
  .handler(async ({ data: form }) => {
    const config = configFrom(form);
    await allowHost(config.host);
    await api.dynamicSecrets.createDynamicSecretEngine({
      engine_type: form.kind as CreateDynamicSecretEngineRequest.engine_type,
      name: form.name.trim(),
      config: { ...config, creation_statements: NEW_USER[form.kind as Kind] },
      enabled: true,
    });
  });

export const updateDatabase = createServerFn({ method: "POST" })
  .validator((data: { id: string; form: DatabaseForm }) => data)
  .handler(async ({ data: { id, form } }) => {
    const name = form.name.trim();
    if (!form.password) {
      await api.dynamicSecrets.updateDynamicSecretEngine(id, { name });
      return;
    }
    const config = configFrom(form);
    await allowHost(config.host);
    // What the form doesn't show, such as its own SQL or certificate, has to be sent along.
    const { config: current } = await api.dynamicSecrets.getDynamicSecretEngine(id);
    await api.dynamicSecrets.updateDynamicSecretEngine(id, { name, config: { ...current, ...config } });
  });

export const switchDatabase = createServerFn({ method: "POST" })
  .validator((data: { id: string; on: boolean }) => data)
  .handler(async ({ data: { id, on } }) => {
    await api.dynamicSecrets.updateDynamicSecretEngine(id, { enabled: on });
  });

export const deleteDatabase = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    try {
      await api.dynamicSecrets.deleteDynamicSecretEngine(id);
    } catch (error) {
      if (!(error instanceof AppError) || error.status !== 409) throw error;
      throw new AppError("It still has passwords in use. End them on Handed out first, or wait until they run out.", 409);
    }
  });

type Ask = { databaseId: string; projectId: string; env: string; name: string; minutes: number };

/** The only time the password is ever returned. */
export const getPassword = createServerFn({ method: "POST" })
  .validator((ask: Ask) => ask)
  .handler(async ({ data: { databaseId, projectId, env, name, minutes } }) => {
    try {
      const { credential_data: made } = await api.dynamicSecrets.createDynamicSecretLease(databaseId, {
        app_id: projectId,
        env_type_id: env,
        variable_key: name,
        ttl_seconds: minutes * 60,
      });
      return { user: String(made.username), password: String(made.password) };
    } catch (error) {
      if (!(error instanceof AppError) || error.status < 500) throw error;
      throw new AppError(
        "The database didn't answer, or it refused to make a user. Check its address, its user and its password.",
        error.status,
      );
    }
  });

/** Ends them one by one, so one that fails doesn't keep the others alive. */
export const endPasswords = createServerFn({ method: "POST" })
  .validator((ids: string[]) => ids)
  .handler(async ({ data: ids }) => {
    const failures = await eachOf(ids, (id) =>
      api.dynamicSecrets.revokeDynamicSecretLease(id).then(
        () => null,
        (error: Error) => error.message,
      ),
    );
    const problems = failures.filter((problem) => problem !== null);
    return { ended: ids.length - problems.length, problem: problems[0] ?? null };
  });
