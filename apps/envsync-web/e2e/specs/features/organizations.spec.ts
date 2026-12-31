import { expect, test } from "../../fixtures/test";
import { getUiHarnessConfig } from "../../helpers/config";
import { uiPaths } from "../../helpers/paths";
import { dialog, heading, ready, row, submit, visit } from "../../helpers/ui";

type Page = import("@playwright/test").Page;

/**
 * The path `/projects` redirects to the organization the session is in.
 * Following that redirect opens the address, and the server moves the session
 * there. The tab announces the move once, so a read that follows the redirect
 * puts the session back and the tab never reloads again.
 */
async function sessionProjectsPath(page: Page) {
	const { baseUrl } = getUiHarnessConfig();
	const answer = await page.context().request.get(`${baseUrl}/projects`, { maxRedirects: 0 });
	const location = answer.headers()["location"];
	if (!location || answer.status() < 300 || answer.status() >= 400) return "";
	return new URL(location, baseUrl).pathname;
}

/**
 * Catch-up reloads the tab from the focus handler. Waiting on the evaluate
 * that dispatched the event is torn down by that navigation.
 */
async function focusTab(page: Page) {
	await page.bringToFront();
	const landed = page
		.waitForEvent("framenavigated", { timeout: 2_000 })
		.then(() => page.waitForLoadState("domcontentloaded", { timeout: 5_000 }))
		.catch(() => undefined);
	try {
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (!message.includes("Execution context was destroyed")) throw error;
	}
	await landed;
}

test.describe("organization addresses", () => {
	test("old links move to the address with the organization in front", async ({ page }) => {
		await visit(page, `${uiPaths.users}?create=true`);
		await expect(dialog(page)).toBeVisible();
		await expect(page).toHaveURL(/\/[^/]+\/settings\/users(\?|$)/);
		const [, slug] = new URL(page.url()).pathname.split("/");
		await page.keyboard.press("Escape");
		const link = page.getByRole("navigation").getByRole("link", { name: "Teams", exact: true });
		await expect(link).toHaveAttribute("href", `/${slug}${uiPaths.teams}`);
	});

	test("an organization someone isn't in looks like one that doesn't exist", async ({ page }) => {
		// The dashboard is drawn in the browser, so this document is not a 404.
		// The missing organization shows up once that page has signed its calls.
		await page.goto(`/not-an-organization${uiPaths.projects}`);
		await ready(page);
		await expect(page.getByText("There's nothing at this address").first()).toBeVisible();
		await page.getByRole("button", { name: "Go to projects" }).click();
		await expect(heading(page, "Projects")).toBeVisible();
	});
});

test.describe("organization switcher", () => {
	// Which organization is open belongs to a session. The admin's does, not the owner's: a new
	// organization becomes the one a fresh session opens, and the other tests read the owner.
	test("shows the current organization, and creates one only on hosted", async ({ credentialFactory, makeName }) => {
		const context = await credentialFactory("organizations", getUiHarnessConfig().roleCredentials.admin);
		const page = await context.newPage();
		await visit(page, uiPaths.projects, "Projects");
		const menu = page.getByRole("button", { name: /, organization menu$/ });
		const first = (await menu.getAttribute("aria-label"))!.replace(/, organization menu$/, "");
		const firstPage = page.url();
		await menu.click();
		await expect(page.getByRole("menuitemcheckbox", { name: first, exact: true })).toBeVisible();

		const create = page.getByRole("menuitem", { name: "Create organization" });
		if (await create.isVisible()) {
			const second = makeName("Org");
			await create.click();
			await dialog(page).getByRole("textbox", { name: "Name" }).fill(second);
			await submit(page, "Create organization");
			await expect(menu).toHaveAccessibleName(`${second}, organization menu`);
			const secondPage = page.url();
			expect(secondPage).not.toBe(firstPage);

			await menu.click();
			await page.getByRole("menuitemcheckbox", { name: `Switch to ${first}`, exact: true }).click();
			await expect(menu).toHaveAccessibleName(`${first}, organization menu`);
			await expect(page).toHaveURL(firstPage);

			// The address alone is enough, and Back leads to the organization it was in.
			await visit(page, secondPage, "Projects");
			await expect(menu).toHaveAccessibleName(`${second}, organization menu`);
			await page.goBack();
			await ready(page);
			await expect(menu).toHaveAccessibleName(`${first}, organization menu`);

			// Another tab moved the session. This tab takes it back when it is focused
			// and it has heard which organization that was. Headless keeps every tab
			// visible, so the focus event is what runs that catch-up.
			const other = await context.newPage();
			await visit(other, secondPage, "Projects");
			await expect.poll(() => sessionProjectsPath(page)).toBe(new URL(secondPage).pathname);
			await expect.poll(async () => {
				await focusTab(page);
				return sessionProjectsPath(page);
			}).toBe(new URL(firstPage).pathname);
			await other.close();

			// A page further in reads its data from the organization in its own address.
			const [, firstSlug] = new URL(firstPage).pathname.split("/");
			const [, secondSlug] = new URL(secondPage).pathname.split("/");
			await visit(page, `/${secondSlug}${uiPaths.users}`, "Users");
			await expect(row(page, "@")).toHaveCount(1);
			await visit(page, `/${firstSlug}${uiPaths.users}`, "Users");
			await expect(row(page, "@").nth(1)).toBeVisible();

			await visit(page, `/${secondSlug}${uiPaths.organization}`, "Organization");
			const slug = `${secondSlug}-new`;
			await page.getByRole("button", { name: "Change the slug" }).click();
			await dialog(page).getByRole("textbox", { name: "Slug" }).fill("projects");
			await dialog(page).locator("footer").getByRole("button", { name: "Change" }).click();
			await expect(dialog(page).getByText("EnvSync uses this one for a page")).toBeVisible();
			await dialog(page).getByRole("textbox", { name: "Slug" }).fill(slug);
			await dialog(page).locator("footer").getByRole("button", { name: "Change" }).click();
			await expect(page).toHaveURL(new RegExp(`/${slug}${uiPaths.organization}$`));
			await page.goto(secondPage);
			await ready(page);
			await expect(page.getByText("There's nothing at this address").first()).toBeVisible();

			// New sessions open in the organization used last, and the other tests expect this one.
			await visit(page, firstPage, "Projects");
		}
		await context.close();
	});
});
