import { askApi } from "./api";
import type { AuthCredential } from "./config";

export type StoredEnvironment = { id: string; name: string; is_protected?: boolean };
export type StoredProject = { id: string; name: string; env_types?: StoredEnvironment[] };
export type KeyKind = "variables" | "secrets";

export async function projectNamed(name: string) {
	return (await askApi<StoredProject[]>("/api/app")).find((project) => project.name === name);
}

/** The one the seed script makes. */
export async function seededProject() {
	const project = await projectNamed("Core Platform");
	if (!project) throw new Error("Core Platform isn't there. Run `bun run ui:seed` first.");
	return project;
}

export async function environmentsOf(projectId: string) {
	return (await askApi<StoredProject>(`/api/app/${projectId}`)).env_types ?? [];
}

export async function environmentNamed(projectId: string, name: string) {
	const found = (await environmentsOf(projectId)).find((env) => env.name === name);
	if (!found) throw new Error(`${name} isn't an environment of this project`);
	return found;
}

/** The value the API holds, or undefined when the key isn't there. */
export async function storedValue(kind: KeyKind, projectId: string, envId: string, key: string, as?: AuthCredential) {
	const place = { app_id: projectId, env_type_id: envId };
	const [path, data] =
		kind === "secrets" ? ["/api/secret/reveal", { ...place, keys: [key] }] : ["/api/env", place];
	const all = await askApi<{ key: string; value: string }[]>(path as string, { method: "POST", data, as });
	return all.find((item) => item.key === key)?.value;
}
