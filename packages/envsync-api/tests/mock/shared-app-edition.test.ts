import { afterEach, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const originalConfig = {
	ENVSYNC_EDITION: config.ENVSYNC_EDITION,
	ENVSYNC_DEPLOYMENT_MODE: config.ENVSYNC_DEPLOYMENT_MODE,
};

afterEach(() => {
	Object.assign(config, originalConfig);
	EditionPolicyService.clearTestOverrides();
});

test("a temporary OSS switch does not unmount the shared app", async () => {
	Object.assign(config, {
		ENVSYNC_EDITION: "oss",
		ENVSYNC_DEPLOYMENT_MODE: "selfhosted",
	});
	EditionPolicyService.setTestOverrides({ edition: "oss", deployment_mode: "selfhosted" });

	const providers = await testRequest("/api/v1/manage/enterprise/providers");
	expect(providers.status).toBe(401);
	expect(await providers.json()).toMatchObject({ code: "AUTH_MISSING" });

	const preflight = await testRequest("/obs/v1/traces", {
		method: "OPTIONS",
		headers: {
			origin: "https://envsync.cloud",
			"access-control-request-method": "POST",
		},
	});
	expect(preflight.status).toBe(204);
	expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("https://envsync.cloud");
});
