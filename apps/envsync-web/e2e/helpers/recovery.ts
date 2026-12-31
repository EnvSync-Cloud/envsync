import { expect, type Page } from "@playwright/test";

import type { KeyKind } from "./app-data";
import { uiPaths } from "./paths";
import { choose, options, pickOption, visit } from "./ui";

const snapshots = (page: Page) => page.getByRole("list", { name: "Snapshots" }).getByRole("button");
const DIFFERENCE = /Going back changes|different between the two|the same values/;

export async function openRecovery(page: Page, projectId: string, env: string, kind: KeyKind) {
	await visit(page, uiPaths.recovery(projectId), "Recovery");
	await page.getByRole("radio", { name: kind === "secrets" ? "Secrets" : "Variables" }).click();
	await choose(page, "Environment", env);
	await expect(snapshots(page).first()).toBeVisible();
}

/** Opens an older snapshot, against what runs now and then against another one. */
export async function compareSnapshots(page: Page) {
	expect(await snapshots(page).count()).toBeGreaterThan(1);
	await snapshots(page).nth(1).click();
	const detail = page.locator(".recovery-detail");
	await expect(detail.getByText(DIFFERENCE).first()).toBeVisible();
	const other = detail.getByRole("combobox", { name: "Compare with" });
	await other.click();
	await pickOption(page, options(page).last());
	await expect(detail.getByText(/different between the two|Both moments|Going back changes/).first()).toBeVisible();
	await other.click();
	await pickOption(page, options(page).first());
}

export async function pickTimeRange(page: Page) {
	await page.getByRole("radiogroup", { name: "Time range" }).getByRole("radio", { name: "24h" }).click();
	await expect(snapshots(page).first()).toBeVisible();
}

export async function rollBackToPrevious(page: Page, env: string) {
	await snapshots(page).nth(1).click();
	const hold = page.getByRole("button", { name: `Hold to roll back ${env}` });
	await hold.scrollIntoViewIfNeeded();
	await hold.click({ delay: 1200 });
	await expect(page.getByText(/^Rolled back/).first()).toBeVisible();
}
