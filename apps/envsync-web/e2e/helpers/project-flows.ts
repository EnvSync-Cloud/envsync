import { expect, type Page } from "@playwright/test";

import { environmentNamed, type KeyKind, projectNamed, storedValue } from "./app-data";
import { uiPaths } from "./paths";
import { choose, confirmTyped, dialog, more, row, submit, visit } from "./ui";

const pathOf = (kind: KeyKind, projectId: string, envId?: string) => uiPaths[kind](projectId, envId);
const buttonFor = (kind: KeyKind) => (kind === "secrets" ? "Add secret" : "Add variable");

/** With Development, Staging and Production, and with secrets. */
export async function createProject(page: Page, name: string) {
	await visit(page, `${uiPaths.projects}?create=true`);
	const form = dialog(page);
	await form.getByRole("textbox", { name: "Name", exact: true }).fill(name);
	await form.getByRole("textbox", { name: "Description" }).fill("Made by the browser tests.");
	const secrets = form.getByRole("switch", { name: "Secrets" });
	if (!(await secrets.isChecked())) await secrets.click();
	for (const env of ["Staging", "Production"]) {
		const starter = form.locator(".starters").getByRole("button", { name: env });
		if (await starter.isVisible()) await starter.click();
	}
	await submit(page, "Create project");
	await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
	const project = await projectNamed(name);
	expect(project, "the API has the new project").toBeTruthy();
	return { id: project!.id, name };
}

export async function renameProject(page: Page, projectId: string, name: string) {
	await visit(page, uiPaths.projectSettings(projectId), "Settings");
	await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
	await page.getByRole("button", { name: "Save", exact: true }).first().click();
	await expect.poll(async () => (await projectNamed(name))?.id).toBe(projectId);
}

export async function deleteProject(page: Page, projectId: string, name: string) {
	await visit(page, uiPaths.projectSettings(projectId), "Settings");
	await page.getByRole("button", { name: "Delete project" }).click();
	await confirmTyped(page, name, "Delete project");
	await expect(page).toHaveURL(/\/projects$/);
	expect(await projectNamed(name)).toBeUndefined();
}

export async function createEnvironment(page: Page, projectId: string, name: string) {
	await visit(page, uiPaths.environments(projectId), "Environments");
	await page.getByRole("button", { name: "New environment" }).click();
	await dialog(page).getByRole("textbox", { name: "Name" }).fill(name);
	await submit(page, "Create environment");
	await expect(row(page, name)).toBeVisible();
	return environmentNamed(projectId, name);
}

export async function setProtected(page: Page, projectId: string, name: string, on = true) {
	await visit(page, uiPaths.environments(projectId), "Environments");
	await more(page, name, "Edit");
	const toggle = dialog(page).getByRole("switch", { name: "Protected" });
	if ((await toggle.isChecked()) !== on) await toggle.click();
	await submit(page, "Save");
	await expect(row(page, name).getByText("Protected", { exact: true })).toHaveCount(on ? 1 : 0);
	expect((await environmentNamed(projectId, name)).is_protected).toBe(on);
}

export async function deleteEnvironment(page: Page, projectId: string, name: string) {
	await visit(page, uiPaths.environments(projectId), "Environments");
	await more(page, name, "Delete");
	await confirmTyped(page, name, "Delete environment");
	await expect(row(page, name)).toHaveCount(0);
}

type KeyPlace = { kind: KeyKind; projectId: string; env: string };

/** Fills in the dialog, without sending it. */
export async function fillNewKey(page: Page, { kind, projectId, env }: KeyPlace, key: string, value: string) {
	const { id } = await environmentNamed(projectId, env);
	await visit(page, pathOf(kind, projectId, id), kind === "secrets" ? "Secrets" : "Variables");
	await page.getByRole("button", { name: buttonFor(kind) }).first().click();
	const form = dialog(page);
	await form.getByRole("textbox", { name: "Key" }).fill(key);
	await form.getByRole("textbox", { name: "Value" }).fill(value);
	await expect(form.getByRole("checkbox", { name: env })).toBeChecked();
	return id;
}

export async function createKey(page: Page, place: KeyPlace, key: string, value: string) {
	const envId = await fillNewKey(page, place, key, value);
	await submit(page, buttonFor(place.kind));
	await expect(row(page, key)).toBeVisible();
	expect(await storedValue(place.kind, place.projectId, envId, key)).toBe(value);
	return envId;
}

export async function updateKey(page: Page, place: KeyPlace, key: string, value: string) {
	const { id } = await environmentNamed(place.projectId, place.env);
	await visit(page, pathOf(place.kind, place.projectId, id));
	await more(page, key, "Edit value");
	const field = page.getByRole("textbox", { name: `Value in ${place.env}` });
	await field.fill(value);
	await page.locator("form.edit").getByRole("button", { name: "Save" }).click();
	await expect(field).toBeHidden();
	expect(await storedValue(place.kind, place.projectId, id, key)).toBe(value);
}

export async function deleteKey(page: Page, place: KeyPlace, key: string) {
	const { id } = await environmentNamed(place.projectId, place.env);
	await visit(page, pathOf(place.kind, place.projectId, id));
	await more(page, key, "Delete");
	await expect(page.getByText(`${key} deleted from ${place.env}`)).toBeVisible();
	await expect(row(page, key)).toHaveCount(0);
	expect(await storedValue(place.kind, place.projectId, id, key)).toBeUndefined();
}

export async function createTeam(page: Page, name: string, members: string[] = []) {
	await visit(page, uiPaths.teams, "Teams");
	await page.getByRole("button", { name: "New team" }).first().click();
	const form = dialog(page);
	await form.getByRole("textbox", { name: "Name", exact: true }).fill(name);
	await form.getByRole("textbox", { name: "Description" }).fill("Made by the browser tests.");
	for (const member of members) await form.getByRole("checkbox", { name: member }).click();
	await submit(page, "Create team");
	await expect(row(page, name)).toBeVisible();
}

export async function grantTeamAccess(page: Page, projectId: string, team: string, level: "Viewer" | "Editor" | "Admin") {
	await visit(page, uiPaths.projectAccess(projectId), "Access");
	await page.getByRole("button", { name: "Grant access" }).first().click();
	const form = dialog(page);
	await form.getByRole("radio", { name: "A team" }).click();
	await choose(page, "Team", team, form);
	await choose(page, "Access", level, form);
	await submit(page, "Grant access");
	await expect(row(page, team)).toBeVisible();
}

/** Returns the invited address. The invitation then waits in its list. */
export async function inviteMember(page: Page, email: string, role?: RegExp) {
	await visit(page, `${uiPaths.users}?create=true`);
	const form = dialog(page);
	await form.getByRole("textbox", { name: "Email" }).fill(email);
	if (role) await choose(page, "Role", role, form);
	await submit(page, "Send invitation");
	await expect(row(page, email)).toBeVisible();
}
