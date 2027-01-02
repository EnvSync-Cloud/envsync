import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { validator as zValidator } from "hono-openapi/zod";
import { z } from "zod";

import {
	hostedConsentBody,
	hostedLoginBody,
	postHostedOAuth,
	type HostedOAuthProxyOptions,
} from "@/helpers/mcp-oauth-ui";
import { AppError } from "@/libs/errors";
import { config } from "@/utils/env";

/**
 * Browser-facing tail of the hosted MCP OAuth UI.
 * The landing page posts here. This process calls Atrium with the API secret.
 * The authorization code is minted by Atrium and returned only as a redirect URL
 * that Atrium already bound to the client's registered redirect_uri.
 */

const flowSchema = z.string().min(1).max(4096);

const loginSchema = z.object({
	flow: flowSchema,
	username: z.string().min(1).max(320),
	password: z.string().min(1).max(1024),
});

const mfaSchema = z.object({
	flow: flowSchema,
	code: z.string().min(1).max(16),
});

const organizationSchema = z.object({
	flow: flowSchema,
	organization: z.string().max(200).optional(),
	decision: z.enum(["continue", "deny"]).optional(),
});

const consentSchema = z.object({
	flow: flowSchema,
	decision: z.enum(["approve", "deny"]),
	scopes: z.array(z.string().min(1).max(200)).max(64).optional(),
	organization: z.string().max(200).optional(),
});

const socialSchema = z.object({
	flow: flowSchema,
	code: z.string().min(1).max(256),
});

const contextSchema = z.object({
	flow: flowSchema,
});

function proxyOptions(): HostedOAuthProxyOptions {
	return {
		baseUrl: config.ATRIUM_INTERNAL_URL,
		apiSecret: config.ATRIUM_HOSTED_OAUTH_API_SECRET ?? "",
	};
}

async function forward(path: string, body: Record<string, unknown>) {
	try {
		return await postHostedOAuth(proxyOptions(), path, body);
	} catch (error) {
		if (error instanceof AppError) {
			return {
				status: error.statusCode,
				body: { error: error.message, code: error.code },
			};
		}
		throw error;
	}
}

function send(result: { status: number; body: Record<string, unknown> }) {
	return new Response(JSON.stringify(result.body), {
		status: result.status,
		headers: {
			"Content-Type": "application/json",
			"Cache-Control": "no-store",
		},
	});
}

const app = new Hono();

app.post(
	"/mcp-oauth/context",
	describeRoute({
		operationId: "hostedMcpOAuthContext",
		summary: "Load the hosted MCP OAuth login or consent step",
		tags: ["Authentication"],
	}),
	zValidator("json", contextSchema),
	async (c) => {
		const { flow } = c.req.valid("json");
		return send(await forward("context", { flow }));
	},
);

app.post(
	"/mcp-oauth/login",
	describeRoute({
		operationId: "hostedMcpOAuthLogin",
		summary: "Password login for a hosted MCP OAuth flow",
		tags: ["Authentication"],
	}),
	zValidator("json", loginSchema),
	async (c) => {
		const body = c.req.valid("json");
		return send(await forward("login", hostedLoginBody(body)));
	},
);

app.post(
	"/mcp-oauth/mfa",
	describeRoute({
		operationId: "hostedMcpOAuthMfa",
		summary: "TOTP check for a hosted MCP OAuth flow",
		tags: ["Authentication"],
	}),
	zValidator("json", mfaSchema),
	async (c) => {
		const body = c.req.valid("json");
		return send(await forward("mfa", { flow: body.flow, code: body.code }));
	},
);

app.post(
	"/mcp-oauth/organization",
	describeRoute({
		operationId: "hostedMcpOAuthOrganization",
		summary: "Choose the organization for a hosted MCP OAuth flow",
		tags: ["Authentication"],
	}),
	zValidator("json", organizationSchema),
	async (c) => {
		const body = c.req.valid("json");
		return send(
			await forward("organization", {
				flow: body.flow,
				organization: body.organization ?? "",
				decision: body.decision ?? "continue",
			}),
		);
	},
);

app.post(
	"/mcp-oauth/consent",
	describeRoute({
		operationId: "hostedMcpOAuthConsent",
		summary: "Approve or deny a hosted MCP OAuth request",
		tags: ["Authentication"],
	}),
	zValidator("json", consentSchema),
	async (c) => {
		const body = c.req.valid("json");
		return send(await forward("consent", hostedConsentBody(body)));
	},
);

app.post(
	"/mcp-oauth/social",
	describeRoute({
		operationId: "hostedMcpOAuthSocial",
		summary: "Exchange the one-time social code for a hosted MCP OAuth flow",
		tags: ["Authentication"],
	}),
	zValidator("json", socialSchema),
	async (c) => {
		const body = c.req.valid("json");
		return send(await forward("social/exchange", { flow: body.flow, code: body.code }));
	},
);

export default app;
