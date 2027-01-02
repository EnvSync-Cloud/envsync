import { describe, expect, test } from "bun:test";

import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

import { mcpDcrEnabledFromEnv } from "../../envsync-api/src/services/mcp/dcr-policy";
import {
	buildApiServiceEnvironment,
	buildRuntimeEnv,
	renderApiMaintenanceConf,
	renderClickstackClickHouseConfig,
	buildWebServiceEnvironment,
	HOSTED_DEVICE_VERIFICATION_URI,
	renderAtriumClients,
	renderAtriumConfig,
	renderNginxConf,
	renderNginxVpnConf,
	renderEnvFile,
	mergeRuntimeEnvLocalFirst,
	OTEL_REDACT_SECRET_STATEMENTS,
	renderOtelAgentConfig,
	renderStack,
	swarmConfigObjectName,
	renderTraefikDynamicConfig,
	parseDeploymentMode,
	swarmRendersDashboard,
	deploymentModeLabel,
	deployReplicaGateLabels,
	slotFollowServices,
	hostedWebSwarmServiceName,
	planHostedWebRemoval,
	ATRIUM_HEALTHCHECK_TEST,
	ATRIUM_IMAGE,
	ATRIUM_REPLICAS,
	MANAGED_ATRIUM_IMAGE_PREFIXES,
	STALE_ATRIUM_IMAGE_PREFIXES,
	MINIKMS_HEALTHCHECK_TEST,
	MINIKMS_RATE_LIMIT_BURST,
	MINIKMS_RATE_LIMIT_PER_SECOND,
	MINIKMS_REPLICAS,
	MINIKMS_STOP_GRACE_PERIOD,
	minikmsDpopEnvironment,
	minikmsHybridKemEnvironment,
	minikmsRateLimitEnvironment,
	resolvePinnedAtriumImage,
	POSTGRES_IMAGE,
	REDIS_IMAGE,
	RUSTFS_IMAGE,
	ROLLING_UPDATE_MONITOR,
	flagsmithAdminUrl,
	coalesceFlagsmithDbPassword,
	ensureFlagsmithDbPassword,
	flagsmithGeneratedSecretFields,
	reconcileFlagsmithServerKeyRef,
	sealedFlagsmithKeyRef,
	FLAGSMITH_ADMIN_PATH,
	FLAGSMITH_IMAGE,
	FLAGSMITH_PORT,
	type DeployConfig,
	type DeployGeneratedState,
} from "./render";
import { PROTECTED_ENV_KEYS, omitProtectedEnv } from "./protected-secrets";

/** The plaintext Flagsmith server key. It must never reach a rendered artifact. */
const FLAGSMITH_KEY_SENTINEL = "SENTINEL_FLAGSMITH_SERVER_KEY_DO_NOT_LEAK";

const config: DeployConfig = {
	source: {
		repo_url: "https://github.com/EnvSync-Cloud/envsync.git",
		ref: "main",
	},
	release: {
		version: "0.8.7",
	},
	domain: {
		root_domain: "enterprise.example.com",
		acme_email: "ops@example.com",
	},
	images: {
		api: "ghcr.io/envsync-cloud/envsync-api:0.8.7",
		atrium: "ghcr.io/envsync-cloud/atrium:0.2.0-rc.32",
		web: "ghcr.io/envsync-cloud/envsync-web:0.8.7",
		landing: "ghcr.io/envsync-cloud/envsync-landing-static:0.8.7",
		clickstack: "ghcr.io/envsync-cloud/clickstack:0.8.7",
		traefik: "traefik:v3.1",
		otel_agent: "otel/opentelemetry-collector-contrib:0.111.0",
	},
	services: {
		stack_name: "envsync",
		api_port: 4000,
		public_http_port: 80,
		public_https_port: 443,
		clickstack_ui_port: 8080,
		clickstack_otlp_http_port: 4318,
		clickstack_otlp_grpc_port: 4317,
		atrium_port: 8080,
		rustfs_port: 9000,
		rustfs_console_port: 9001,
	},
	auth: {
		admin_user: "admin",
		admin_password: "admin",
		web_client_id: "envsync-web",
		api_client_id: "envsync-api",
		cli_client_id: "envsync-cli",
		management_client_id: "management",
	},
	observability: {
		retention_days: 14,
		public_obs: true,
	},
	backup: {
		output_dir: "/backups",
		encrypted: true,
	},
	smtp: {
		host: "smtp.example.com",
		port: 587,
		secure: false,
		user: "smtp-user",
		pass: "smtp-pass",
		from: "ops@example.com",
	},
	exposure: {
		public_auth: true,
		public_obs: true,
		mailpit_enabled: false,
		s3_public: false,
		s3_console_public: false,
	},
	upgrade: {
		maintenance_mode_enabled: true,
		db_snapshot_on_api_upgrade: true,
		keep_failed_upgrade_db_snapshot: true,
	},
	license: {
		server_url: "https://license.envsync.cloud",
		key: "envsync-enterprise-key",
		install_fingerprint: "envsync-b3bb411825372842f0fbdfacde54b5d8",
		lease_ttl_seconds: 300,
	},
	netutils: {
		enabled: false,
		forwards: [],
	},
};

const configWithNetutils: DeployConfig = {
	...config,
	netutils: {
		enabled: true,
		forwards: [
			{ service: "postgres", service_port: 5432, host_port: 15432, protocol: "tcp" },
			{ service: "atrium", service_port: 8080, host_port: 18080, protocol: "tcp" },
		],
	},
};

const configWithNetbird: DeployConfig = {
	...config,
	vpn: {
		provider: "netbird",
		internal_domain: "infra.envsync.local",
		nb_setup_key: "nb-test-setup-key-abc123",
	},
};

const generated: DeployGeneratedState = {
	openfga: {
		store_id: "store_123",
		model_id: "model_456",
	},
	deployment: {
		active_slot: "blue",
		previous_slot: "green",
		maintenance_mode: false,
		slots: {
			blue: {
				api_image: "ghcr.io/envsync-cloud/envsync-api:0.8.7",
				release_version: "0.8.7",
				deployed_at: "2026-04-30T00:00:00.000Z",
			},
			green: {
				api_image: "ghcr.io/envsync-cloud/envsync-api:0.7.7",
				release_version: "0.7.7",
				deployed_at: "2026-04-29T00:00:00.000Z",
			},
		},
	},
	clickstack: {
		operator_email: "ops@example.com",
		operator_password: "clickstack-pass",
		access_key: "clickstack-access",
		browser_api_key: "browser-api-key",
	},
	secrets: {
		s3_secret_key: "s3-secret-key",
		atrium_db_password: "atrium-db-pass",
		atrium_management_client_secret: "management-secret",
		atrium_data_key: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
		atrium_web_client_secret: "web-client-secret",
		atrium_api_client_secret: "api-client-secret",
		openfga_db_password: "openfga-db-pass",
		minikms_root_key: "SENTINEL_ROOT_KEY_DO_NOT_LEAK",
		minikms_session_signing_key: "SENTINEL_SESSION_SIGNING_KEY_DO_NOT_LEAK",
		minikms_db_password: "minikms-db-pass",
		saml_session_secret: "a".repeat(64),
		web_session_secret: "b".repeat(64),
		flagsmith_db_password: "flagsmith-db-pass",
		// A sealed miniKMS envelope — ciphertext only, never the key itself.
		flagsmith_server_key_ref: "enc:v1:org-1:scope-1:key-version-1:U0VOVElORUxfRU5WRUxPUEU=",
	},
	bootstrap: {
		completed_at: "2026-04-30T00:00:00.000Z",
	},
};

const paths = {
	traefikStateRoot: "/var/lib/envsync/traefik",
	deployRoot: "/opt/envsync/deploy",
	releasesRoot: "/opt/envsync/releases",
	atriumConfigFile: "/opt/envsync/deploy/atrium-config.yaml",
	atriumClientsFile: "/opt/envsync/deploy/atrium-clients.json",
	clickstackClickhouseConf: "/opt/envsync/deploy/clickhouse-listen.xml",
	otelAgentConf: "/opt/envsync/deploy/otel-agent.yaml",
	nginxLandingConf: "/opt/envsync/deploy/nginx-landing.conf",
	nginxApiMaintenanceConf: "/opt/envsync/deploy/nginx-api-maintenance.conf",
	nginxVpnConf: "/opt/envsync/deploy/nginx-vpn.conf",
} as const;

describe("buildRuntimeEnv", () => {
	test("populates enterprise license and standard fields", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		expect(runtimeEnv.ATRIUM_WEB_CLIENT_SECRET).toBe("web-client-secret");
		expect(runtimeEnv.ATRIUM_ISSUER).toBe("https://auth.enterprise.example.com");
		expect(runtimeEnv.ATRIUM_INTERNAL_URL).toBe("http://atrium:8080");
		expect(runtimeEnv.ENVSYNC_TRUSTED_PROXIES).toBe("10.0.0.0/8,172.16.0.0/12");
		expect(runtimeEnv.OPENFGA_STORE_ID).toBe("store_123");
		expect(runtimeEnv.DASHBOARD_URL).toBe("https://app.enterprise.example.com");
		// Hosted invite emails use LANDING_PAGE_URL + /auth. Setting this to the
		// app host would mean every emailed `/auth?invite_code=` 404s because the
		// dashboard SPA does not register `/auth`. Landing serves that route.
		expect(runtimeEnv.LANDING_PAGE_URL).toBe("https://enterprise.example.com");
		expect(runtimeEnv.MANAGEMENT_API_URL).toBe("https://api.enterprise.example.com/api/v1/manage");
		expect(runtimeEnv.ENVSYNC_LICENSE_SERVER_URL).toBe("https://license.envsync.cloud");
		expect(runtimeEnv.ENVSYNC_LICENSE_KEY).toBe("envsync-enterprise-key");
		expect(runtimeEnv.ENVSYNC_INSTALL_FINGERPRINT).toBe("envsync-b3bb411825372842f0fbdfacde54b5d8");
		expect(runtimeEnv.ENVSYNC_LICENSE_LEASE_TTL_SECONDS).toBe("300");
		expect(runtimeEnv.ENVSYNC_STACK_NAME).toBe("envsync");
		expect(runtimeEnv.ENVSYNC_PLAN).toBe("plus");
		expect(runtimeEnv.MCP_DCR_ENABLED).toBe("true");
		expect(runtimeEnv.MCP_DCR_REDIRECT_ALLOWLIST).toBe("");
		expect(runtimeEnv.MCP_DCR_RATE_LIMIT_MAX).toBe("10");
		expect(runtimeEnv.MCP_DCR_RATE_LIMIT_WINDOW_MS).toBe("60000");
		expect(runtimeEnv.ENFORCE_BETA_DEVICE).toBe("false");
		expect(runtimeEnv.ENVSYNC_LICENSE_BUNDLE_PATH).toBe("/etc/envsync/license/enterprise-license-bundle.json");
		expect(runtimeEnv.ENVSYNC_LICENSE_CERT_PATH).toBe("/etc/envsync/license/enterprise-cert.pem");
		expect(runtimeEnv.ENVSYNC_LICENSE_KEY_PATH).toBe("/etc/envsync/license/enterprise-key.pem");
		expect(runtimeEnv.ENVSYNC_LICENSE_ROOT_CA_CERT_PATH).toBe("/etc/envsync/license/root-ca.pem");
		expect(runtimeEnv.MINIKMS_TLS_ENABLED).toBe("true");
		expect(runtimeEnv.MINIKMS_TLS_CA_CERT_FILE).toBe("/run/secrets/minikms-grpc-ca-cert");
		expect(runtimeEnv.MINIKMS_TLS_CLIENT_CERT_FILE).toBe("/run/secrets/minikms-grpc-client-cert");
		expect(runtimeEnv.MINIKMS_TLS_CLIENT_KEY_FILE).toBe("/run/secrets/minikms-grpc-client-key");
		expect(runtimeEnv.MINIKMS_ROOT_KEY).toBeUndefined();
		expect(runtimeEnv.MINIKMS_SESSION_SIGNING_KEY).toBeUndefined();
		expect(JSON.stringify(runtimeEnv)).not.toContain("SENTINEL_ROOT_KEY_DO_NOT_LEAK");
		expect(JSON.stringify(runtimeEnv)).not.toContain("SENTINEL_SESSION_SIGNING_KEY_DO_NOT_LEAK");
	});
});

describe("swarmConfigObjectName", () => {
	test("hashes file contents so Swarm can replace immutable configs", () => {
		const file = join(tmpdir(), `envsync-realm-${Date.now()}.json`);
		writeFileSync(file, '{"realm":"envsync"}');
		try {
			const first = swarmConfigObjectName("envsync", "atrium_config", file, "0.21.0");
			writeFileSync(file, '{"realm":"envsync","updated":true}');
			const second = swarmConfigObjectName("envsync", "atrium_config", file, "0.21.0");
			expect(first).toMatch(/^envsync_atrium_config_[a-f0-9]{12}$/);
			expect(second).toMatch(/^envsync_atrium_config_[a-f0-9]{12}$/);
			expect(first).not.toBe(second);
		} finally {
			unlinkSync(file);
		}
	});

	test("falls back to the release version when the file is missing", () => {
		expect(swarmConfigObjectName("envsync", "atrium_config", "/no/such/file.json", "0.21.0")).toBe(
			"envsync_atrium_config_0_21_0",
		);
	});
});

describe("renderStack", () => {
	test("fixture swarm-stack-data-plane-healthchecks: pg_isready and redis ping, no depends_on", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		for (const mode of ["base", "full"] as const) {
			const stack = renderStack(config, runtimeEnv, generated, mode, paths);
			expect(stack).not.toContain("depends_on");
			const parsed = parse(stack) as {
				services: Record<string, { healthcheck?: { test?: string[] } }>;
			};
			for (const [name, user, database] of [
				["postgres", "postgres", "envsync"],
				["atrium_db", "atrium", "atrium"],
				["openfga_db", "openfga", "openfga"],
				["minikms_db", "postgres", "minikms"],
			] as const) {
				const testArgs = parsed.services[name]?.healthcheck?.test ?? [];
				const command = testArgs.join(" ");
				expect(command).toContain("pg_isready");
				expect(command).toContain("127.0.0.1");
				expect(command).toContain(`-U ${user}`);
				expect(command).toContain(`-d ${database}`);
			}
			const redisTest = (parsed.services.redis?.healthcheck?.test ?? []).join(" ");
			expect(redisTest).toContain("redis-cli");
			expect(redisTest).toContain("ping");
		}
	});

	test("base mode omits landing, api services, and swarm secrets", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		const stackBase = renderStack(config, runtimeEnv, generated, "base", paths);
		expect(stackBase).not.toContain("landing_nginx");
		expect(stackBase).not.toContain("envsync_api_blue");
		expect(stackBase).not.toContain("envsync_mcp");
		expect(stackBase).not.toContain("minikms_root_key:");
		expect(stackBase).not.toContain("SENTINEL_ROOT_KEY_DO_NOT_LEAK");
	});

	test("MCP image follows the active API slot", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		const candidate = {
			...generated,
			deployment: {
				active_slot: "blue" as const,
				previous_slot: "" as const,
				maintenance_mode: false,
				slots: {
					blue: {
						api_image: "ghcr.io/envsync-cloud/envsync-api-enterprise:0.27.0-rc.25",
						release_version: "0.27.0-rc.25",
						deployed_at: "2026-12-09T00:00:00.000Z",
					},
					green: {
						api_image: "ghcr.io/envsync-cloud/envsync-api-enterprise:0.27.0-rc.26",
						release_version: "0.27.0-rc.26",
						deployed_at: "2026-12-09T01:00:00.000Z",
					},
				},
			},
		};
		const candidateStack = renderStack(config, runtimeEnv, candidate, "full", paths);
		const candidateMcp = candidateStack.slice(
			candidateStack.indexOf("  envsync_mcp:"),
			candidateStack.indexOf("  envsync_api_blue:"),
		);
		expect(candidateMcp).toContain("envsync-api-enterprise:0.27.0-rc.25");
		expect(candidateMcp).not.toContain("envsync-api-enterprise:0.27.0-rc.26");

		const promoted = {
			...candidate,
			deployment: {
				...candidate.deployment,
				active_slot: "green" as const,
				previous_slot: "blue" as const,
			},
		};
		const promotedStack = renderStack(config, runtimeEnv, promoted, "full", paths);
		const promotedMcp = promotedStack.slice(
			promotedStack.indexOf("  envsync_mcp:"),
			promotedStack.indexOf("  envsync_api_blue:"),
		);
		expect(promotedMcp).toContain("envsync-api-enterprise:0.27.0-rc.26");
		expect(promotedMcp).not.toContain("envsync-api-enterprise:0.27.0-rc.25");
	});

	test("full mode includes web, api, and netutils", () => {
		const sentinelRoot = generated.secrets.minikms_root_key;
		const sentinelSession = generated.secrets.minikms_session_signing_key;
		const runtimeEnv = {
			...buildRuntimeEnv(config, generated),
			MINIKMS_ROOT_KEY: sentinelRoot,
			MINIKMS_SESSION_SIGNING_KEY: sentinelSession,
		};
		const apiEnv = buildApiServiceEnvironment(runtimeEnv, {
			ENVSYNC_DEPLOY_SLOT: "blue",
		});
		expect(apiEnv.MINIKMS_ROOT_KEY).toBeUndefined();
		expect(apiEnv.MINIKMS_SESSION_SIGNING_KEY).toBeUndefined();
		expect(JSON.stringify(apiEnv)).not.toContain(sentinelRoot);
		expect(JSON.stringify(apiEnv)).not.toContain(sentinelSession);
		const stackFull = renderStack(configWithNetutils, runtimeEnv, generated, "full", paths);
		// Phase 2: self-host omits landing service
		expect(stackFull).not.toContain("landing_nginx");
		expect(stackFull).toContain("envsync_web:");
		expect(stackFull).toContain("envsync_api_blue");
		expect(stackFull).toContain("envsync_api_green");
		expect(stackFull).toContain("envsync_mcp:");
		expect(stackFull).toContain("src/entrypoint.mcp.ts");
		expect(stackFull).toContain("OTEL_SERVICE_NAME=envsync-mcp");
		expect(stackFull).toContain("MCP_API_ALIASES=true");
		expect(stackFull).toContain("MCP_PUBLIC_BASE_URL=https://mcp.enterprise.example.com");
		expect(stackFull).toContain("MCP_RESOURCE_PATH=/");
		expect(stackFull).toContain("MCP_TOKEN_VAULT_RESOURCE_PATH=/token_vault");
		const mcpService = stackFull.slice(
			stackFull.indexOf("  envsync_mcp:"),
			stackFull.indexOf("  envsync_api_blue:"),
		);
		expect(mcpService).toContain('"MCP_ALLOWED_ORIGINS="');
		expect(mcpService).toContain('"MCP_DCR_ENABLED=true"');
		expect(mcpService).toContain('"MCP_DCR_REDIRECT_ALLOWLIST="');
		expect(mcpService).toContain('"MCP_DCR_RATE_LIMIT_MAX=10"');
		expect(mcpService).toContain('"MCP_DCR_RATE_LIMIT_WINDOW_MS=60000"');
		const apiService = stackFull.slice(
			stackFull.indexOf("  envsync_api_blue:"),
			stackFull.indexOf("  envsync_api_green:"),
		);
		expect(apiService).not.toContain("MCP_PUBLIC_BASE_URL=");
		expect(apiService).not.toContain("MCP_RESOURCE_PATH=");
		expect(apiService).not.toContain("MCP_TOKEN_VAULT_RESOURCE_PATH=");
		expect(apiService).toContain('"MCP_ALLOWED_ORIGINS="');
		expect(apiService).toContain('"MCP_DCR_ENABLED=true"');
		const atriumYaml = renderAtriumConfig(configWithNetutils, runtimeEnv);
		expect(atriumYaml).toContain("dcr_enabled: true");
		expect(atriumYaml).toContain("dcr_redirect_allowlist: []");
		expect(atriumYaml).toContain("dcr_rate_limit_max: 10");
		expect(atriumYaml).toContain("dcr_rate_limit_window_ms: 60000");
		expect(stackFull).toContain("ghcr.io/envsync-cloud/minikms:0.2.0-rc.23");
		expect(stackFull).toContain("MINIKMS_ROOT_KEY_FILE=/tmp/minikms-root-key");
		expect(stackFull).toContain("MINIKMS_SESSION_SIGNING_KEY_FILE=/run/secrets/minikms-session-signing-key");
		expect(stackFull).toContain("MINIKMS_ROOT_CA_CERT_FILE=/run/secrets/minikms-root-ca-cert");
		expect(stackFull).toContain("MINIKMS_ROOT_CA_KEY_FILE=/tmp/minikms-root-ca-key");
		expect(stackFull).toContain("MINIKMS_TLS_ENABLED=true");
		expect(stackFull).not.toContain("MINIKMS_ALLOW_INSECURE");
		expect(stackFull).toContain("minikms-grpc-server-cert.pem:/run/secrets/minikms-grpc-server-cert:ro");
		expect(stackFull).not.toContain("minikms-grpc-client-key.pem:");
		expect(stackFull).not.toContain("minikms-grpc-server-key.pem:");
		expect(stackFull).not.toContain("minikms-root-ca-key.pem:");
		expect(stackFull).not.toContain("minikms-session-signing-key.pem:");
		expect(stackFull).toContain("source: minikms_root_key");
		expect(stackFull).toContain("target: minikms-root-key");
		expect(stackFull).toContain("source: minikms_session_signing_key");
		expect(stackFull).toContain("source: minikms_grpc_client_key");
		expect(stackFull).toContain("target: minikms-grpc-client-key");
		expect(stackFull).toContain("external: true");
		expect(stackFull).toContain("name: envsync_minikms_root_key");
		expect(stackFull).toContain("name: envsync_minikms_session_signing_key");
		expect(stackFull).toContain("name: envsync_minikms_grpc_client_key");
		expect(stackFull).not.toContain("MINIKMS_ROOT_KEY=");
		expect(stackFull).not.toContain("MINIKMS_SESSION_SIGNING_KEY=");
		expect(stackFull).not.toContain(sentinelRoot);
		expect(stackFull).not.toContain(sentinelSession);
		expect(stackFull).not.toContain("envsync-management-api");
		expect(stackFull).toContain("/etc/envsync/license:/etc/envsync/license:ro");
		expect(stackFull).not.toContain("/srv/web");
		expect(stackFull).not.toContain("/opt/envsync/releases/landing/current:/srv/landing:ro");
		expect(stackFull).toContain("/opt/envsync/deploy/atrium-config.yaml");
		expect(stackFull).toContain("name: envsync_atrium_config_0_8_7");
		expect(stackFull).toContain("ghcr.io/envsync-cloud/atrium:0.2.0-rc.32");
		expect(stackFull).not.toContain("keycloak");
		expect(stackFull).not.toContain("--override true");
		expect(stackFull).toContain("https://s3.enterprise.example.com/envsync-bucket");
		expect(stackFull).toContain("  netutils:");
		expect(stackFull).toContain("image: alpine/socat");
		expect(stackFull).toContain("socat TCP-LISTEN:15432");
		expect(stackFull).toContain("socat TCP-LISTEN:18080");
		expect(stackFull).toContain("target: 15432");
		expect(stackFull).toContain("target: 18080");
	});
});

describe("renderTraefikDynamicConfig", () => {
	test("sets up traefik routers and hosts correctly", () => {
		const traefik = renderTraefikDynamicConfig(config, generated);
		expect(traefik).toContain("Host(`app.enterprise.example.com`)");
		expect(traefik).toContain("Host(`api.enterprise.example.com`)");
		expect(traefik).toContain("Host(`mcp.enterprise.example.com`)");
		expect(traefik).toContain("service: envsync-mcp");
		expect(traefik).toContain("http://envsync_mcp:4000");
		expect(traefik).not.toContain("Host(`manage-api.enterprise.example.com`)");
		// Apex landing host is Hosted-only; self-host stack does not route marketing site.
		expect(traefik).not.toContain("Host(`enterprise.example.com`)");
		expect(traefik).toContain("obs.enterprise.example.com");
		expect(traefik).toContain("Host(`t.enterprise.example.com`)");
		expect(traefik).toContain("https://enterprise.example.com");
		expect(traefik).toContain("otel-cors:");
	});
});

describe("renderAtriumClients", () => {
	test("pins redirect URIs and token lifetimes for the deployment domain", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		const clients = renderAtriumClients(config, runtimeEnv);
		const configYaml = renderAtriumConfig(config, runtimeEnv);
		expect(clients).toContain("\"id\": \"envsync-web\"");
		const web = JSON.parse(clients).clients.find((client: { id: string }) => client.id === "envsync-web");
		expect(web.grant_types).toEqual(["authorization_code", "refresh_token", "password"]);
		expect(web.dpop_bound_access_tokens).toBe(true);
		expect(web.skip_consent).toBe(true);
		expect(web.scopes).not.toContain("token_vault");
		expect(web.optional_scopes).toEqual(["step_up"]);
		const parsed = JSON.parse(clients);
		const cli = parsed.clients.find((client: { id: string }) => client.id === "envsync-cli");
		expect(cli.scopes).toContain("token_vault");
		expect(cli.optional_scopes).toEqual(["token_vault"]);
		expect(cli.skip_consent).toBe(false);
		expect(parsed.scopes).toEqual([
			{
				name: "token_vault",
				label: "Provide agent access to Token Vault",
				optional: true,
				is_default: false,
			},
			{
				name: "step_up",
				label: "Step up for five minutes",
				optional: true,
				is_default: false,
			},
		]);
		expect(clients).toContain("https://api.enterprise.example.com/api/access/web/callback");
		expect(clients).toContain("https://app.enterprise.example.com/auth/callback");
		expect(clients).toContain("https://enterprise.example.com/auth");
		expect(configYaml).toContain("issuer: \"https://auth.enterprise.example.com\"");
		expect(configYaml).toContain("identifier_first: true");
		expect(configYaml).not.toContain("disable_passwords:");
		expect(configYaml).not.toContain("passwordless_mode:");
		expect(configYaml).not.toContain("support_url:");
		expect(configYaml).not.toContain("verification_uri");
		expect(parse(configYaml)).not.toHaveProperty("device");
		expect(configYaml).toContain("trusted_proxies");
		expect(configYaml).toContain("id: github");
		expect(configYaml).toContain("id: google");
		expect(configYaml).toContain("issuer: EnvSync");
		expect(configYaml).toContain('data_key: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="');
		expect(configYaml).toContain("optional_scopes:");
		expect(configYaml).toContain("name: token_vault");
		expect(configYaml).toContain('label: "Provide agent access to Token Vault"');
		expect(configYaml).toContain("supported_scopes:");
		expect(configYaml).toContain("    - openid");
		expect(configYaml).toContain("    - offline_access");
		expect(configYaml).toContain("    - token_vault");
		expect(configYaml).toContain("    - step_up");
		expect(configYaml).toContain("name: step_up");
		expect(configYaml).toContain('label: "Step up for five minutes"');
		expect(configYaml).toContain("access_token_lifetime: 1h");
		expect(configYaml).toContain("refresh_token_lifetime: 168h");
		expect(configYaml).toContain("org:\n  enabled: true");
		expect(configYaml).toContain("hosted_oauth_ui:\n    enabled: false");
		expect(configYaml).not.toContain("signing_key:");
	});
});

describe("renderHostedOAuthUI", () => {
	test("self-hosted mode stays on Atrium's built-in pages even when a URL is present", () => {
		const runtimeEnv = {
			...buildRuntimeEnv(config, generated),
			ATRIUM_HOSTED_OAUTH_UI_URL: "https://envsync.cloud/auth",
			ATRIUM_HOSTED_OAUTH_SIGNING_KEY: "k".repeat(32),
			ATRIUM_HOSTED_OAUTH_API_SECRET: "s".repeat(32),
		};
		expect(renderAtriumConfig(config, runtimeEnv)).toContain("hosted_oauth_ui:\n    enabled: false");
	});

	test("hosted mode points MCP login and consent at the landing /auth card", () => {
		const runtimeEnv = {
			...buildRuntimeEnv(config, generated),
			ENVSYNC_DEPLOYMENT_MODE: "hosted",
			ATRIUM_HOSTED_OAUTH_UI_URL: "https://envsync.cloud/auth",
			ATRIUM_HOSTED_OAUTH_SIGNING_KEY: "k".repeat(32),
			ATRIUM_HOSTED_OAUTH_API_SECRET: "s".repeat(32),
		};
		const yaml = renderAtriumConfig(config, runtimeEnv);
		expect(yaml).toContain("hosted_oauth_ui:\n    enabled: true");
		expect(yaml).toContain('url: "https://envsync.cloud/auth"');
		expect(yaml).toContain(`signing_key: "${"k".repeat(32)}"`);
		expect(yaml).toContain(`api_secret: "${"s".repeat(32)}"`);
		expect(yaml).not.toContain("CHANGE_ME");
	});

	test("points hosted device sign-in at the landing card and leaves self-host on Atrium /device", () => {
		const selfHost = parse(renderAtriumConfig(config, buildRuntimeEnv(config, generated))) as {
			device?: { verification_uri?: string };
		};
		expect(selfHost.device).toBeUndefined();

		const hostedDomain = {
			...config,
			domain: { ...config.domain, root_domain: "envsync.cloud" },
		};
		const stillSelfHost = parse(
			renderAtriumConfig(hostedDomain, buildRuntimeEnv(hostedDomain, generated)),
		) as { device?: { verification_uri?: string } };
		expect(stillSelfHost.device).toBeUndefined();

		const hosted = parse(
			renderAtriumConfig(config, {
				...buildRuntimeEnv(config, generated),
				ENVSYNC_DEPLOYMENT_MODE: "hosted",
			}),
		) as { device?: { verification_uri?: string } };
		expect(hosted.device).toEqual({ verification_uri: HOSTED_DEVICE_VERIFICATION_URI });
	});
});

describe("dashboard server", () => {
	const runtimeEnv = buildRuntimeEnv(config, generated);
	const slots = {
		blue: { api_image: "api:1", web_image: "web:1", release_version: "1.0.0", deployed_at: "" },
		green: { api_image: "api:2", web_image: "web:2", release_version: "2.0.0", deployed_at: "" },
	};
	const withDeployment = (change: Partial<DeployGeneratedState["deployment"]>) => ({
		...generated,
		deployment: { ...generated.deployment, slots, ...change },
	});
	const webService = (state: DeployGeneratedState) => {
		const stack = renderStack(config, runtimeEnv, state, "full", paths);
		return stack.slice(stack.indexOf("  envsync_web:"), stack.indexOf("  envsync_mcp:"));
	};

	test("gets its public addresses and nothing it doesn't need", () => {
		const env = buildWebServiceEnvironment(config, withDeployment({}), runtimeEnv);
		expect(env).toMatchObject({
			API_URL: "https://api.enterprise.example.com",
			API_INTERNAL_URL: "http://envsync_api_blue:4000",
			DASHBOARD_URL: "https://app.enterprise.example.com",
			LANDING_PAGE_URL: "https://enterprise.example.com",
			ENVSYNC_DEPLOYMENT_MODE: "selfhosted",
			WEB_SESSION_SECRET: "b".repeat(64),
			RELEASE_VERSION: "1.0.0",
			HYPERDX_URL: "https://t.enterprise.example.com/obs",
		});
		expect(env.POSTHOG_HOST).toBe("https://t.enterprise.example.com/ph");
		const text = JSON.stringify(env);
		for (const secret of [
			generated.secrets.atrium_web_client_secret,
			generated.secrets.saml_session_secret,
			generated.secrets.s3_secret_key,
			generated.secrets.minikms_root_key,
		]) {
			expect(text).not.toContain(secret);
		}
	});

	test("keeps its session secret away from the API", () => {
		expect(buildApiServiceEnvironment(runtimeEnv).WEB_SESSION_SECRET).toBeUndefined();
	});

	test("follows the active slot, and maintenance mode", () => {
		expect(webService(withDeployment({}))).toContain("image: web:1");
		const promoted = webService(withDeployment({ active_slot: "green", previous_slot: "blue" }));
		expect(promoted).toContain("image: web:2");
		expect(promoted).toContain("API_INTERNAL_URL=http://envsync_api_green:4000");
		expect(webService(withDeployment({ maintenance_mode: true }))).toContain(
			"API_INTERNAL_URL=http://api_maintenance:8080",
		);
	});

	test("uses the configured image for a slot from before it was a server", () => {
		expect(webService(generated)).toContain(`image: ${config.images.web}`);
	});
});

describe("API runtime environment", () => {
	test("emits public API_URL so SAML SP metadata is not localhost", () => {
		const envFile = renderEnvFile(buildRuntimeEnv(config, generated));
		expect(envFile).toContain("API_URL=https://api.enterprise.example.com");
		expect(envFile).not.toContain("API_URL=http://localhost");
		expect(envFile).toContain("ATRIUM_INTERNAL_URL=http://atrium:8080");
		expect(envFile).toContain("ATRIUM_ISSUER=https://auth.enterprise.example.com");
		expect(envFile).toContain(`SAML_SESSION_SECRET=${"a".repeat(64)}`);
	});

	test("keeps local deploy.env keys over generated template values", () => {
		const template = buildRuntimeEnv(config, generated);
		const local = {
			...template,
			ENVSYNC_PLAN: "enterprise",
			CUSTOM_OPERATOR_FLAG: "1",
		};
		const merged = mergeRuntimeEnvLocalFirst(template, local);
		expect(merged.env.ENVSYNC_PLAN).toBe("enterprise");
		expect(merged.env.CUSTOM_OPERATOR_FLAG).toBe("1");
		expect(merged.kept).toContain("ENVSYNC_PLAN");
		expect(merged.added).toContain("CUSTOM_OPERATOR_FLAG");
		expect(merged.env.API_URL).toBe(template.API_URL);
	});

	test("forces generated miniKMS TLS keys over local deploy.env", () => {
		const template = buildRuntimeEnv(config, generated);
		const local = {
			...template,
			MINIKMS_TLS_ENABLED: "false",
			MINIKMS_TLS_CA_CERT_FILE: "/old/ca.pem",
		};
		const merged = mergeRuntimeEnvLocalFirst(template, local);
		expect(merged.env.MINIKMS_TLS_ENABLED).toBe("true");
		expect(merged.env.MINIKMS_TLS_CA_CERT_FILE).toBe(template.MINIKMS_TLS_CA_CERT_FILE);
		expect(merged.forced).toContain("MINIKMS_TLS_ENABLED");
		expect(merged.forced).toContain("MINIKMS_TLS_CA_CERT_FILE");
		expect(merged.kept).not.toContain("MINIKMS_TLS_ENABLED");
	});

	test("forces generated ATRIUM_IMAGE over a stale local pin", () => {
		const template = buildRuntimeEnv(config, generated);
		const merged = mergeRuntimeEnvLocalFirst(template, {
			...template,
			ATRIUM_IMAGE: "ghcr.io/bravo68web/atrium:0.2.0-rc.22",
		});
		expect(merged.env.ATRIUM_IMAGE).toBe(template.ATRIUM_IMAGE);
		expect(merged.env.ATRIUM_IMAGE).toBe(ATRIUM_IMAGE);
		expect(merged.forced).toContain("ATRIUM_IMAGE");
		expect(merged.kept).not.toContain("ATRIUM_IMAGE");
	});

	test("keeps SAML_SESSION_SECRET stable across rerenders", () => {
		const first = buildRuntimeEnv(config, generated).SAML_SESSION_SECRET;
		const second = buildRuntimeEnv(config, generated).SAML_SESSION_SECRET;
		expect(first).toBe("a".repeat(64));
		expect(second).toBe(first);
	});
});

describe("render helpers for supporting artifacts", () => {
	test("renderNginxConf serves the landing files", () => {
		expect(renderNginxConf("landing")).toContain("root /srv/landing;");
		expect(renderNginxConf("landing")).not.toContain("location = /login");
	});

	test("renderApiMaintenanceConf renders 503 error", () => {
		expect(renderApiMaintenanceConf()).toContain("Upgrade in progress. Please retry shortly.");
	});

	test("renderOtelAgentConfig sets correct endpoint", () => {
		expect(renderOtelAgentConfig(config)).toContain("endpoint: http://clickstack:4318");
	});

	test("renderClickstackClickHouseConfig exposes listen host", () => {
		expect(renderClickstackClickHouseConfig()).toContain("<listen_host>0.0.0.0</listen_host>");
	});
});

type ParsedOtelConfig = {
	receivers: Record<
		string,
		{ include?: string[]; include_file_path?: boolean; operators?: Array<{ type: string }> }
	>;
	processors: Record<string, Record<string, unknown>>;
	exporters: Record<string, { endpoint?: string; headers?: Record<string, string> }>;
	service: {
		pipelines: Record<string, { receivers?: string[]; processors?: string[]; exporters?: string[] }>;
	};
};

type ParsedStack = {
	services: Record<
		string,
		{
			deploy?: { mode?: string };
			volumes?: string[];
			logging?: { driver?: string; options?: Record<string, string> };
		}
	>;
};

const repoRoot = join(import.meta.dir, "..", "..", "..");

function redactOttlStatements(text: string): string[] {
	const parsed = parse(text) as ParsedOtelConfig;
	const processor = parsed.processors["transform/redact_secrets"] as {
		log_statements?: Array<{ statements?: string[] }>;
	};
	return (processor.log_statements ?? []).flatMap(entry => entry.statements ?? []);
}

describe("Swarm infra log shipping to ClickStack", () => {
	test("renderOtelAgentConfig parses as YAML and tails Docker json-file logs", () => {
		const parsed = parse(renderOtelAgentConfig(config)) as ParsedOtelConfig;
		const filelog = parsed.receivers["filelog/docker"];
		expect(filelog.include).toEqual(["/var/lib/docker/containers/*/*-json.log"]);
		expect(filelog.include_file_path).toBe(true);
		const operatorTypes = (filelog.operators ?? []).map(operator => operator.type);
		expect(operatorTypes).toContain("json_parser");
		expect(operatorTypes).toContain("regex_parser");

		const logs = parsed.service.pipelines.logs;
		expect(logs.receivers).toEqual(["otlp", "filelog/docker"]);
		expect(logs.processors).toContain("transform/swarm_enrich");
		expect(logs.processors).toContain("transform/redact_secrets");

		const exporter = parsed.exporters["otlphttp/clickstack"];
		expect(exporter.endpoint).toBe("http://clickstack:4318");
		expect(exporter.headers).toBeUndefined();
	});

	test("keeps existing OTLP app telemetry intact", () => {
		const parsed = parse(renderOtelAgentConfig(config)) as ParsedOtelConfig;
		expect(parsed.service.pipelines.traces.receivers).toEqual(["otlp"]);
		expect(parsed.service.pipelines.metrics.receivers).toEqual(["otlp"]);
		expect(parsed.service.pipelines.traces.exporters).toEqual(["otlphttp/clickstack"]);
		expect(parsed.service.pipelines.metrics.exporters).toEqual(["otlphttp/clickstack"]);
	});

	test("redact_secrets OTTL uses double-quoted strings collector 0.111 accepts", () => {
		const expectedEscapes = [
			String.raw`(?i)(api[_-]?key|token|secret|password|authorization)\\s*[:=]\\s*\\S+`,
			String.raw`(?i)Bearer\\s+\\S+`,
			String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----`,
			String.raw`attributes["authorization"], "\\S+"`,
			String.raw`attributes["http.request.header.authorization"], "\\S+"`,
		];
		const rendered = renderOtelAgentConfig(config);
		const statements = redactOttlStatements(rendered);
		expect(statements).toEqual([...OTEL_REDACT_SECRET_STATEMENTS]);
		expect(rendered).not.toContain("`");
		statements.forEach((statement, index) => {
			expect(statement).not.toContain("`");
			expect(statement.startsWith("replace_pattern(")).toBe(true);
			expect(statement).toContain(expectedEscapes[index]!);
			expect(statement).toContain("REDACTED");
		});
		expect(statements[0]).toContain('"[REDACTED]"');
		expect(statements[1]).toContain("Bearer [REDACTED]");
		expect(statements[2]).toContain("[REDACTED PRIVATE KEY]");
		expect(statements[3]).toContain('"[REDACTED]"');
		expect(statements[4]).toContain('"[REDACTED]"');

		for (const file of [
			"docker/otel-agent/otel-agent-config.yaml",
			"docker/otel-agent/otel-agent-config.local.yaml",
			"docker/otel-agent/otel-agent-config.local.tmpl.yaml",
		]) {
			const text = readFileSync(join(repoRoot, file), "utf8").replace("__CLICKSTACK_OTLP_HEADERS__\n", "");
			expect(text).not.toMatch(/replace_pattern\([\s\S]*?`/);
			expect(redactOttlStatements(text)).toEqual([...OTEL_REDACT_SECRET_STATEMENTS]);
		}
	});

	test("enriches records with Swarm metadata and scrubs secret-shaped values", () => {
		const text = renderOtelAgentConfig(config);
		expect(text).toContain("transform/swarm_enrich:");
		expect(text).toContain('attributes["container.id"]');
		expect(text).toContain("com.docker.swarm.service.name");
		expect(text).toContain('resource.attributes["host.name"]');
		expect(text).toContain("deployment.environment");
		expect(text).toContain("transform/redact_secrets:");
		for (const pattern of ["api[_-]?key", "token", "secret", "password", "authorization", "Bearer", "PRIVATE KEY"]) {
			expect(text).toContain(pattern);
		}
		const parsed = parse(text) as ParsedOtelConfig;
		expect(parsed.processors["transform/redact_secrets"].error_mode).toBe("ignore");
	});

	test("exports to an external ClickStack via CLICKSTACK_OTLP_ENDPOINT and the ingest key", () => {
		const external = renderOtelAgentConfig(config, {
			otlpEndpoint: "https://otlp.external-clickstack.example:4318",
			ingestKey: "ingest-key-123",
		});
		const parsed = parse(external) as ParsedOtelConfig;
		const exporter = parsed.exporters["otlphttp/clickstack"];
		expect(exporter.endpoint).toBe("https://otlp.external-clickstack.example:4318");
		expect(exporter.headers).toEqual({ Authorization: "ingest-key-123" });

		const withoutKey = parse(
			renderOtelAgentConfig(config, { otlpEndpoint: "https://otlp.external-clickstack.example:4318" }),
		) as ParsedOtelConfig;
		expect(withoutKey.exporters["otlphttp/clickstack"].headers).toBeUndefined();
	});

	test("renderStack runs otel-agent globally with read-only Docker log and socket mounts", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		for (const mode of ["base", "full"] as const) {
			const stack = parse(renderStack(config, runtimeEnv, generated, mode, paths)) as ParsedStack;
			const otelAgent = stack.services["otel-agent"];
			expect(otelAgent.deploy?.mode).toBe("global");
			const volumes = (otelAgent.volumes ?? []).join("\n");
			expect(volumes).toContain("/var/lib/docker/containers:/var/lib/docker/containers:ro");
			expect(volumes).toContain("/var/run/docker.sock:/var/run/docker.sock:ro");
		}
	});

	test("renderStack bounds every service log with json-file rotation", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		for (const mode of ["base", "full"] as const) {
			const stack = parse(renderStack(config, runtimeEnv, generated, mode, paths)) as ParsedStack;
			expect(Object.keys(stack.services).length).toBeGreaterThan(5);
			const offenders = Object.entries(stack.services).filter(([, service]) => {
				const logging = service.logging;
				return (
					logging?.driver !== "json-file" ||
					logging?.options?.["max-size"] !== "10m" ||
					logging?.options?.["max-file"] !== "3"
				);
			});
			expect(offenders).toEqual([]);
		}
	});

	test("shipped OTel collector configs parse and carry the Docker log pipeline", () => {
		for (const file of [
			"docker/otel-agent/otel-agent-config.yaml",
			"docker/otel-agent/otel-agent-config.local.yaml",
		]) {
			const text = readFileSync(join(repoRoot, file), "utf8");
			const parsed = parse(text) as ParsedOtelConfig;
			const logs = parsed.service.pipelines.logs;
			expect(logs.receivers).toContain("filelog/docker");
			expect(logs.processors).toContain("transform/swarm_enrich");
			expect(logs.processors).toContain("transform/redact_secrets");
			expect((parsed.receivers["filelog/docker"].operators ?? []).map(operator => operator.type)).toContain(
				"json_parser",
			);
			expect(parsed.exporters["otlphttp/clickstack"].endpoint).toBe("http://clickstack:4318");
			expect(parsed.processors["transform/redact_secrets"].error_mode).toBe("ignore");
		}
	});
});

describe("VPN Configuration (Netbird)", () => {
	test("default config does not include netbird vpn service", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		const stack = renderStack(config, runtimeEnv, generated, "full", paths);
		expect(stack).not.toContain("netbird_nginx");
		expect(stack).not.toContain("netbird_client");
	});

	test("netbird vpn injects service, volume, and mounts nginx-vpn.conf", () => {
		const runtimeEnv = buildRuntimeEnv(configWithNetbird, generated);
		const stack = renderStack(configWithNetbird, runtimeEnv, generated, "full", paths);
		expect(stack).toContain("netbird_nginx:");
		expect(stack).toContain("image: ghcr.io/envsync-cloud/netbird-nginx");
		expect(stack).toContain("NET_ADMIN");
		expect(stack).toContain("SYS_ADMIN");
		expect(stack).toContain("SYS_RESOURCE");
		expect(stack).toContain("netbird_client:/var/lib/netbird");
		expect(stack).toContain("/opt/envsync/deploy/nginx-vpn.conf:/etc/nginx/nginx.conf:ro");
		expect(stack).toContain("NB_SETUP_KEY=");
		expect(stack).toContain("  netbird_client:");
	});

	test("renderNginxVpnConf uses configured internal domain", () => {
		const vpnConf = renderNginxVpnConf(configWithNetbird);
		expect(vpnConf).toContain("server_name atrium.infra.envsync.local;");
		expect(vpnConf).toContain("server_name openfga.infra.envsync.local;");
		expect(vpnConf).toContain("server_name clickstack.infra.envsync.local;");
		expect(vpnConf).toContain("server_name rustfs.infra.envsync.local;");
		expect(vpnConf).toContain("server_name flagsmith.infra.envsync.local;");
		expect(vpnConf).toContain("proxy_pass postgres:5432;");
		expect(vpnConf).toContain("proxy_pass redis:6379;");
		expect(vpnConf).toContain("proxy_pass minikms:50051;");
		expect(vpnConf).toContain("proxy_pass minikms_db:5432;");
		expect(vpnConf).toContain("proxy_pass openfga:8091;");
	});

	test("renderNginxVpnConf defaults to envsync.local", () => {
		const vpnConf = renderNginxVpnConf(config);
		expect(vpnConf).toContain("server_name atrium.envsync.local;");
		expect(vpnConf).toContain("server_name openfga.envsync.local;");
		expect(vpnConf).toContain("server_name clickstack.envsync.local;");
		expect(vpnConf).toContain("server_name rustfs.envsync.local;");
		expect(vpnConf).toContain("server_name flagsmith.envsync.local;");
	});

	test("renderNginxVpnConf proxies flagsmith on the existing internal http listener", () => {
		const vpnConf = renderNginxVpnConf(configWithNetbird);
		const block = vpnConf.slice(vpnConf.indexOf("server_name flagsmith.infra.envsync.local;"));
		expect(block.startsWith("server_name flagsmith.infra.envsync.local;")).toBe(true);
		expect(block).toContain("proxy_pass http://flagsmith:8000/;");
		expect(block).toContain("proxy_set_header Host $host;");
		expect(block).toContain("proxy_set_header X-Real-IP $remote_addr;");
		expect(block).toContain("proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;");
		expect(block).toContain("proxy_set_header X-Forwarded-Proto $scheme;");
		expect(block).not.toContain("proxy_set_header Upgrade");
		expect(vpnConf).not.toContain("listen 8000;");
		expect(vpnConf).not.toContain("flagsmith.envsync.cloud");

		const runtimeEnv = buildRuntimeEnv(configWithNetbird, generated);
		const stack = renderStack(configWithNetbird, runtimeEnv, generated, "full", paths);
		const netbirdStart = stack.indexOf("\n  netbird_nginx:\n");
		const netbirdBlock = stack.slice(netbirdStart, stack.indexOf("\nnetworks:\n", netbirdStart));
		expect(netbirdBlock).toContain("netbird_nginx:");
		expect(netbirdBlock).not.toContain("ports:");
		expect(netbirdBlock).not.toContain("published:");
		expect(stack).not.toContain("flagsmith-admin");
		const flagsmithStart = stack.indexOf("\n  flagsmith:\n");
		const flagsmithBlock = stack.slice(flagsmithStart, stack.indexOf("\n  clickstack:\n", flagsmithStart));
		expect(flagsmithBlock).not.toContain("ports:");
	});
});

describe("Atrium social provider configuration", () => {
	test.each([
		["", "", false],
		["client-id", "", false],
		["", "client-secret", false],
		["client-id", 'value: "#quoted"', true],
	] as const)("enables GitHub only when both credentials are set (%#)", (id, secret, enabled) => {
		const configured = {
			...config,
			auth: {
				...config.auth,
				github_client_id: id,
				github_client_secret: secret,
			},
		};
		const yaml = parse(renderAtriumConfig(configured, buildRuntimeEnv(configured, generated)));
		expect(yaml.social.providers).toEqual([
			{ id: "github", type: "github", name: "GitHub", enabled, client_id: id, client_secret: secret },
			{ id: "google", type: "google", name: "Google", enabled: false, client_id: "", client_secret: "" },
		]);
	});

	test("includes return_allowlist with the landing /auth URL", () => {
		const yaml = parse(renderAtriumConfig(config, buildRuntimeEnv(config, generated)));
		expect(Array.isArray(yaml.social.return_allowlist)).toBe(true);
		const expected = `https://${config.domain.root_domain}/auth`;
		expect(yaml.social.return_allowlist).toContain(expected);
	});

	test("self-host leaves hosted_auth_url unset", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		expect(runtimeEnv.ENVSYNC_DEPLOYMENT_MODE).toBe("selfhosted");
		const text = renderAtriumConfig(config, runtimeEnv);
		expect(text).not.toContain("hosted_auth_url");
		const yaml = parse(text);
		expect(yaml.social.hosted_auth_url).toBeUndefined();
		expect(yaml.social.return_allowlist).toEqual(["https://enterprise.example.com/auth"]);
	});

	test("hosted deployments set hosted_auth_url from the landing URL", () => {
		const hostedConfig = {
			...config,
			domain: { ...config.domain, root_domain: "envsync.cloud" },
		};
		const runtimeEnv = {
			...buildRuntimeEnv(hostedConfig, generated),
			ENVSYNC_DEPLOYMENT_MODE: "hosted",
			LANDING_PAGE_URL: "https://envsync.cloud/",
		};
		const yaml = parse(renderAtriumConfig(hostedConfig, runtimeEnv));
		expect(yaml.social.hosted_auth_url).toBe("https://envsync.cloud/auth");
		expect(yaml.social.return_allowlist).toContain("https://envsync.cloud/auth");
		expect(yaml.social.return_allowlist).toHaveLength(1);
	});

	test("hosted_auth_url stays on the allowlist when the landing origin differs", () => {
		const runtimeEnv = {
			...buildRuntimeEnv(config, generated),
			ENVSYNC_DEPLOYMENT_MODE: "hosted",
			LANDING_PAGE_URL: "https://envsync.cloud/welcome",
		};
		const yaml = parse(renderAtriumConfig(config, runtimeEnv));
		expect(yaml.social.hosted_auth_url).toBe("https://envsync.cloud/auth");
		expect(yaml.social.return_allowlist).toEqual([
			"https://enterprise.example.com/auth",
			"https://envsync.cloud/auth",
		]);
	});

	test("a selfhosted mode is not treated as hosted", () => {
		const runtimeEnv = {
			...buildRuntimeEnv(config, generated),
			ENVSYNC_DEPLOYMENT_MODE: "selfhosted",
			LANDING_PAGE_URL: "https://envsync.cloud",
		};
		expect(renderAtriumConfig(config, runtimeEnv)).not.toContain("hosted_auth_url");
	});
});

describe("registration.dcr settings", () => {
	function registrationOf(runtimeEnv: Record<string, string>) {
		return (parse(renderAtriumConfig(config, runtimeEnv)) as {
			registration: {
				dcr_enabled: boolean;
				cimd_enabled: boolean;
				dcr_redirect_allowlist: string[];
				dcr_rate_limit_max: number;
				dcr_rate_limit_window_ms: number;
			};
		}).registration;
	}

	test("defaults dcr_enabled true and passes the Atrium defaults", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		expect(registrationOf(runtimeEnv)).toEqual({
			dcr_enabled: true,
			cimd_enabled: true,
			dcr_redirect_allowlist: [],
			dcr_rate_limit_max: 10,
			dcr_rate_limit_window_ms: 60000,
		});
		expect(registrationOf(runtimeEnv).dcr_enabled).toBe(mcpDcrEnabledFromEnv(runtimeEnv.MCP_DCR_ENABLED));
	});

	test("passes allow-list and rate-limit overrides through", () => {
		const runtimeEnv = {
			...buildRuntimeEnv(config, generated),
			MCP_DCR_ENABLED: "true",
			MCP_DCR_REDIRECT_ALLOWLIST: "https://APP.Example:443/cb, https://localhost:6274/callback, http://[::1]:6274/callback",
			MCP_DCR_RATE_LIMIT_MAX: "10000",
			MCP_DCR_RATE_LIMIT_WINDOW_MS: "86400000",
		};
		const registration = registrationOf(runtimeEnv);
		expect(registration.dcr_enabled).toBe(true);
		expect(registration.dcr_enabled).toBe(mcpDcrEnabledFromEnv(runtimeEnv.MCP_DCR_ENABLED));
		expect(registration.dcr_redirect_allowlist).toEqual([
			"https://app.example/cb",
			"https://localhost:6274/callback",
			"http://[::1]:6274/callback",
		]);
		expect(registration.dcr_rate_limit_max).toBe(10000);
		expect(registration.dcr_rate_limit_window_ms).toBe(86400000);
		expect(registration.cimd_enabled).toBe(true);
	});

	test("keeps the discovery flag and rendered dcr_enabled in agreement", () => {
		const template = buildRuntimeEnv(config, generated);
		const cases: Array<string | undefined> = [undefined, "true", "false", "TRUE", ""];
		for (const value of cases) {
			const runtimeEnv = { ...template };
			if (value === undefined) delete runtimeEnv.MCP_DCR_ENABLED;
			else runtimeEnv.MCP_DCR_ENABLED = value;
			expect(registrationOf(runtimeEnv).dcr_enabled).toBe(mcpDcrEnabledFromEnv(value));
		}
		const mergedOff = mergeRuntimeEnvLocalFirst(template, { MCP_DCR_ENABLED: "false" }).env;
		expect(mergedOff.MCP_DCR_ENABLED).toBe("false");
		expect(registrationOf(mergedOff).dcr_enabled).toBe(false);
		expect(registrationOf(mergedOff).dcr_enabled).toBe(mcpDcrEnabledFromEnv(mergedOff.MCP_DCR_ENABLED));
	});

	test("rejects invalid allow-list entries and rate limits", () => {
		const base = buildRuntimeEnv(config, generated);
		const reject = (overrides: Record<string, string>, pattern: RegExp) => {
			expect(() => renderAtriumConfig(config, { ...base, ...overrides })).toThrow(pattern);
		};
		reject({ MCP_DCR_REDIRECT_ALLOWLIST: "javascript:alert(1)" }, /MCP_DCR_REDIRECT_ALLOWLIST/);
		reject({ MCP_DCR_REDIRECT_ALLOWLIST: "http://public.example/cb" }, /https callbacks/);
		reject({ MCP_DCR_REDIRECT_ALLOWLIST: "https://app.example/cb#frag" }, /MCP_DCR_REDIRECT_ALLOWLIST/);
		reject({ MCP_DCR_REDIRECT_ALLOWLIST: "https://app.example/*" }, /MCP_DCR_REDIRECT_ALLOWLIST/);
		reject(
			{ MCP_DCR_REDIRECT_ALLOWLIST: `https://app.example/${"a".repeat(8000)}` },
			/too long/,
		);
		reject({ MCP_DCR_RATE_LIMIT_MAX: "0" }, /1 to 10000/);
		reject({ MCP_DCR_RATE_LIMIT_MAX: "10001" }, /1 to 10000/);
		reject({ MCP_DCR_RATE_LIMIT_MAX: "10.5" }, /1 to 10000/);
		reject({ MCP_DCR_RATE_LIMIT_WINDOW_MS: "999" }, /1000 to 86400000/);
		reject({ MCP_DCR_RATE_LIMIT_WINDOW_MS: "86400001" }, /1000 to 86400000/);
		reject({ MCP_DCR_RATE_LIMIT_WINDOW_MS: "60s" }, /1000 to 86400000/);
		const low = { ...base, MCP_DCR_RATE_LIMIT_MAX: "1", MCP_DCR_RATE_LIMIT_WINDOW_MS: "1000" };
		expect(registrationOf(low).dcr_rate_limit_max).toBe(1);
		expect(registrationOf(low).dcr_rate_limit_window_ms).toBe(1000);
	});
});

function durationSeconds(value: string) {
	const match = /^(\d+)s$/.exec(value);
	if (!match) throw new Error(`expected a seconds duration, got ${value}`);
	return Number(match[1]);
}

function healthcheckFailWindow(healthcheck: { start_period: string; retries: number; interval: string }) {
	return durationSeconds(healthcheck.start_period) + healthcheck.retries * durationSeconds(healthcheck.interval);
}

function fullStack() {
	const runtimeEnv = buildRuntimeEnv(config, generated);
	return parse(renderStack(config, runtimeEnv, generated, "full", paths)) as {
		services: Record<string, Record<string, any>>;
	};
}

describe("fixture:minikms-ha-ac1", () => {
	test("full stack gives miniKMS two replicas, start-first rollback, and a TCP healthcheck", () => {
		const minikms = fullStack().services.minikms;
		expect(minikms.image).toBe("ghcr.io/envsync-cloud/minikms:0.2.0-rc.23");
		expect(minikms.deploy.replicas).toBe(MINIKMS_REPLICAS);
		expect(minikms.deploy.replicas).toBe(2);
		expect(minikms.deploy.endpoint_mode).toBeUndefined();
		expect(minikms.deploy.update_config).toEqual({
			parallelism: 1,
			order: "start-first",
			failure_action: "rollback",
			monitor: ROLLING_UPDATE_MONITOR,
		});
		expect(minikms.deploy.update_config.monitor).toBe("90s");
		expect(minikms.deploy.rollback_config).toEqual({
			parallelism: 1,
			order: "start-first",
			failure_action: "pause",
			monitor: "90s",
		});
		expect(durationSeconds(minikms.deploy.update_config.monitor)).toBeGreaterThanOrEqual(healthcheckFailWindow(minikms.healthcheck));
		expect(durationSeconds(minikms.deploy.rollback_config.monitor)).toBeGreaterThanOrEqual(healthcheckFailWindow(minikms.healthcheck));
		expect(minikms.healthcheck.test).toEqual([...MINIKMS_HEALTHCHECK_TEST]);
		expect(minikms.healthcheck.test).toEqual(["CMD-SHELL", "nc -z 127.0.0.1 50051"]);
		expect(minikms.healthcheck.interval).toBe("5s");
		expect(minikms.healthcheck.timeout).toBe("3s");
		expect(minikms.healthcheck.retries).toBe(3);
		expect(minikms.healthcheck.start_period).toBe("20s");
		expect(minikms.stop_grace_period).toBe(MINIKMS_STOP_GRACE_PERIOD);
		expect(minikms.stop_grace_period).toBe("30s");
		const command = Array.isArray(minikms.command) ? minikms.command.join("\n") : String(minikms.command);
		expect(command).toContain("exec minikms");
		expect(command).not.toMatch(/migrate|\.sql|\bpsql\b/i);
		expect(minikms.deploy.update_config.order).toBe("start-first");
	});
});

describe("fixture:atrium-ha-ac2", () => {
	test("full stack keeps one Atrium replica with start-first rollback and an HTTP healthcheck", () => {
		const stack = fullStack();
		const atrium = stack.services.atrium;
		expect(atrium.deploy.replicas).toBe(ATRIUM_REPLICAS);
		expect(atrium.deploy.replicas).toBe(1);
		expect(atrium.deploy.update_config).toEqual({
			parallelism: 1,
			order: "start-first",
			failure_action: "rollback",
			monitor: "90s",
		});
		expect(atrium.deploy.rollback_config).toEqual({
			parallelism: 1,
			order: "start-first",
			failure_action: "pause",
			monitor: "90s",
		});
		expect(durationSeconds(atrium.deploy.update_config.monitor)).toBeGreaterThanOrEqual(healthcheckFailWindow(atrium.healthcheck));
		expect(atrium.healthcheck.test).toEqual([...ATRIUM_HEALTHCHECK_TEST]);
		expect(atrium.healthcheck.test.join(" ")).toContain("/health");
		expect(atrium.healthcheck.start_period).toBe("40s");
		expect(atrium.volumes).toEqual(expect.arrayContaining([
			"/opt/envsync/deploy/bin/busybox:/busybox:ro",
		]));
		expect(atrium.deploy.labels).toEqual(expect.arrayContaining([
			"traefik.enable=true",
			"traefik.http.routers.atrium.entrypoints=websecure",
			"traefik.http.services.atrium.loadbalancer.server.port=8080",
		]));
		expect(stack.services.atrium_blue).toBeUndefined();
		expect(stack.services.atrium_green).toBeUndefined();
		expect(stack.services.atrium_migrate).toBeUndefined();
		expect(Object.keys(stack.services).filter(name => name.startsWith("atrium")).sort()).toEqual([
			"atrium",
			"atrium_db",
			"atrium_seed",
		]);
		const seedCommand = stack.services.atrium_seed.command;
		const seedScript = Array.isArray(seedCommand) ? seedCommand.join("\n") : String(seedCommand ?? "");
		expect(seedScript).toContain("merge_client \"$ATRIUM_WEB_CLIENT_ID\" required 'step_up'");
		expect(seedScript).toContain("merge_client \"$ATRIUM_CLI_CLIENT_ID\" optional 'token_vault'");
		expect(seedScript).toContain("dpop_bound_access_tokens");
		expect(seedScript).toContain("/api/restore?force=true");
		expect(seedScript).not.toContain('if [ "$code" = "200" ]; then exit 0; fi');
		expect(serviceEnvLines(stack.services.atrium_seed)).toEqual(expect.arrayContaining([
			"ATRIUM_WEB_CLIENT_ID=envsync-web",
			"ATRIUM_CLI_CLIENT_ID=envsync-cli",
		]));
		const atriumConfig = parse(renderAtriumConfig(config, buildRuntimeEnv(config, generated))) as {
			database: { migrations: boolean };
			log: { format: string };
			telemetry: { enabled: boolean; service_name: string; otlp_endpoint: string; insecure: boolean };
		};
		expect(atriumConfig.database.migrations).toBe(true);
		expect(atriumConfig.log.format).toBe("json");
		expect(atriumConfig.telemetry).toEqual({
			enabled: true,
			service_name: "atrium",
			otlp_endpoint: "http://otel-agent:4318/v1/traces",
			insecure: true,
			sample_ratio: 1,
		});
		const command = atrium.command == null ? "" : Array.isArray(atrium.command) ? atrium.command.join("\n") : String(atrium.command);
		expect(command).not.toMatch(/\.sql|migrate/i);
	});
});

describe("fixture:db-pin-ac3", () => {
	test("full stack pins every Postgres service and Redis and leaves API rolling policy alone", () => {
		const services = fullStack().services;
		for (const name of ["postgres", "atrium_db", "openfga_db", "minikms_db"]) {
			expect(services[name].image).toBe(POSTGRES_IMAGE);
			expect(services[name].image).toBe("postgres:17.12");
			expect(services[name].deploy).toBeUndefined();
		}
		expect(services.redis.image).toBe(REDIS_IMAGE);
		expect(services.redis.image).toBe("redis:7.4.12");
		expect(services.redis.deploy).toBeUndefined();
		expect(services.rustfs.image).toBe(RUSTFS_IMAGE);
		expect(services.openfga.image).toBe("openfga/openfga:v1.12.0");
		expect(services.envsync_api_blue.deploy.update_config).toBeUndefined();
		expect(services.envsync_api_blue.deploy.rollback_config).toBeUndefined();
		expect(services.envsync_api_green.deploy.update_config).toBeUndefined();
	});
});

function serviceEnvLines(service: { environment?: string[] | Record<string, string> } | undefined): string[] {
	const env = service?.environment;
	if (Array.isArray(env)) return env;
	if (env && typeof env === "object") {
		return Object.entries(env).map(([key, value]) => `${key}=${value}`);
	}
	return [];
}

describe("fixture: deploy-minikms-dpop-mode-off", () => {
	test("combined stack sets miniKMS proof env to off and leaves the API service without it", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		const expected = minikmsDpopEnvironment(runtimeEnv);
		expect(expected.MINIKMS_DPOP_MODE).toBe("off");
		expect(expected.MINIKMS_DPOP_MAX_PROOF_AGE_SEC).toBe("60");
		expect(expected.MINIKMS_DPOP_ALLOW_DOWNGRADE).toBe("false");
		expect(expected.MINIKMS_DPOP_ISSUER).toBe("https://auth.enterprise.example.com");
		expect(expected.MINIKMS_DPOP_JWKS_URL).toBe("https://auth.enterprise.example.com/oidc/jwks");
		expect(expected.MINIKMS_DPOP_AUDIENCE).toBe("https://auth.enterprise.example.com");
		expect(expected.MINIKMS_DPOP_ALLOWED_HTU_ORIGINS).toBe("https://api.enterprise.example.com");
		expect(Object.values(expected)).not.toContain("enforce");
		expect(Object.values(expected)).not.toContain("monitor");
		expect(renderEnvFile(runtimeEnv)).not.toContain("MINIKMS_DPOP_");

		for (const mode of ["full", "bootstrap"] as const) {
			const stack = parse(renderStack(config, runtimeEnv, generated, mode, paths)) as {
				services: Record<string, { environment?: string[] | Record<string, string> }>;
			};
			const minikmsEnv = serviceEnvLines(stack.services.minikms);
			for (const [key, value] of Object.entries(expected)) {
				expect(minikmsEnv).toContain(`${key}=${value}`);
			}
			expect(minikmsEnv.some(line => line.startsWith("MINIKMS_DPOP_MODE=") && !line.endsWith("=off"))).toBe(false);
			expect(minikmsEnv).toContain(`MINIKMS_RATE_LIMIT_PER_SECOND=${MINIKMS_RATE_LIMIT_PER_SECOND}`);
			expect(minikmsEnv).toContain(`MINIKMS_RATE_LIMIT_BURST=${MINIKMS_RATE_LIMIT_BURST}`);
		}

		const full = fullStack();
		for (const name of ["envsync_api_blue", "envsync_api_green"]) {
			const lines = serviceEnvLines(full.services[name]);
			expect(lines.some(line => line.startsWith("MINIKMS_DPOP_"))).toBe(false);
		}
		const base = renderStack(config, runtimeEnv, generated, "base", paths);
		expect(base).not.toContain("MINIKMS_DPOP_");
	});

	test("an operator monitor value is kept and any other value stays off", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		expect(minikmsDpopEnvironment({ ...runtimeEnv, MINIKMS_DPOP_MODE: "monitor" }).MINIKMS_DPOP_MODE).toBe("monitor");
		expect(minikmsDpopEnvironment({ ...runtimeEnv, MINIKMS_DPOP_MODE: "enforce" }).MINIKMS_DPOP_MODE).toBe("enforce");
		expect(minikmsDpopEnvironment({ ...runtimeEnv, MINIKMS_DPOP_MODE: "banana" }).MINIKMS_DPOP_MODE).toBe("off");
	});

	test("rate limit defaults to 200 and keeps a positive deploy.env override", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		expect(minikmsRateLimitEnvironment(runtimeEnv)).toEqual({
			MINIKMS_RATE_LIMIT_PER_SECOND,
			MINIKMS_RATE_LIMIT_BURST,
		});
		expect(minikmsRateLimitEnvironment({
			...runtimeEnv,
			MINIKMS_RATE_LIMIT_PER_SECOND: "400",
			MINIKMS_RATE_LIMIT_BURST: "0",
		})).toEqual({
			MINIKMS_RATE_LIMIT_PER_SECOND: "400",
			MINIKMS_RATE_LIMIT_BURST,
		});
	});
});

describe("fixture: deploy-minikms-hybrid-kem-mode", () => {
	test("combined stack defaults hybrid KEM to off and does not put it in the generated deploy.env template", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		expect(minikmsHybridKemEnvironment(runtimeEnv).MINIKMS_HYBRID_KEM_MODE).toBe("off");
		expect(renderEnvFile(runtimeEnv)).not.toContain("MINIKMS_HYBRID_KEM_MODE");

		for (const mode of ["full", "bootstrap"] as const) {
			const stack = parse(renderStack(config, runtimeEnv, generated, mode, paths)) as {
				services: Record<string, { environment?: string[] | Record<string, string> }>;
			};
			expect(serviceEnvLines(stack.services.minikms)).toContain("MINIKMS_HYBRID_KEM_MODE=off");
		}

		const full = fullStack();
		for (const name of ["envsync_api_blue", "envsync_api_green"]) {
			expect(serviceEnvLines(full.services[name]).some(line => line.startsWith("MINIKMS_HYBRID_KEM_MODE="))).toBe(false);
		}
		expect(renderStack(config, runtimeEnv, generated, "base", paths)).not.toContain("MINIKMS_HYBRID_KEM_MODE");
	});

	test("an operator on value is kept and any other value stays off", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		expect(minikmsHybridKemEnvironment({ ...runtimeEnv, MINIKMS_HYBRID_KEM_MODE: "on" }).MINIKMS_HYBRID_KEM_MODE).toBe("on");
		expect(minikmsHybridKemEnvironment({ ...runtimeEnv, MINIKMS_HYBRID_KEM_MODE: "off" }).MINIKMS_HYBRID_KEM_MODE).toBe("off");
		expect(minikmsHybridKemEnvironment({ ...runtimeEnv, MINIKMS_HYBRID_KEM_MODE: "hybrid" }).MINIKMS_HYBRID_KEM_MODE).toBe("off");
		expect(minikmsHybridKemEnvironment({ ...runtimeEnv, MINIKMS_HYBRID_KEM_MODE: "banana" }).MINIKMS_HYBRID_KEM_MODE).toBe("off");
	});

	test("upgrade render keeps hybrid KEM on and DPoP enforce on the miniKMS service", () => {
		const template = buildRuntimeEnv(config, generated);
		const merged = mergeRuntimeEnvLocalFirst(template, {
			MINIKMS_HYBRID_KEM_MODE: "on",
			MINIKMS_DPOP_MODE: "enforce",
		});
		expect(merged.env.MINIKMS_HYBRID_KEM_MODE).toBe("on");
		expect(merged.env.MINIKMS_DPOP_MODE).toBe("enforce");
		expect(merged.added).toContain("MINIKMS_HYBRID_KEM_MODE");
		expect(merged.added).toContain("MINIKMS_DPOP_MODE");
		expect(renderEnvFile(merged.env)).toContain("MINIKMS_HYBRID_KEM_MODE=on");
		expect(renderEnvFile(merged.env)).toContain("MINIKMS_DPOP_MODE=enforce");

		const stack = parse(renderStack(config, merged.env, generated, "full", paths)) as {
			services: Record<string, { environment?: string[] | Record<string, string> }>;
		};
		const minikmsEnv = serviceEnvLines(stack.services.minikms);
		expect(minikmsEnv).toContain("MINIKMS_HYBRID_KEM_MODE=on");
		expect(minikmsEnv).toContain("MINIKMS_DPOP_MODE=enforce");
	});
});

describe("pinned Atrium image on deploy vs upgrade", () => {
	test("plain deploy keeps a persisted official atrium tag so recovery can resubmit it", () => {
		const previousOfficial = `${MANAGED_ATRIUM_IMAGE_PREFIXES[0]}0.2.0-rc.22`;
		expect(resolvePinnedAtriumImage(undefined, ATRIUM_IMAGE)).toBe(ATRIUM_IMAGE);
		expect(resolvePinnedAtriumImage(previousOfficial, ATRIUM_IMAGE)).toBe(previousOfficial);
		expect(resolvePinnedAtriumImage(ATRIUM_IMAGE, ATRIUM_IMAGE)).toBe(ATRIUM_IMAGE);
	});

	test("plain deploy rewrites a stale bravo68web atrium pin to the current CLI pin", () => {
		expect(resolvePinnedAtriumImage(`${STALE_ATRIUM_IMAGE_PREFIXES[0]}0.2.0-rc.22`, ATRIUM_IMAGE)).toBe(ATRIUM_IMAGE);
		expect(resolvePinnedAtriumImage(`${STALE_ATRIUM_IMAGE_PREFIXES[0]}0.2.0-rc.26`, ATRIUM_IMAGE)).toBe(ATRIUM_IMAGE);
	});

	test("a custom atrium registry pin is kept", () => {
		const custom = "registry.example.com/atrium:custom";
		expect(resolvePinnedAtriumImage(custom, ATRIUM_IMAGE)).toBe(custom);
	});
});

describe("self-hosted Flagsmith (DEV-160 feature flags)", () => {
	test("fixture flagsmith-service-own-database: renders with its own database and a healthcheck", () => {
		const runtimeEnv = buildRuntimeEnv(config, generated);
		const stack = renderStack(config, runtimeEnv, generated, "full", paths);
		const parsed = parse(stack) as {
			services: Record<string, {
				image?: string;
				environment?: string[];
				volumes?: string[];
				healthcheck?: { test?: string[] };
			}>;
			volumes?: Record<string, unknown>;
		};

		const flagsmith = parsed.services.flagsmith;
		expect(flagsmith).toBeDefined();
		expect(flagsmith?.image).toBe(FLAGSMITH_IMAGE);
		expect((flagsmith?.healthcheck?.test ?? []).join(" ")).toContain("8000");

		// Its own database: a dedicated Postgres service and volume, never the EnvSync one.
		const db = parsed.services.flagsmith_db;
		const dbEnv = (db?.environment ?? []).join("\n");
		expect(db?.image).toBe(POSTGRES_IMAGE);
		expect(dbEnv).toContain("POSTGRES_USER=flagsmith");
		expect(dbEnv).toContain("POSTGRES_DB=flagsmith");
		expect(dbEnv).toContain("POSTGRES_PASSWORD=flagsmith-db-pass");
		expect(stack).not.toContain("flagsmith-postgres");
		expect(db?.volumes?.[0] ?? "").toContain("flagsmith_db_data");
		expect(db?.volumes?.[0] ?? "").not.toContain("postgres_data");
		expect(parsed.volumes ? "flagsmith_db_data" in parsed.volumes : false).toBe(true);
		const flagsmithEnv = (flagsmith?.environment ?? []).join("\n");
		expect(flagsmithEnv).toContain("@flagsmith_db:5432/flagsmith");
		expect(flagsmithEnv).not.toContain("@postgres:");
		expect(flagsmithEnv).toContain("OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-agent:4318");
		expect(flagsmithEnv).toContain("OTEL_SERVICE_NAME=flagsmith");
		expect(flagsmithEnv).toContain("OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf");

		// The API reaches Flagsmith on the internal network, with a fail-safe timeout.
		expect(runtimeEnv.FLAGSMITH_API_URL).toBe(`http://flagsmith:${FLAGSMITH_PORT}`);
		expect(runtimeEnv.FLAGSMITH_TIMEOUT_MS).toBe("1500");
	});

	test("fixture flagsmith-admin-not-public: the admin is not exposed publicly by default", () => {
		const defaultTraefik = renderTraefikDynamicConfig(config, generated);
		expect(defaultTraefik).not.toContain("flagsmith-admin");
		expect(defaultTraefik).not.toContain("flags.enterprise.example.com");
		expect(flagsmithAdminUrl(config, { flagsmith: "flags.enterprise.example.com" })).toBeNull();

		// Opting in publishes the admin path on its own host.
		const exposedConfig = { ...config, flagsmith: { expose_admin: true } };
		const exposedTraefik = renderTraefikDynamicConfig(exposedConfig, generated);
		expect(exposedTraefik).toContain("flagsmith-admin-router:");
		expect(exposedTraefik).toContain("Host(`flags.enterprise.example.com`)");
		expect(exposedTraefik).toContain(`PathPrefix(\`${FLAGSMITH_ADMIN_PATH}\`)`);
		expect(flagsmithAdminUrl(exposedConfig, { flagsmith: "flags.enterprise.example.com" })).toBe(
			`https://flags.enterprise.example.com${FLAGSMITH_ADMIN_PATH}`,
		);
	});

	test("hidden flagsmith admin url is not an internal host", () => {
		// expose_admin off: the admin URL handed to the browser is null, never an
		// internal hostname like http://flagsmith:8000/admin.
		const hidden = flagsmithAdminUrl(config, { flagsmith: "flags.enterprise.example.com" });
		expect(hidden).toBeNull();

		const runtimeEnv = buildRuntimeEnv(config, generated);
		const adminUrl = runtimeEnv.FLAGSMITH_ADMIN_URL ?? "";
		expect(adminUrl).toBe("");
		expect(adminUrl).not.toContain(`http://flagsmith:${FLAGSMITH_PORT}`);

		// A previous render wrote the internal host into deploy.env. The next
		// render must keep the template value, which is empty while the admin is hidden.
		const staleInternal = `http://flagsmith:${FLAGSMITH_PORT}${FLAGSMITH_ADMIN_PATH}`;
		const merged = mergeRuntimeEnvLocalFirst(runtimeEnv, {
			...runtimeEnv,
			FLAGSMITH_ADMIN_URL: staleInternal,
		});
		expect(merged.env.FLAGSMITH_ADMIN_URL).toBe("");
		expect(merged.forced).toContain("FLAGSMITH_ADMIN_URL");
		expect(merged.kept).not.toContain("FLAGSMITH_ADMIN_URL");
		expect(buildApiServiceEnvironment(merged.env).FLAGSMITH_ADMIN_URL).toBe("");

		const exposed = buildRuntimeEnv({ ...config, flagsmith: { expose_admin: true } }, generated);
		const mergedExposed = mergeRuntimeEnvLocalFirst(exposed, {
			...exposed,
			FLAGSMITH_ADMIN_URL: staleInternal,
		});
		expect(mergedExposed.env.FLAGSMITH_ADMIN_URL).toBe(
			`https://flags.enterprise.example.com${FLAGSMITH_ADMIN_PATH}`,
		);
		expect(mergedExposed.env.FLAGSMITH_ADMIN_URL ?? "").not.toContain(`http://flagsmith:${FLAGSMITH_PORT}`);
	});

	test("fixture flagsmith-server-key-sealed: only the miniKMS envelope is rendered", () => {
		expect(PROTECTED_ENV_KEYS).toContain("FLAGSMITH_SERVER_KEY");
		const scrubbed = omitProtectedEnv({
			FLAGSMITH_SERVER_KEY: FLAGSMITH_KEY_SENTINEL,
			FLAGSMITH_SERVER_KEY_REF: generated.secrets.flagsmith_server_key_ref ?? "",
		});
		expect(scrubbed.FLAGSMITH_SERVER_KEY).toBeUndefined();
		expect(scrubbed.FLAGSMITH_SERVER_KEY_REF).toStartWith("enc:v1:");

		const runtimeEnv = buildRuntimeEnv(config, generated);
		const stack = renderStack(config, runtimeEnv, generated, "full", paths);
		// The key itself never reaches deploy env or the rendered stack.
		expect(runtimeEnv.FLAGSMITH_SERVER_KEY_REF).toStartWith("enc:v1:");
		expect(JSON.stringify(runtimeEnv)).not.toContain(FLAGSMITH_KEY_SENTINEL);
		expect(stack).not.toContain(FLAGSMITH_KEY_SENTINEL);
		expect(stack).not.toContain("FLAGSMITH_SERVER_KEY:");
	});

	test("a missing or known Flagsmith database password is not rendered", () => {
		const renderWith = (password: string | undefined) => renderStack(
			config,
			buildRuntimeEnv(config, generated),
			{
				...generated,
				secrets: { ...generated.secrets, flagsmith_db_password: password },
			},
			"full",
			paths,
		);
		for (const password of [undefined, "", "flagsmith-postgres"]) {
			let message = "";
			try {
				renderWith(password);
			} catch (error) {
				message = error instanceof Error ? error.message : String(error);
			}
			expect(message).toContain("flagsmith_db_password");
			expect(message).not.toContain("flagsmith-postgres");
		}
		expect(coalesceFlagsmithDbPassword("flagsmith-postgres", "unique-db-pass")).toBe("unique-db-pass");
		expect(coalesceFlagsmithDbPassword(undefined, "flagsmith-postgres")).toBe("");
	});

	test("upgrade render of saved state without a flagsmith db password generates one and does not rotate it", () => {
		const legacySecrets = { ...generated.secrets };
		delete legacySecrets.flagsmith_db_password;
		const legacyState: DeployGeneratedState = { ...generated, secrets: legacySecrets };
		const renderUpgrade = (state: DeployGeneratedState) => renderStack(
			config,
			buildRuntimeEnv(config, state),
			state,
			"full",
			paths,
		);

		let message = "";
		try {
			renderUpgrade(legacyState);
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
		}
		expect(message).toBe("flagsmith_db_password is not set. Generate a unique password before rendering the stack.");
		expect(legacyState.secrets.flagsmith_db_password).toBeUndefined();

		for (const missing of [legacyState, { ...generated, secrets: { ...generated.secrets, flagsmith_db_password: "" } }]) {
			const ensured = ensureFlagsmithDbPassword(missing);
			const password = ensured.secrets.flagsmith_db_password ?? "";
			expect(password.length).toBeGreaterThan(0);
			expect(password).not.toBe("flagsmith-postgres");
			expect(missing.secrets.flagsmith_db_password ?? "").not.toBe(password);
			const stack = renderUpgrade(ensured);
			expect(stack).toContain(`POSTGRES_PASSWORD=${password}`);
			expect(stack).not.toContain("flagsmith-postgres");
			const again = ensureFlagsmithDbPassword(ensured, { envPassword: "different-env-pass" });
			expect(again).toBe(ensured);
			expect(again.secrets.flagsmith_db_password).toBe(password);
		}

		const placeholder = ensureFlagsmithDbPassword({
			...generated,
			secrets: { ...generated.secrets, flagsmith_db_password: "flagsmith-postgres" },
		});
		expect(placeholder.secrets.flagsmith_db_password).not.toBe("flagsmith-postgres");
		expect(renderUpgrade(placeholder)).toContain(`POSTGRES_PASSWORD=${placeholder.secrets.flagsmith_db_password}`);

		const fromEnv = ensureFlagsmithDbPassword(legacyState, { envPassword: "env-db-pass" });
		expect(fromEnv.secrets.flagsmith_db_password).toBe("env-db-pass");
		expect(renderUpgrade(fromEnv)).toContain("POSTGRES_PASSWORD=env-db-pass");

		const kept = ensureFlagsmithDbPassword(generated, { envPassword: "env-db-pass" });
		expect(kept).toBe(generated);
		expect(kept.secrets.flagsmith_db_password).toBe("flagsmith-db-pass");
	});

	test("a plaintext server key ref is not rendered and does not replace a sealed envelope", () => {
		const plaintext = "plaintext-flagsmith-server-key-ref";
		const stored = generated.secrets.flagsmith_server_key_ref ?? "";
		const fromState = flagsmithGeneratedSecretFields({
			storedKeyRef: stored,
			envKeyRef: plaintext,
			envPassword: "flagsmith-postgres",
			storedPassword: "unique-db-pass",
		});
		expect(fromState.flagsmith_server_key_ref).toBe(stored);
		expect(fromState.flagsmith_db_password).toBe("unique-db-pass");
		expect(JSON.stringify(fromState)).not.toContain(plaintext);
		expect(sealedFlagsmithKeyRef(plaintext)).toBe("");
		expect(sealedFlagsmithKeyRef("enc:v1:only-three:parts:here")).toBe("");
		expect(sealedFlagsmithKeyRef(stored)).toBe(stored);

		const plaintextState = {
			...generated,
			secrets: { ...generated.secrets, flagsmith_server_key_ref: plaintext },
		};
		const runtimeEnv = buildRuntimeEnv(config, plaintextState);
		expect(runtimeEnv.FLAGSMITH_SERVER_KEY_REF).toBe("");
		expect(JSON.stringify(runtimeEnv)).not.toContain(plaintext);

		const template = buildRuntimeEnv(config, generated);
		const merged = mergeRuntimeEnvLocalFirst(template, { FLAGSMITH_SERVER_KEY_REF: plaintext });
		const reconciled = reconcileFlagsmithServerKeyRef(template, merged.env);
		expect(reconciled.FLAGSMITH_SERVER_KEY_REF).toBe(template.FLAGSMITH_SERVER_KEY_REF);
		expect(JSON.stringify(reconciled)).not.toContain(plaintext);
	});
});

describe("hosted cloud Swarm dashboard", () => {
	const hosted: DeployConfig = {
		...config,
		deployment_mode: "hosted",
		domain: {
			root_domain: "envsync.cloud",
			acme_email: "ops@envsync.cloud",
		},
	};
	const selfHosted: DeployConfig = {
		...config,
		deployment_mode: "selfhosted",
	};
	const oss: DeployConfig = {
		...config,
		edition: "oss",
	};
	const rolledBack: DeployGeneratedState = {
		...generated,
		deployment: {
			...generated.deployment,
			active_slot: "green",
			previous_slot: "blue",
			maintenance_mode: false,
		},
	};

	function fullStack(target: DeployConfig, state: DeployGeneratedState = generated, runtimeEnv = buildRuntimeEnv(target, state)) {
		return renderStack(target, runtimeEnv, state, "full", paths);
	}

	test("parseDeploymentMode accepts only hosted and selfhosted", () => {
		expect(parseDeploymentMode(undefined)).toBeUndefined();
		expect(parseDeploymentMode("")).toBeUndefined();
		expect(parseDeploymentMode("hosted")).toBe("hosted");
		expect(parseDeploymentMode("selfhosted")).toBe("selfhosted");
		expect(() => parseDeploymentMode("saas")).toThrow('deployment_mode must be "hosted" or "selfhosted"');
	});

	test("hosted mode omits the dashboard service and the app.envsync.cloud router", () => {
		const runtimeEnv = buildRuntimeEnv(hosted, generated);
		expect(runtimeEnv.ENVSYNC_DEPLOYMENT_MODE).toBe("hosted");
		expect(swarmRendersDashboard(hosted, runtimeEnv)).toBe(false);
		const stack = fullStack(hosted, generated, runtimeEnv);
		const parsed = parse(stack) as { services: Record<string, { image?: string }> };
		expect(parsed.services.envsync_web).toBeUndefined();
		expect(stack).not.toContain("envsync_web:");
		expect(stack).not.toContain(hosted.images.web);
		expect(parsed.services.envsync_mcp?.image).toContain("envsync-api");
		expect(parsed.services.envsync_api_blue).toBeDefined();
		expect(parsed.services.envsync_api_green).toBeDefined();
		expect(parsed.services.traefik).toBeDefined();

		const traefik = renderTraefikDynamicConfig(hosted, generated, runtimeEnv);
		expect(traefik).not.toContain("web-router:");
		expect(traefik).not.toContain("http://envsync_web:8080");
		expect(traefik).not.toContain("Host(`app.envsync.cloud`)");
		expect(traefik).not.toContain("service: web");
		expect(traefik).toContain("Host(`api.envsync.cloud`)");
		expect(traefik).toContain("Host(`mcp.envsync.cloud`)");
		expect(traefik).not.toContain("Host(`envsync.cloud`)");
	});

	test("a hosted rollback stack does not recreate the dashboard or wait on it", () => {
		const runtimeEnv = buildRuntimeEnv(hosted, rolledBack);
		const stack = fullStack(hosted, rolledBack, runtimeEnv);
		const parsed = parse(stack) as { services: Record<string, unknown> };
		expect(parsed.services.envsync_web).toBeUndefined();
		expect(stack).toContain("envsync_api_green:");
		expect(stack).toContain("envsync_mcp:");
		expect(slotFollowServices(hosted, runtimeEnv)).toEqual(["envsync_mcp"]);
		expect(deployReplicaGateLabels(hosted, runtimeEnv)).toEqual([
			"traefik",
			"atrium",
			"openfga",
			"minikms",
			"clickstack",
			"api",
		]);
		expect(deploymentModeLabel(hosted, runtimeEnv)).toBe("hosted");
	});

	test("hosted mode from deploy.env is honored when deploy.yaml omits the field", () => {
		const runtimeEnv = {
			...buildRuntimeEnv(config, generated),
			ENVSYNC_DEPLOYMENT_MODE: "hosted",
		};
		expect(config.deployment_mode).toBeUndefined();
		expect(swarmRendersDashboard(config, runtimeEnv)).toBe(false);
		const stack = fullStack(config, generated, runtimeEnv);
		expect(stack).not.toContain("envsync_web:");
		const traefik = renderTraefikDynamicConfig(config, generated, runtimeEnv);
		expect(traefik).not.toContain("web-router:");
		expect(traefik).not.toContain("http://envsync_web:8080");
		expect(slotFollowServices(config, runtimeEnv)).toEqual(["envsync_mcp"]);
		expect(deployReplicaGateLabels(config, runtimeEnv)).not.toContain("web");
	});

	test("hosted upgrade removes only the leftover dashboard service, and a second call is a no-op", () => {
		expect(hostedWebSwarmServiceName("envsync")).toBe("envsync_envsync_web");
		expect(planHostedWebRemoval({
			config: hosted,
			exists: true,
			stackNamespace: "envsync",
		})).toEqual({ action: "remove", service: "envsync_envsync_web" });
		expect(planHostedWebRemoval({
			config: hosted,
			exists: false,
			stackNamespace: null,
		})).toEqual({ action: "skip", reason: "absent" });
		expect(planHostedWebRemoval({
			config: hosted,
			exists: true,
			stackNamespace: "other",
		})).toEqual({ action: "refuse", service: "envsync_envsync_web" });
		expect(planHostedWebRemoval({
			config: hosted,
			exists: true,
			stackNamespace: null,
		})).toEqual({ action: "refuse", service: "envsync_envsync_web" });
		const otherStack = {
			...hosted,
			services: { ...hosted.services, stack_name: "staging" },
		};
		expect(planHostedWebRemoval({
			config: otherStack,
			exists: true,
			stackNamespace: "staging",
		})).toEqual({ action: "remove", service: "staging_envsync_web" });
	});

	test("self-hosted mode still renders and checks the dashboard", () => {
		const runtimeEnv = buildRuntimeEnv(selfHosted, generated);
		expect(runtimeEnv.ENVSYNC_DEPLOYMENT_MODE).toBe("selfhosted");
		const stack = fullStack(selfHosted, generated, runtimeEnv);
		const parsed = parse(stack) as { services: Record<string, { image?: string }> };
		expect(parsed.services.envsync_web?.image).toBe(selfHosted.images.web);
		expect(stack).toContain("envsync_web:");
		const traefik = renderTraefikDynamicConfig(selfHosted, generated, runtimeEnv);
		expect(traefik).toContain("web-router:");
		expect(traefik).toContain("Host(`app.enterprise.example.com`)");
		expect(traefik).toContain("http://envsync_web:8080");
		expect(slotFollowServices(selfHosted, runtimeEnv)).toEqual(["envsync_mcp", "envsync_web"]);
		expect(deployReplicaGateLabels(selfHosted, runtimeEnv)).toEqual([
			"traefik",
			"atrium",
			"openfga",
			"minikms",
			"clickstack",
			"web",
			"api",
		]);
		// A stray hosted value in deploy.env cannot drop an explicit self-hosted dashboard.
		const overridden = { ...runtimeEnv, ENVSYNC_DEPLOYMENT_MODE: "hosted" };
		expect(swarmRendersDashboard(selfHosted, overridden)).toBe(true);
		expect(fullStack(selfHosted, generated, overridden)).toContain("envsync_web:");
		expect(planHostedWebRemoval({
			config: selfHosted,
			runtimeEnv: overridden,
			exists: true,
			stackNamespace: "envsync",
		})).toEqual({ action: "skip", reason: "not-hosted" });
	});

	test("OSS and an omitted mode keep the Swarm dashboard", () => {
		const ossEnv = buildRuntimeEnv(oss, generated);
		expect(ossEnv.ENVSYNC_DEPLOYMENT_MODE).toBe("selfhosted");
		expect(ossEnv.ENVSYNC_EDITION).toBe("oss");
		expect(fullStack(oss, generated, ossEnv)).toContain("envsync_web:");
		expect(renderTraefikDynamicConfig(oss, generated, ossEnv)).toContain("web-router:");
		expect(slotFollowServices(oss, ossEnv)).toEqual(["envsync_mcp", "envsync_web"]);
		expect(deployReplicaGateLabels(oss, ossEnv)).toContain("web");
		expect(planHostedWebRemoval({
			config: oss,
			exists: true,
			stackNamespace: "envsync",
		})).toEqual({ action: "skip", reason: "not-hosted" });

		const unsetEnv = buildRuntimeEnv(config, generated);
		expect(unsetEnv.ENVSYNC_DEPLOYMENT_MODE).toBe("selfhosted");
		expect(fullStack(config)).toContain("envsync_web:");
		expect(renderTraefikDynamicConfig(config, generated)).toContain("Host(`app.enterprise.example.com`)");
		expect(deployReplicaGateLabels(config)).toContain("web");
		expect(slotFollowServices(config)).toEqual(["envsync_mcp", "envsync_web"]);
	});
});
