import { afterEach, expect, spyOn, test } from "bun:test";

import { SSMClient } from "@aws-sdk/client-ssm";
import sodium from "libsodium-wrappers";

import { EnterpriseIntegrationService, EnterpriseProviderSyncService, type EnterpriseSyncContext } from "envsync-enterprise";
import { enterpriseProviders } from "envsync-enterprise/services/enterprise-provider.service.ts";

const GITHUB_TOKEN = "fixture-github-token-value";
const GITLAB_TOKEN = "fixture-gitlab-token-value";
const CIRCLE_TOKEN = "fixture-circle-token-value";
const JENKINS_TOKEN = "fixture-jenkins-token-value";
const TRAVIS_TOKEN = "fixture-travis-token-value";
const NETLIFY_TOKEN = "fixture-netlify-token-value";
const RAILWAY_TOKEN = "fixture-railway-token-value";
const FLY_TOKEN = "fixture-fly-token-value";
const SUPABASE_TOKEN = "fixture-supabase-token-value";
const DIGITALOCEAN_TOKEN = "fixture-digitalocean-token-value";
const CLOUDFLARE_TOKEN = "fixture-cloudflare-token-value";
const CODEFRESH_TOKEN = "fixture-codefresh-token-value";
const DENO_TOKEN = "fixture-deno-token-value";
const HASURA_TOKEN = "fixture-hasura-token-value";
const FORGE_TOKEN = "fixture-forge-token-value";
const QOVERY_TOKEN = "fixture-qovery-token-value";
const TERRAFORM_TOKEN = "fixture-terraform-token-value";
const RENDER_KEY = "fixture-render-key-value";
const HARNESS_KEY = "fixture-harness-key-value";
const HEROKU_KEY = "fixture-heroku-key-value";
const APP_PASSWORD = "fixture-app-password-value";
const CLIENT_SECRET = "fixture-client-secret-value";
const ACCESS_TOKEN = "fixture-access-token-value";
const PAT = "fixture-azure-pat-value";
const SSM_SECRET = "fixture-ssm-secret-value";
const SESSION_TOKEN = "fixture-session-token-value";
const ACCESS_KEY_ID = "fixture-access-key-id";

const SECRETS = [
	GITHUB_TOKEN,
	GITLAB_TOKEN,
	CIRCLE_TOKEN,
	JENKINS_TOKEN,
	TRAVIS_TOKEN,
	NETLIFY_TOKEN,
	RAILWAY_TOKEN,
	FLY_TOKEN,
	SUPABASE_TOKEN,
	DIGITALOCEAN_TOKEN,
	CLOUDFLARE_TOKEN,
	CODEFRESH_TOKEN,
	DENO_TOKEN,
	HASURA_TOKEN,
	FORGE_TOKEN,
	QOVERY_TOKEN,
	TERRAFORM_TOKEN,
	RENDER_KEY,
	HARNESS_KEY,
	HEROKU_KEY,
	APP_PASSWORD,
	CLIENT_SECRET,
	ACCESS_TOKEN,
	PAT,
	SSM_SECRET,
	SESSION_TOKEN,
];

function expectNoSecrets(rendered: string, extras: string[] = []) {
	for (const secret of [...SECRETS, ...extras]) {
		expect(rendered).not.toContain(secret);
	}
}

const restores: Array<() => void> = [];
afterEach(() => {
	for (const restore of restores.splice(0)) restore();
});

function json(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubFetch(handler: (url: string, init: RequestInit) => Response) {
	const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => handler(String(input), init ?? {}));
	restores.push(() => fetch.mockRestore());
	return fetch;
}

function context(
	provider: string,
	auth_config: Record<string, unknown>,
	options: {
		target?: string;
		binding?: Record<string, unknown>;
		mapping?: Partial<EnterpriseSyncContext["mapping"]>;
		items?: EnterpriseSyncContext["items"];
	} = {},
): EnterpriseSyncContext {
	return {
		org_id: "fixture-org",
		app_id: "fixture-app",
		env_type_id: "fixture-env-type",
		provider_type: provider as EnterpriseSyncContext["provider_type"],
		connection: {
			id: "fixture-connection",
			name: "Fixture Connection",
			provider_type: provider as EnterpriseSyncContext["connection"]["provider_type"],
			auth_config,
			metadata: {},
		},
		binding: { id: "fixture-binding", metadata: options.binding ?? {} },
		mapping: {
			id: "fixture-mapping",
			target_identifier: options.target ?? "fixture-target",
			branch_ref: null,
			path_prefix: null,
			metadata: {},
			...options.mapping,
		},
		items: options.items ?? [{ key: "APP_URL", value: "example-value", kind: "env" }],
	};
}

async function captureFailure(input: EnterpriseSyncContext) {
	try {
		await EnterpriseProviderSyncService.sync(input);
	} catch (error) {
		return error as Error & { code?: string };
	}
	throw new Error("expected the sync to fail");
}

let serviceAccountCache: Promise<string> | null = null;
function serviceAccountJson(): Promise<string> {
	serviceAccountCache ??= (async () => {
		const pair = await crypto.subtle.generateKey(
			{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
			true,
			["sign", "verify"],
		);
		const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
		const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64")}\n-----END PRIVATE KEY-----`;
		return JSON.stringify({
			client_email: "sync-fixture@fixture-project.iam.gserviceaccount.com",
			private_key: pem,
			token_uri: "https://oauth2.googleapis.com/token",
		});
	})();
	return serviceAccountCache;
}

const providerDispatch: Record<string, string> = {
	github: "syncGithub",
	gitlab: "syncGitlab",
	"aws-ssm": "syncAwsSsm",
	vercel: "syncVercel",
	"google-secret-manager": "syncGoogleSecretManager",
	"azure-key-vault": "syncAzureKeyVault",
	"aws-secrets-manager": "syncAwsSecretsManager",
	"cloudflare-workers": "syncCloudflareWorkers",
	circleci: "syncCircleCI",
	jenkins: "syncJenkins",
	"azure-devops": "syncAzureDevOps",
	bitbucket: "syncBitbucket",
	travisci: "syncTravisCI",
	netlify: "syncNetlify",
	railway: "syncRailway",
	"fly-io": "syncFlyio",
	render: "syncRender",
	supabase: "syncSupabase",
	"digitalocean-app-platform": "syncDigitalOcean",
	"azure-app-service": "syncAzureAppService",
	codefresh: "syncCodefresh",
	"deno-deploy": "syncDenoDeploy",
	harness: "syncHarness",
	"hasura-cloud": "syncHasuraCloud",
	heroku: "syncHeroku",
	"laravel-forge": "syncLaravelForge",
	qovery: "syncQovery",
	"terraform-cloud": "syncTerraformCloud",
};

test("sync dispatches every provider id once", async () => {
	expect(Object.keys(providerDispatch).sort()).toEqual([...enterpriseProviders].sort());
	const fetch = stubFetch(() => json({}));
	const service = EnterpriseProviderSyncService as unknown as Record<string, () => Promise<unknown>>;
	const spies = new Map<string, { mockClear(): void; mockRestore(): void }>();
	for (const [provider, method] of Object.entries(providerDispatch)) {
		const spy = spyOn(service, method).mockResolvedValue({ written_count: 0, target: {} });
		restores.push(() => spy.mockRestore());
		spies.set(provider, spy);
	}

	for (const provider of enterpriseProviders) {
		for (const spy of spies.values()) spy.mockClear();
		await EnterpriseProviderSyncService.sync(context(provider, {}));
		expect(spies.get(provider)).toHaveBeenCalledTimes(1);
		for (const [other, spy] of spies) {
			if (other !== provider) expect(spy).not.toHaveBeenCalled();
		}
	}
	expect(fetch).not.toHaveBeenCalled();
});

test("an unknown provider performs no fetch", async () => {
	const fetch = stubFetch(() => json({}));
	const failure = await captureFailure(context("not-a-real-provider", {}));
	expect(failure.code).toBe("ENTERPRISE_PROVIDER_UNSUPPORTED");
	expectNoSecrets(`${failure.message} ${String(failure)}`);
	expect(fetch).not.toHaveBeenCalled();
});

test("github sync redacts the token", async () => {
	await sodium.ready;
	const keypair = sodium.crypto_box_keypair();
	const publicKey = sodium.to_base64(keypair.publicKey, sodium.base64_variants.ORIGINAL);
	const readSecret = spyOn(EnterpriseIntegrationService, "readOrgSecretValue").mockResolvedValue(GITHUB_TOKEN);
	restores.push(() => readSecret.mockRestore());
	const fetch = stubFetch(url =>
		url.includes("/actions/secrets/public-key")
			? json({ key: publicKey, key_id: "fixture-key-id" })
			: json({}),
	);

	const input = context("github", { token_secret_ref: "github-token-ref" }, { target: "envsync-cloud/envsync" });
	const result = await EnterpriseProviderSyncService.sync(input);

	expect(result).toEqual({
		written_count: 1,
		target: { repository: "envsync-cloud/envsync", ref: null, scope: "repo_secret" },
	});
	expect(readSecret).toHaveBeenCalledWith("fixture-org", "github-token-ref");
	expectNoSecrets(JSON.stringify(result));

	const put = fetch.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT");
	const putHeaders = (put?.[1] as RequestInit | undefined)?.headers as Record<string, string>;
	expect(putHeaders.Authorization).toBe(`Bearer ${GITHUB_TOKEN}`);
	fetch.mockRestore();

	const failing = stubFetch(() => json({ message: "Bad credentials" }, 401));
	const failure = await captureFailure(context("github", { token: GITHUB_TOKEN }, { target: "envsync-cloud/envsync" }));
	expect(failure.code).toBe("ENTERPRISE_PROVIDER_SYNC_FAILED");
	expect(failure.message).toBe("Provider request failed: Bad credentials");
	expectNoSecrets(`${failure.message} ${String(failure)}`);
	expect(failing).toHaveBeenCalled();
});

test("gitlab sync redacts the token", async () => {
	const fetch = stubFetch(() => json({}));
	const input = context("gitlab", { token: GITLAB_TOKEN }, { target: "group/project" });
	const result = await EnterpriseProviderSyncService.sync(input);

	expect(result).toEqual({
		written_count: 1,
		target: { project: "group/project", environment_scope: "*" },
	});
	expectNoSecrets(JSON.stringify(result));
	const update = fetch.mock.calls[0];
	expect(String(update[0])).toBe("https://gitlab.com/api/v4/projects/group%2Fproject/variables/APP_URL");
	expect(((update[1] as RequestInit).headers as Record<string, string>)["PRIVATE-TOKEN"]).toBe(GITLAB_TOKEN);
	fetch.mockRestore();

	const fallback = stubFetch((url, init) => (init.method === "PUT" ? json({}, 404) : json({})));
	await EnterpriseProviderSyncService.sync(input);
	expect(fallback.mock.calls.map(([url, init]) => [(init as RequestInit).method, String(url)])).toEqual([
		["PUT", "https://gitlab.com/api/v4/projects/group%2Fproject/variables/APP_URL"],
		["POST", "https://gitlab.com/api/v4/projects/group%2Fproject/variables"],
	]);
	fallback.mockRestore();

	const failing = stubFetch(() => json({ message: "upstream exploded" }, 500));
	const failure = await captureFailure(input);
	expect(failure.code).toBe("ENTERPRISE_PROVIDER_SYNC_FAILED");
	expect(failure.message).toBe("Provider request failed: upstream exploded");
	expectNoSecrets(`${failure.message} ${String(failure)}`);
});

test("provider failure redacts credentials", async () => {
	const githubFetch = stubFetch(() => json({ message: "Bad credentials" }, 401));
	const githubFailure = await captureFailure(
		context("github", { token: GITHUB_TOKEN }, { target: "envsync-cloud/envsync" }),
	);
	expect(githubFailure.code).toBe("ENTERPRISE_PROVIDER_SYNC_FAILED");
	expect(githubFailure.message).toBe("Provider request failed: Bad credentials");
	expectNoSecrets(`${githubFailure.message} ${String(githubFailure)}`);
	expect(githubFetch).toHaveBeenCalled();
	const githubUrl = String(githubFetch.mock.calls[0]?.[0]);
	expect(githubUrl).toContain("https://api.github.com/");
	expect(githubUrl).not.toContain(GITHUB_TOKEN);
	githubFetch.mockRestore();

	const serviceAccount = await serviceAccountJson();
	const credentials = JSON.parse(serviceAccount) as { private_key: string };
	const googleFetch = stubFetch((url, init) => {
		if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: ACCESS_TOKEN });
		if (init.method === "POST" && url.includes(":addVersion")) return json({ message: "Permission denied on resource" }, 403);
		return json({});
	});
	const googleFailure = await captureFailure(
		context("google-secret-manager", { service_account_json: serviceAccount }, { target: "fixture-project" }),
	);
	expect(googleFailure.code).toBe("ENTERPRISE_PROVIDER_SYNC_FAILED");
	expectNoSecrets(`${googleFailure.message} ${String(googleFailure)}`, [credentials.private_key]);
	expect(googleFailure.message).not.toContain("BEGIN PRIVATE KEY");
	googleFetch.mockRestore();

	const azureFetch = stubFetch((url, init) => {
		if (new URL(url).host === "login.microsoftonline.com") return json({ access_token: ACCESS_TOKEN });
		if (init.method === "PUT") return json({ message: "Insufficient privileges" }, 403);
		return json({});
	});
	const azureFailure = await captureFailure(
		context("azure-key-vault", { tenant_id: "fixture-tenant", client_id: "fixture-client", client_secret: CLIENT_SECRET }, { target: "https://fixture-vault.vault.azure.net" }),
	);
	expect(azureFailure.code).toBe("ENTERPRISE_PROVIDER_SYNC_FAILED");
	expectNoSecrets(`${azureFailure.message} ${String(azureFailure)}`);
	azureFetch.mockRestore();
});

test("github target must be owner/repo", async () => {
	const fetch = stubFetch(() => json({}));
	const failure = await captureFailure(context("github", { token: GITHUB_TOKEN }, { target: "not-a-repo" }));
	expect(failure.code).toBe("ENTERPRISE_GITHUB_TARGET_INVALID");
	expectNoSecrets(`${failure.message} ${String(failure)}`);
	expect(fetch).not.toHaveBeenCalled();
});

test("google secret manager sync writes a secret version", async () => {
	const serviceAccount = await serviceAccountJson();
	const credentials = JSON.parse(serviceAccount) as { private_key: string };
	const fetch = stubFetch((url, init) => {
		if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: ACCESS_TOKEN });
		if (init.method === "POST" && url.includes(":addVersion")) return json({});
		return json({}, 201);
	});

	const result = await EnterpriseProviderSyncService.sync(
		context("google-secret-manager", { service_account_json: serviceAccount }, { target: "fixture-project" }),
	);
	expect(result).toEqual({ written_count: 1, target: { project: "fixture-project", secret_prefix: null } });
	expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
		"https://oauth2.googleapis.com/token",
		"https://secretmanager.googleapis.com/v1/projects/fixture-project/secrets?secretId=APP_URL",
		"https://secretmanager.googleapis.com/v1/projects/fixture-project/secrets/APP_URL:addVersion",
	]);
	expectNoSecrets(JSON.stringify(result), [credentials.private_key]);
});

test("aws ssm sync writes one parameter", async () => {
	const send = spyOn(SSMClient.prototype, "send").mockResolvedValue({});
	restores.push(() => send.mockRestore());
	const input = context(
		"aws-ssm",
		{ region: "us-east-1", access_key_id: ACCESS_KEY_ID, secret_access_key: SSM_SECRET, session_token: SESSION_TOKEN },
		{ target: "prod", mapping: { path_prefix: "/app" } },
	);

	const result = await EnterpriseProviderSyncService.sync(input);
	expect(result).toEqual({ written_count: 1, target: { path_prefix: "/app", target: "prod", region: "us-east-1" } });
	expect(send).toHaveBeenCalledTimes(1);
	const command = (send.mock.calls[0] as unknown[])[0] as { input: Record<string, unknown> };
	expect(command.input).toMatchObject({ Name: "/app/prod/APP_URL", Value: "example-value", Type: "SecureString", Overwrite: true });
	expectNoSecrets(JSON.stringify(result));
});

test("aws secrets manager sync writes one parameter", async () => {
	const send = spyOn(SSMClient.prototype, "send").mockResolvedValue({});
	restores.push(() => send.mockRestore());
	const input = context("aws-secrets-manager", { access_key_id: ACCESS_KEY_ID, secret_access_key: SSM_SECRET }, { target: "team/app" });

	const result = await EnterpriseProviderSyncService.sync(input);
	expect(result).toEqual({ written_count: 1, target: { path: "team/app", region: "us-east-1" } });
	expect(send).toHaveBeenCalledTimes(1);
	const command = (send.mock.calls[0] as unknown[])[0] as { input: Record<string, unknown> };
	expect(command.input).toMatchObject({ Name: "team/app/APP_URL", Value: "example-value", Type: "String", Overwrite: true });
	expectNoSecrets(JSON.stringify(result));
});

type ProviderCase = {
	name: string;
	provider: string;
	auth: Record<string, unknown>;
	target?: string;
	binding?: Record<string, unknown>;
	mapping?: Partial<EnterpriseSyncContext["mapping"]>;
	respond: (url: string, init: RequestInit) => Response;
	calls: Array<[string, string]>;
	result: Record<string, unknown>;
};

const providerCases: ProviderCase[] = [
	{
		name: "vercel",
		provider: "vercel",
		auth: { token: "fixture-vercel-token-value" },
		respond: () => json({}),
		calls: [["POST", "https://api.vercel.com/v10/projects/fixture-target/env?upsert=true"]],
		result: { written_count: 1, target: { project: "fixture-target", targets: ["preview"], gitBranch: null } },
	},
	{
		name: "vercel with explicit targets and base url",
		provider: "vercel",
		auth: { token: "fixture-vercel-token-value", base_url: "https://api.vercel.example.test" },
		mapping: {
			branch_ref: "production",
			metadata: { targets: ["production", "preview"], customEnvironmentIds: ["ce-1"], comment: "synced" },
		},
		respond: () => json({}),
		calls: [["POST", "https://api.vercel.example.test/v10/projects/fixture-target/env?upsert=true"]],
		result: { written_count: 1, target: { project: "fixture-target", targets: ["production", "preview"], gitBranch: "production" } },
	},
	{
		name: "circleci with a context",
		provider: "circleci",
		auth: { api_token: CIRCLE_TOKEN },
		mapping: { metadata: { context_id: "ctx-1" } },
		respond: () => json({}),
		calls: [["PUT", "https://circleci.com/api/v2/context/ctx-1/environment-variable/APP_URL"]],
		result: { written_count: 1, target: { project: "fixture-target", context: "ctx-1" } },
	},
	{
		name: "circleci with a project slug",
		provider: "circleci",
		auth: { api_token: CIRCLE_TOKEN },
		respond: () => json({}),
		calls: [["POST", "https://circleci.com/api/v2/project/fixture-target/envvar"]],
		result: { written_count: 1, target: { project: "fixture-target", context: null } },
	},
	{
		name: "jenkins",
		provider: "jenkins",
		auth: { api_token: JENKINS_TOKEN, jenkins_url: "https://jenkins.fixture.test" },
		target: "_",
		respond: () => json({}, 409),
		calls: [["POST", "https://jenkins.fixture.test/credentials/store/_/domain/_/createCredentials"]],
		result: { written_count: 1, target: { store: "_", prefix: "" } },
	},
	{
		name: "azure devops variable group",
		provider: "azure-devops",
		auth: { pat: PAT, org_url: "https://dev.azure.com/fixture" },
		binding: { variable_group_id: "42", project: "proj" },
		respond: (url, init) => (init.method === "GET" ? json({ variables: { OLD: { value: "x", isSecret: false } } }) : json({})),
		calls: [
			["GET", "https://dev.azure.com/fixture/proj/_apis/distributedtask/variablegroups/42?api-version=7.1-preview.2"],
			["PUT", "https://dev.azure.com/fixture/proj/_apis/distributedtask/variablegroups/42?api-version=7.1-preview.2"],
		],
		result: { written_count: 1, target: { group_id: "42", project: "proj" } },
	},
	{
		name: "bitbucket",
		provider: "bitbucket",
		auth: { app_password: APP_PASSWORD, workspace: "fixture-workspace" },
		target: "repo-1",
		respond: () => json({}),
		calls: [["POST", "https://api.bitbucket.org/2.0/repositories/fixture-workspace/repo-1/deployments_config/environments/production/variables"]],
		result: { written_count: 1, target: { workspace: "fixture-workspace", repo: "repo-1", environment: "production" } },
	},
	{
		name: "travis ci",
		provider: "travisci",
		auth: { api_token: TRAVIS_TOKEN },
		target: "12345",
		respond: () => json({}),
		calls: [["POST", "https://api.travis-ci.com/repo/12345/env_vars"]],
		result: { written_count: 1, target: { repo: "12345" } },
	},
	{
		name: "netlify",
		provider: "netlify",
		auth: { api_token: NETLIFY_TOKEN },
		target: "site-1",
		respond: () => json({}),
		calls: [["PUT", "https://api.netlify.com/api/v1/sites/site-1/env"]],
		result: { written_count: 1, target: { site_id: "site-1", context: "production" } },
	},
	{
		name: "railway",
		provider: "railway",
		auth: { api_token: RAILWAY_TOKEN },
		target: "svc-1",
		mapping: { metadata: { environment_id: "env-1" } },
		respond: () => json({}),
		calls: [["POST", "https://backboard.railway.app/graphql/v2"]],
		result: { written_count: 1, target: { service_id: "svc-1", environment_id: "env-1" } },
	},
	{
		name: "fly io",
		provider: "fly-io",
		auth: { api_token: FLY_TOKEN },
		target: "app-1",
		respond: () => json({}),
		calls: [["POST", "https://api.fly.io/api/v1/apps/app-1/secrets"]],
		result: { written_count: 1, target: { app: "app-1" } },
	},
	{
		name: "render",
		provider: "render",
		auth: { api_key: RENDER_KEY },
		target: "srv-1",
		respond: () => json({}),
		calls: [["POST", "https://api.render.com/v1/services/srv-1/env-vars"]],
		result: { written_count: 1, target: { service_id: "srv-1" } },
	},
	{
		name: "supabase",
		provider: "supabase",
		auth: { access_token: SUPABASE_TOKEN },
		target: "proj-1",
		respond: () => json({}),
		calls: [["POST", "https://api.supabase.com/v1/projects/proj-1/secrets"]],
		result: { written_count: 1, target: { project_ref: "proj-1" } },
	},
	{
		name: "digitalocean app platform",
		provider: "digitalocean-app-platform",
		auth: { api_token: DIGITALOCEAN_TOKEN },
		target: "app-1",
		respond: (url, init) =>
			init.method === "GET"
				? json({ app: { spec: { services: [{ envs: [{ key: "APP_URL", value: "old" }] }, {}] } } })
				: json({}),
		calls: [
			["GET", "https://api.digitalocean.com/v2/apps/app-1"],
			["PUT", "https://api.digitalocean.com/v2/apps/app-1"],
		],
		result: { written_count: 1, target: { app_id: "app-1" } },
	},
	{
		name: "azure key vault",
		provider: "azure-key-vault",
		auth: { tenant_id: "fixture-tenant", client_id: "fixture-client", client_secret: CLIENT_SECRET },
		target: "https://fixture-vault.vault.azure.net",
		respond: (url) => (new URL(url).host === "login.microsoftonline.com" ? json({ access_token: ACCESS_TOKEN }) : json({})),
		calls: [
			["POST", "https://login.microsoftonline.com/fixture-tenant/oauth2/v2.0/token"],
			["PUT", "https://fixture-vault.vault.azure.net/secrets/app_url?api-version=7.4"],
		],
		result: { written_count: 1, target: { vault: "https://fixture-vault.vault.azure.net" } },
	},
	{
		name: "azure app service",
		provider: "azure-app-service",
		auth: {
			tenant_id: "fixture-tenant",
			client_id: "fixture-client",
			client_secret: CLIENT_SECRET,
			subscription_id: "sub-1",
			resource_group: "rg-1",
		},
		target: "app-1",
		respond: (url) => (new URL(url).host === "login.microsoftonline.com" ? json({ access_token: ACCESS_TOKEN }) : json({})),
		calls: [
			["POST", "https://login.microsoftonline.com/fixture-tenant/oauth2/v2.0/token"],
			["PUT", "https://management.azure.com/subscriptions/sub-1/resourceGroups/rg-1/providers/Microsoft.Web/sites/app-1/config/appsettings?api-version=2024-04-01"],
		],
		result: { written_count: 1, target: { app: "app-1" } },
	},
	{
		name: "cloudflare workers",
		provider: "cloudflare-workers",
		auth: { api_token: CLOUDFLARE_TOKEN, account_id: "acct-1" },
		target: "worker-1",
		respond: () => json({}),
		calls: [["PUT", "https://api.cloudflare.com/client/v4/accounts/acct-1/workers/services/worker-1/secrets"]],
		result: { written_count: 1, target: { worker: "worker-1", account_id: "acct-1" } },
	},
	{
		name: "codefresh",
		provider: "codefresh",
		auth: { api_token: CODEFRESH_TOKEN },
		target: "proj-1",
		respond: () => json({}),
		calls: [["POST", "https://g.codefresh.io/api/projects/proj-1/variables"]],
		result: { written_count: 1, target: { project: "proj-1" } },
	},
	{
		name: "deno deploy",
		provider: "deno-deploy",
		auth: { token: DENO_TOKEN },
		target: "proj-1",
		respond: () => json({}),
		calls: [["POST", "https://api.deno.com/v1/projects/proj-1/env"]],
		result: { written_count: 1, target: { project: "proj-1" } },
	},
	{
		name: "harness",
		provider: "harness",
		auth: { api_key: HARNESS_KEY },
		target: "conn-1",
		respond: () => json({}),
		calls: [["POST", "https://app.harness.io/gateway/ng/api/connectors/conn-1/secrets"]],
		result: { written_count: 1, target: { connector: "conn-1" } },
	},
	{
		name: "hasura cloud",
		provider: "hasura-cloud",
		auth: { api_token: HASURA_TOKEN },
		target: "proj-1",
		respond: () => json({}),
		calls: [["POST", "https://api.hasura.cloud/v1/projects/proj-1/env-vars"]],
		result: { written_count: 1, target: { project: "proj-1" } },
	},
	{
		name: "heroku",
		provider: "heroku",
		auth: { api_key: HEROKU_KEY },
		target: "app-1",
		respond: () => json({}),
		calls: [["PATCH", "https://api.heroku.com/apps/app-1/config-vars"]],
		result: { written_count: 1, target: { app: "app-1" } },
	},
	{
		name: "laravel forge",
		provider: "laravel-forge",
		auth: { api_token: FORGE_TOKEN },
		target: "srv-1",
		respond: () => json({}),
		calls: [["POST", "https://forge.laravel.com/api/v1/servers/srv-1/env"]],
		result: { written_count: 1, target: { server: "srv-1" } },
	},
	{
		name: "qovery",
		provider: "qovery",
		auth: { token: QOVERY_TOKEN },
		target: "env-1",
		respond: () => json({}),
		calls: [["POST", "https://api.qovery.com/environment/env-1/environmentVariable"]],
		result: { written_count: 1, target: { environment: "env-1" } },
	},
	{
		name: "terraform cloud",
		provider: "terraform-cloud",
		auth: { token: TERRAFORM_TOKEN },
		target: "ws-1",
		respond: () => json({}),
		calls: [["POST", "https://app.terraform.io/api/v2/workspaces/ws-1/vars"]],
		result: { written_count: 1, target: { workspace: "ws-1" } },
	},
];

test.each(providerCases.map((entry): [string, ProviderCase] => [entry.name, entry]))("syncs %s", async (_name, entry) => {
	const fetch = stubFetch(entry.respond);
	const input = context(entry.provider, entry.auth, {
		target: entry.target,
		binding: entry.binding,
		mapping: entry.mapping,
	});

	const result = await EnterpriseProviderSyncService.sync(input);

	expect(result).toMatchObject(entry.result);
	expect(fetch.mock.calls.map(([url, init]) => [(init as RequestInit | undefined)?.method ?? "GET", String(url)])).toEqual(entry.calls);
	expectNoSecrets(JSON.stringify(result));
});

const missingCredentialCases: Array<[string, Record<string, unknown>, string]> = [
	["github", {}, "ENTERPRISE_GITHUB_AUTH_MISSING"],
	["gitlab", {}, "ENTERPRISE_GITLAB_AUTH_MISSING"],
	["vercel", {}, "ENTERPRISE_VERCEL_AUTH_MISSING"],
	["aws-ssm", {}, "ENTERPRISE_AWS_SSM_CONFIG_MISSING"],
	["aws-ssm", { region: "us-east-1" }, "ENTERPRISE_AWS_SSM_AUTH_MISSING"],
	["google-secret-manager", {}, "ENTERPRISE_GSM_AUTH_MISSING"],
	["azure-key-vault", {}, "ENTERPRISE_AZUREKV_AUTH_MISSING"],
	["aws-secrets-manager", {}, "ENTERPRISE_AWSSM_AUTH_MISSING"],
	["cloudflare-workers", {}, "ENTERPRISE_CLOUDFLARE_AUTH_MISSING"],
	["cloudflare-workers", { api_token: CLOUDFLARE_TOKEN }, "ENTERPRISE_CLOUDFLARE_ACCOUNT_MISSING"],
	["circleci", {}, "ENTERPRISE_CIRCLECI_AUTH_MISSING"],
	["circleci", { api_token: CIRCLE_TOKEN }, "ENTERPRISE_CIRCLECI_TARGET_MISSING"],
	["jenkins", {}, "ENTERPRISE_JENKINS_AUTH_MISSING"],
	["jenkins", { api_token: JENKINS_TOKEN }, "ENTERPRISE_JENKINS_URL_MISSING"],
	["azure-devops", {}, "ENTERPRISE_AZUREDEVOPS_AUTH_MISSING"],
	["azure-devops", { pat: PAT }, "ENTERPRISE_AZUREDEVOPS_URL_MISSING"],
	["azure-devops", { pat: PAT, org_url: "https://dev.azure.com/fixture" }, "ENTERPRISE_AZUREDEVOPS_GROUP_MISSING"],
	["bitbucket", {}, "ENTERPRISE_BITBUCKET_AUTH_MISSING"],
	["bitbucket", { app_password: APP_PASSWORD }, "ENTERPRISE_BITBUCKET_WORKSPACE_MISSING"],
	["travisci", {}, "ENTERPRISE_TRAVISCI_AUTH_MISSING"],
	["netlify", {}, "ENTERPRISE_NETLIFY_AUTH_MISSING"],
	["railway", {}, "ENTERPRISE_RAILWAY_AUTH_MISSING"],
	["fly-io", {}, "ENTERPRISE_FLYIO_AUTH_MISSING"],
	["render", {}, "ENTERPRISE_RENDER_AUTH_MISSING"],
	["supabase", {}, "ENTERPRISE_SUPABASE_AUTH_MISSING"],
	["supabase", { access_token: SUPABASE_TOKEN }, "ENTERPRISE_SUPABASE_PROJECT_MISSING"],
	["digitalocean-app-platform", {}, "ENTERPRISE_DIGITALOCEAN_AUTH_MISSING"],
	["azure-app-service", {}, "ENTERPRISE_AZUREAPPSVC_AUTH_MISSING"],
	["codefresh", {}, "ENTERPRISE_CODEFRESH_AUTH_MISSING"],
	["deno-deploy", {}, "ENTERPRISE_DENO_AUTH_MISSING"],
	["harness", {}, "ENTERPRISE_HARNESS_AUTH_MISSING"],
	["hasura-cloud", {}, "ENTERPRISE_HASURA_AUTH_MISSING"],
	["heroku", {}, "ENTERPRISE_HEROKU_AUTH_MISSING"],
	["laravel-forge", {}, "ENTERPRISE_FORGE_AUTH_MISSING"],
	["qovery", {}, "ENTERPRISE_QOVERY_AUTH_MISSING"],
	["terraform-cloud", {}, "ENTERPRISE_TFC_AUTH_MISSING"],
];

test.each(missingCredentialCases)("%s without credentials is refused before any fetch", async (provider, auth, code) => {
	const fetch = stubFetch(() => json({}));
	const needsEmptyTarget = code === "ENTERPRISE_CIRCLECI_TARGET_MISSING" || code === "ENTERPRISE_SUPABASE_PROJECT_MISSING";
	const options = needsEmptyTarget ? { target: "" } : {};
	const failure = await captureFailure(context(provider, auth, options));
	expect(failure.code).toBe(code);
	expectNoSecrets(`${failure.message} ${String(failure)}`);
	expect(fetch).not.toHaveBeenCalled();
});
