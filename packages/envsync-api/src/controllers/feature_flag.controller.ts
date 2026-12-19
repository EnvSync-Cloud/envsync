import type { Context } from "hono";

import { FeatureFlagsService } from "@/services/feature-flags.service";

/**
 * Feature flags are read-only here. Every value comes from the self-hosted
 * Flagsmith service through {@link FeatureFlagsService}; the response never
 * carries key material. The evaluation key is the session org. A query or
 * body org id is not read.
 */

/** http(s) admin links only. Anything else, including userinfo, becomes an empty string. */
export function safeFlagsmithAdminUrl(value: string): string {
	const trimmed = value.trim();
	if (!trimmed) return "";
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
		if (parsed.username || parsed.password) return "";
		return parsed.toString();
	} catch {
		return "";
	}
}

function privateFlagResponse(c: Context) {
	c.header("Cache-Control", "private, no-store");
}

export class FeatureFlagController {
	public static readonly index = async (c: Context) => {
		// Session org only. Query `org_id` and a body org id are ignored.
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");

		const { flags, degraded } = await FeatureFlagsService.getInstance().evaluateFlags({
			orgId: org_id,
			userId: user_id,
		});

		privateFlagResponse(c);
		return c.json({
			flags,
			degraded,
			evaluated_for: { org_id, user_id },
		});
	};
}
