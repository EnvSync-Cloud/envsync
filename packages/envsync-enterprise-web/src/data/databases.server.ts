import "@tanstack/react-start/server-only";
import type { DynamicSecretEngineResponse } from "@envsync-cloud/envsync-ts-sdk";

import { api } from "@shell/server/api.server";

import { type Database, kinds } from "../components/passwords/databases";
import { ifAllowed } from "./allowed.server";

function databaseFrom({ id, name, engine_type: kind, config, enabled }: DynamicSecretEngineResponse): Database {
  return {
    id,
    name,
    kind,
    host: String(config.host ?? ""),
    port: String(config.port ?? kinds[kind].port),
    database: String(config.database ?? ""),
    admin: String(config.superuser?.username ?? ""),
    minutes: Math.round(Number(config.max_ttl_seconds ?? 3600) / 60),
    ssl: config.ssl !== false,
    on: enabled,
  };
}

export async function readDatabases() {
  const engines = await ifAllowed(api.dynamicSecrets.getAllDynamicSecretEngines(), []);
  return engines.map(databaseFrom);
}
