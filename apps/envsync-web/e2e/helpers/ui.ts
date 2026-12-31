import { expect, type Locator, type Page } from "@playwright/test";

/**
 * React has attached its listeners. The server sends the page before that, and a click then does
 * nothing. A new document, including one opened by saving, drops the flag until React is back.
 */
export function ready(page: Page) {
	return page.locator("html[data-ready]").waitFor();
}

/** Opens a page and waits until it answers to clicks. The server sends it before React is ready. */
export async function visit(page: Page, path: string, title?: string | RegExp) {
	await page.goto(path);
	await ready(page);
	if (title) await expect(heading(page, title)).toBeVisible();
}

export const heading = (page: Page, name: string | RegExp) =>
	page.getByRole("heading", { level: 1, name, exact: typeof name === "string" });

/** The one open dialog. Messages in the corner have the same role, so it goes by class. */
export const dialog = (page: Page) => page.locator(".modal:not([data-ending-style])").last();

export const row = (page: Page, text: string) =>
	page.getByRole("row").filter({ has: page.getByRole("gridcell") }).filter({ hasText: text });

/** Picks from the `…` menu of a row, card or page. */
export async function more(page: Page, name: string, action: string | RegExp) {
	await page.getByRole("button", { name: `More for ${name}`, exact: true }).first().click();
	await page.getByRole("menuitem", { name: action }).click();
}

/** The choices of the open list. One that closed stays in the page, unseen. */
export const options = (page: Page) => page.getByRole("option").filter({ visible: true });

/** Waits for the list to close, so the next one that opens is the only one on screen. */
export async function pickOption(page: Page, option: Locator) {
	await option.click();
	await expect(options(page)).toHaveCount(0);
}

export async function choose(page: Page, label: string, option: string | RegExp, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label, exact: true }).first().click();
	await pickOption(page, page.getByRole("option", { name: option }).filter({ visible: true }).first());
}

/** Presses the dialog's main button and waits for it to close, which only happens when it worked. */
export async function submit(page: Page, name: string | RegExp) {
	const open = dialog(page);
	await open.locator("footer").getByRole("button", { name }).click();
	await expect(open).toBeHidden();
	// Saving can replace the document. The next click has to wait until React is listening again.
	await ready(page);
}

/** Types what a dangerous step asks for, then goes ahead. */
export async function confirmTyped(page: Page, typed: string, action: string) {
	const open = dialog(page);
	const button = open.getByRole("button", { name: action });
	await expect(button).toBeDisabled();
	await open.getByRole("textbox").fill(typed);
	await button.click();
	await expect(open).toBeHidden();
}
