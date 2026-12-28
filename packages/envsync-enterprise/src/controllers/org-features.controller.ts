import type { Context } from "hono";

import { OrgService } from "envsync-api/ports/services";
import { HostedEntitlementService, type HostedGrantPatch } from "envsync-api/ports/services";

export class OrgFeaturesController {
	public static readonly get = async (c: Context) => {
		const orgId = c.req.param("orgId");
		await OrgService.getOrg(orgId);
		return c.json(await HostedEntitlementService.view(orgId));
	};

	public static readonly put = async (c: Context) => {
		const orgId = c.req.param("orgId");
		await OrgService.getOrg(orgId);
		const payload = c.req.valid("json" as never) as HostedGrantPatch & { updated_by?: string };
		const grant = await HostedEntitlementService.save(orgId, {
			plan: payload.plan,
			features: payload.features,
			overlay_features: payload.overlay_features,
			limits: payload.limits,
			controls: payload.controls,
			source: payload.source,
			updatedBy: payload.updated_by?.trim() || "platform",
		});
		return c.json(grant);
	};

	public static readonly remove = async (c: Context) => {
		const orgId = c.req.param("orgId");
		await OrgService.getOrg(orgId);
		const grant = await HostedEntitlementService.save(orgId, {
			plan: "developer",
			features: [],
			overlay_features: [],
			controls: {
				agentic_vault: false,
				agent_chat: false,
				mcp_server: false,
				project_integrations: false,
			},
			source: "support",
			updatedBy: "platform",
		});
		return c.json(grant);
	};
}
