import { expect, test } from "../../fixtures/test";
import { inviteMember } from "../../helpers/project-flows";
import { more, row, submit } from "../../helpers/ui";

test.describe("feature: users and invitations", () => {
	test("invites someone and takes it back", async ({ page, makeName }) => {
		const email = `${makeName("ui-invite").toLowerCase()}@envsync.local`;
		await inviteMember(page, email);
		await more(page, email, "Delete");
		await submit(page, "Delete invitation");
		await expect(row(page, email)).toHaveCount(0);
	});
});
