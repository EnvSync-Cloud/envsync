import { Hono, type Context } from "hono";

import {
	discoveryConfigFromEnv,
	loadAuthorizationServerMetadata,
	protectedResourceDocument,
	resourceById,
	resourceForPath,
} from "@/services/mcp/oauth-discovery";

const app = new Hono();

function configError(c: Context) {
	return c.json({ error: "MCP discovery is not configured", code: "OAUTH_DISCOVERY_CONFIG" }, 500);
}

app.get("/.well-known/oauth-protected-resource", c => {
	try {
		const cfg = discoveryConfigFromEnv();
		return c.json(protectedResourceDocument(cfg, resourceById(cfg, "mcp")));
	} catch {
		return configError(c);
	}
});

app.get("/.well-known/oauth-protected-resource/*", c => {
	try {
		const cfg = discoveryConfigFromEnv();
		const marker = "/.well-known/oauth-protected-resource";
		const index = c.req.path.indexOf(marker);
		const suffix = index < 0 ? "/" : c.req.path.slice(index + marker.length) || "/";
		const resource = resourceForPath(cfg, suffix);
		if (!resource) {
			return c.json(
				{ error: "Protected resource metadata was not found", code: "OAUTH_RESOURCE_UNKNOWN" },
				404,
			);
		}
		return c.json(protectedResourceDocument(cfg, resource));
	} catch {
		return configError(c);
	}
});

app.get("/.well-known/oauth-authorization-server", async c => {
	try {
		return c.json(
			await loadAuthorizationServerMetadata("oauth", discoveryConfigFromEnv(), globalThis.fetch),
		);
	} catch {
		return configError(c);
	}
});

app.get("/.well-known/openid-configuration", async c => {
	try {
		return c.json(
			await loadAuthorizationServerMetadata("oidc", discoveryConfigFromEnv(), globalThis.fetch),
		);
	} catch {
		return configError(c);
	}
});

export default app;
