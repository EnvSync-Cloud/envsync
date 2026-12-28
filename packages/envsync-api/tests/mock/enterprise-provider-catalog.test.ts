import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
	enterpriseProviders,
	EnterpriseProviderService,
	type EnterpriseProvider,
} from "envsync-enterprise/services/enterprise-provider.service.ts";

import { cleanupDB, seedOrg } from "../helpers/db";
import { resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

const UI_AUTH_CONFIG: Record<EnterpriseProvider, Record<string, string>> = {
	github: { owner: "envsync-cloud", token_secret_ref: "github-token" },
	gitlab: { group_path: "platform/team", token_secret_ref: "gitlab-token" },
	"aws-ssm": { region: "us-east-1", credential_secret_ref: "aws-ssm-credentials" },
	vercel: { token_secret_ref: "vercel-token" },
	"google-secret-manager": { project_id: "demo", service_account_secret_ref: "gcp-sa" },
	"azure-key-vault": {
		tenant_id: "tenant",
		client_id: "client",
		client_secret_secret_ref: "azure-client-secret",
	},
	"aws-secrets-manager": {
		region: "us-east-1",
		access_key_id: "AKIAEXAMPLE",
		secret_access_key_secret_ref: "aws-secret-key",
	},
	"cloudflare-workers": { api_token_secret_ref: "cf-token", account_id: "account" },
	circleci: { api_token_secret_ref: "circleci-token" },
	jenkins: { jenkins_url: "https://jenkins.example.com", api_token_secret_ref: "jenkins-token" },
	"azure-devops": { org_url: "https://dev.azure.com/org", pat_secret_ref: "azure-pat" },
	bitbucket: { workspace: "acme", app_password_secret_ref: "bitbucket-password" },
	travisci: { api_token_secret_ref: "travis-token" },
	netlify: { api_token_secret_ref: "netlify-token" },
	railway: { api_token_secret_ref: "railway-token" },
	"fly-io": { api_token_secret_ref: "fly-token" },
	render: { api_key_secret_ref: "render-key" },
	supabase: { access_token_secret_ref: "supabase-token" },
	"digitalocean-app-platform": { api_token_secret_ref: "do-token" },
	"azure-app-service": {
		tenant_id: "tenant",
		client_id: "client",
		client_secret_secret_ref: "azure-client-secret",
	},
	codefresh: { api_token_secret_ref: "codefresh-token" },
	"deno-deploy": { token_secret_ref: "deno-token" },
	harness: { api_key_secret_ref: "harness-key" },
	"hasura-cloud": { api_token_secret_ref: "hasura-token" },
	heroku: { api_key_secret_ref: "heroku-key" },
	"laravel-forge": { api_token_secret_ref: "forge-token" },
	qovery: { token_secret_ref: "qovery-token" },
	"terraform-cloud": { token_secret_ref: "tfc-token" },
};

let token: string;

beforeEach(async () => {
	await cleanupDB();
	resetFGA();
	const seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
		have_billing_options: true,
		have_webhook_access: true,
	});
	token = seed.masterUser.token;
});

afterEach(() => {
	resetFGA();
});

describe("enterprise provider catalog", () => {
	test("every provider has a target descriptor and accepts dashboard auth keys", () => {
		expect(enterpriseProviders).toHaveLength(28);
		expect(Object.keys(UI_AUTH_CONFIG).sort()).toEqual([...enterpriseProviders].sort());
		for (const provider of enterpriseProviders) {
			const descriptor = EnterpriseProviderService.buildTargetDescriptor({
				provider_type: provider,
				target_identifier: "target",
				branch_ref: "main",
				path_prefix: "/envsync",
			});
			expect(descriptor).toBeTruthy();
			expect(typeof descriptor.scope).toBe("string");
			expect(String(descriptor.scope).length).toBeGreaterThan(0);

			EnterpriseProviderService.validateProviderConnection({
				provider_type: provider,
				status: "active",
				auth_config: UI_AUTH_CONFIG[provider],
			});

			EnterpriseProviderService.validateMapping({
				provider_type: provider,
				target_identifier: "target",
				branch_ref: "main",
				path_prefix: "/envsync",
			});
		}
	});

	test("lists every registry id and accepts connections beyond the original five", async () => {
		const listed = await testRequest("/api/enterprise/providers", {
			surface: "management",
			token,
		});
		expect(listed.status).toBe(200);
		const body = await listed.json<{ providers: Array<{ id: string; name: string }> }>();
		expect(body.providers.map(provider => provider.id).sort()).toEqual([...enterpriseProviders].sort());

		const previouslyRejected = ["netlify", "harness", "qovery", "terraform-cloud"] as const;
		for (const provider_type of previouslyRejected) {
			const created = await testRequest("/api/enterprise/provider-connections", {
				method: "POST",
				surface: "management",
				token,
				body: {
					provider_type,
					name: `${provider_type} connection`,
					status: "inactive",
				},
			});
			expect(created.status).toBe(201);
			const connection = await created.json<{ provider_type: string; status: string }>();
			expect(connection.provider_type).toBe(provider_type);
			expect(connection.status).toBe("inactive");
		}

		const unknown = await testRequest("/api/enterprise/provider-connections", {
			method: "POST",
			surface: "management",
			token,
			body: {
				provider_type: "doppler",
				name: "should fail",
				status: "inactive",
			},
		});
		expect(unknown.status).toBe(400);
	});
});
