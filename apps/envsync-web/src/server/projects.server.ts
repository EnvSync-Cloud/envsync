import "@tanstack/react-start/server-only";

import { unlessDpopChallenge } from "@/lib/app-error";

import { api } from "./api.server";

type Stage = { name: string; isDefault: boolean; isProtected: boolean };
/** The API gives them in no fixed order. This one runs from where work starts to where it ends. */
const byStage = (a: Stage, b: Stage) =>
  Number(b.isDefault) - Number(a.isDefault) ||
  Number(a.isProtected) - Number(b.isProtected) ||
  a.name.localeCompare(b.name);

/** Every project with its environments, which the API's own list leaves out whatever its types say. */
export async function readProjects() {
  const [apps, environments] = await Promise.all([
    api.applications.getApps(),
    // Someone without a view of the projects still gets the rest of the dashboard.
    api.environmentTypes.getEnvTypes().catch(unlessDpopChallenge([])),
  ]);
  return apps.map((app) => ({
    id: app.id,
    name: app.name,
    description: app.description,
    secrets: app.enable_secrets,
    managed: app.is_managed_secret,
    publicKey: app.public_key ?? null,
    variableCount: app.envCount,
    secretCount: app.secretCount,
    environments: environments
      .filter((env) => env.app_id === app.id)
      .map((env) => ({
        id: env.id,
        name: env.name,
        color: env.color,
        isDefault: env.is_default,
        isProtected: env.is_protected,
      }))
      .sort(byStage),
    createdAt: app.created_at,
    updatedAt: app.updated_at,
  }));
}
