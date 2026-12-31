import { expect, test } from "../../fixtures/test";
import { askApi } from "../../helpers/api";
import { environmentNamed, storedValue } from "../../helpers/app-data";
import { newPerson } from "../../helpers/journey-data";
import { acceptUserInvite } from "../../helpers/landing";
import { mailpit } from "../../helpers/mailpit";
import { uiPaths } from "../../helpers/paths";
import {
	createKey,
	createProject,
	createTeam,
	fillNewKey,
	grantTeamAccess,
	inviteMember,
	setProtected,
	updateKey,
} from "../../helpers/project-flows";
import { compareSnapshots, openRecovery, rollBackToPrevious } from "../../helpers/recovery";
import { dialog, submit, visit } from "../../helpers/ui";

test("someone joins, asks for a protected change, and it is approved", async ({
	page,
	browser,
	credentialFactory,
	makeName,
}) => {
	test.slow();
	const { id: projectId } = await createProject(page, makeName("UI_JOURNEY_PROJECT"));
	await setProtected(page, projectId, "Production");
	const { id: production } = await environmentNamed(projectId, "Production");

	const member = newPerson("e2e-collab", "EnvSync Member");
	await inviteMember(page, member.email, /developer|editor/i);
	const invite = await mailpit.waitForInviteLink(member.email, "user");
	const outside = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	await acceptUserInvite(await outside.newPage(), invite.url, member);
	await outside.close();

	const team = makeName("UI_JOURNEY_TEAM");
	await createTeam(page, team, [member.fullName]);
	await grantTeamAccess(page, projectId, team, "Editor");

	const key = makeName("UI_JOURNEY_VAR");
	const memberContext = await credentialFactory(member.storageKey, member);
	const memberPage = await memberContext.newPage();
	await fillNewKey(memberPage, { kind: "variables", projectId, env: "Production" }, key, "asked for");
	await dialog(memberPage).getByRole("textbox", { name: "Why is this needed?" }).fill("A browser test asks.");
	await submit(memberPage, "Request change");
	await memberContext.close();

	const direct = askApi("/api/env/single", {
		method: "PUT",
		data: { app_id: projectId, env_type_id: production, key, value: "straight in" },
		as: member,
	});
	await expect(direct).rejects.toThrow(/answered 4\d\d/);
	expect(await storedValue("variables", projectId, production, key)).toBeUndefined();

	await visit(page, uiPaths.approvals(projectId), "Approvals");
	await page.getByText(`Add ${key}`).first().click();
	await page.getByRole("article", { name: `Add ${key}` }).getByRole("button", { name: "Approve" }).click();
	await expect.poll(() => storedValue("variables", projectId, production, key)).toBe("asked for");

	const variables = { kind: "variables", projectId, env: "Development" } as const;
	const development = await createKey(page, variables, key, "first");
	await updateKey(page, variables, key, "second");
	await openRecovery(page, projectId, "Development", "variables");
	await compareSnapshots(page);
	await rollBackToPrevious(page, "Development");
	expect(await storedValue("variables", projectId, development, key)).toBe("first");
});
