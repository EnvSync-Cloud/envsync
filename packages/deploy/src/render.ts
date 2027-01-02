import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import {
	MCP_DCR_ENABLED_DEFAULT,
	MCP_DCR_RATE_LIMIT_MAX_DEFAULT,
	MCP_DCR_RATE_LIMIT_WINDOW_MS_DEFAULT,
	MCP_DCR_REDIRECT_ALLOWLIST_DEFAULT,
	resolveMcpDcrRegistration,
} from "./mcp-dcr";
import {
	ATRIUM_CLI_OPTIONAL_SCOPES,
	ATRIUM_SCOPE_CATALOG,
	ATRIUM_WEB_OPTIONAL_SCOPES,
	atriumOptionalScopeLines,
	atriumSupportedScopeLines,
	renderAtriumSeedScript,
} from "./atrium-seed";
import { omitProtectedEnv, renderServiceSecretBlock, renderSwarmSecretsBlock, type ProtectedService } from "./protected-secrets";

export { resolveMcpDcrRegistration };

export interface DeployConfig {
	edition?: "oss" | "enterprise";
	/**
	 * `hosted` serves app.<domain> and the apex site on Cloudflare Workers.
	 * Omit it, or set `selfhosted`, for a Swarm dashboard.
	 */
	deployment_mode?: "hosted" | "selfhosted";
	source: {
		repo_url: string;
		ref: string;
	};
	release: {
		version: string;
	};
	domain: {
		root_domain: string;
		acme_email: string;
	};
	images: {
		api: string;
		atrium: string;
		web: string;
		landing: string;
		clickstack: string;
		traefik: string;
		otel_agent: string;
		flagsmith?: string;
	};
	services: {
		stack_name: string;
		api_port: number;
		public_http_port: number;
		public_https_port: number;
		clickstack_ui_port: number;
		clickstack_otlp_http_port: number;
		clickstack_otlp_grpc_port: number;
		atrium_port: number;
		rustfs_port: number;
		rustfs_console_port: number;
	};
	auth: {
		admin_user: string;
		admin_password: string;
		web_client_id: string;
		api_client_id: string;
		cli_client_id: string;
		management_client_id: string;
		github_client_id?: string;
		github_client_secret?: string;
		gitlab_client_id?: string;
		gitlab_client_secret?: string;
		google_client_id?: string;
		google_client_secret?: string;
	};
	observability: {
		retention_days: number;
		public_obs: boolean;
		alert_webhook_url?: string;
		alert_webhook_headers?: Record<string, string>;
	};
	backup: {
		output_dir: string;
		encrypted: boolean;
	};
	smtp: {
		host: string;
		port: number;
		secure: boolean;
		user: string;
		pass: string;
		from: string;
	};
	exposure: {
		public_auth: boolean;
		public_obs: boolean;
		mailpit_enabled: boolean;
		s3_public: boolean;
		s3_console_public: boolean;
	};
	upgrade: {
		maintenance_mode_enabled: boolean;
		db_snapshot_on_api_upgrade: boolean;
		keep_failed_upgrade_db_snapshot: boolean;
	};
	license?: {
		server_url?: string;
		key?: string;
		install_fingerprint?: string;
		certificate_bundle_file?: string;
		lease_ttl_seconds?: number;
	};
	netutils?: {
		enabled?: boolean;
		forwards?: Array<{
			service: string;
			service_port: number;
			host_port: number;
			protocol?: "tcp" | "udp";
		}>;
	};
	vpn?: {
		provider: "netbird" | "none";
		internal_domain?: string;
		nb_setup_key?: string;
	};
	release_channel?: string;
	analytics?: {
		posthog_key?: string;
		posthog_host?: string;
		disabled?: boolean;
	};
	/** Self-hosted Flagsmith. Sits beside plan/entitlement gating and never replaces it. */
	flagsmith?: {
		/** The Flagsmith admin is internal-only unless an operator opts in. */
		expose_admin?: boolean;
	};
}

export type ApiSlot = "blue" | "green";
export type ApiSlotState = {
	api_image: string;
	/** Missing on a slot deployed before the dashboard had a server of its own. */
	web_image?: string;
	release_version: string;
	deployed_at: string;
};
export type RuntimeEnv = Record<string, string>;

export interface DeployGeneratedState {
	openfga: {
		store_id: string;
		model_id: string;
	};
	deployment: {
		active_slot: ApiSlot;
		previous_slot: "" | ApiSlot;
		maintenance_mode: boolean;
		slots: Record<ApiSlot, ApiSlotState>;
	};
	clickstack: {
		operator_email: string;
		operator_password: string;
		access_key: string;
		browser_api_key: string;
	};
	secrets: {
		s3_secret_key: string;
		atrium_db_password: string;
		atrium_management_client_secret: string;
		atrium_data_key: string;
		atrium_web_client_secret: string;
		atrium_api_client_secret: string;
		openfga_db_password: string;
		minikms_root_key: string;
		minikms_session_signing_key: string;
		minikms_db_password: string;
		saml_session_secret: string;
		web_session_secret: string;
		/**
		 * Flagsmith server key envelope (`enc:v1:<orgId>:<scopeId>:<keyVersionId>:<ciphertext>`),
		 * sealed in miniKMS. The plaintext key is never rendered, stored or logged.
		 */
		flagsmith_db_password?: string;
		flagsmith_server_key_ref?: string;
		/** Secret names and paths only. Raw root and session-signing keys are not persisted. */
		protected_secrets?: Array<{ id: string; file: string; secret?: string }>;
	};
	bootstrap: {
		completed_at: string;
	};
}

export interface DeployRenderPaths {
	traefikStateRoot: string;
	deployRoot: string;
	releasesRoot: string;
	atriumConfigFile: string;
	atriumClientsFile: string;
	clickstackClickhouseConf: string;
	otelAgentConf: string;
	nginxLandingConf: string;
	nginxApiMaintenanceConf: string;
	nginxVpnConf: string;
}

export type DeployRenderMode = "base" | "bootstrap" | "full";

export function swarmConfigObjectName(
	stackName: string,
	logical: string,
	filePath: string,
	fallbackVersion: string,
): string {
	let token = fallbackVersion.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "") || "v";
	try {
		token = createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").slice(0, 12);
	} catch {
		// Tests and first-write use paths that are not on disk yet.
	}
	return `${stackName}_${logical}_${token}`;
}

function domainMap(rootDomain: string) {
	return {
		landing: rootDomain,
		app: `app.${rootDomain}`,
		api: `api.${rootDomain}`,
		mcp: `mcp.${rootDomain}`,
		auth: `auth.${rootDomain}`,
		obs: `obs.${rootDomain}`,
		track: `t.${rootDomain}`,
		mail: `mail.${rootDomain}`,
		s3: `s3.${rootDomain}`,
		s3Console: `console.s3.${rootDomain}`,
		flagsmith: `flags.${rootDomain}`,
	};
}

function publicHttpsOrigin(config: DeployConfig, host: string) {
	return `https://${host}${config.services.public_https_port === 443 ? "" : `:${config.services.public_https_port}`}`;
}

function publicHttpsUrl(config: DeployConfig, host: string, urlPath = "") {
	return `${publicHttpsOrigin(config, host)}${urlPath}`;
}

/**
 * Where the dashboard's "Open Flagsmith admin" link points, or null when the
 * admin is hidden. The admin is internal by default and only gets a public
 * origin when an operator opts in, so the URL handed to the browser is never an
 * internal hostname.
 */
export function flagsmithAdminUrl(config: DeployConfig, hosts: { flagsmith: string }): string | null {
	if (!config.flagsmith?.expose_admin) return null;
	return `${publicHttpsOrigin(config, hosts.flagsmith)}${FLAGSMITH_ADMIN_PATH}`;
}

/** Placeholder this renderer used to emit. It is refused, never written into a stack. */
const KNOWN_FLAGSMITH_DB_PASSWORD = "flagsmith-postgres";
const FLAGSMITH_ENVELOPE_PREFIX = "enc:v1:";

/**
 * Keeps a sealed miniKMS envelope (`enc:v1:` plus four non-empty parts).
 * A plaintext server key, or any other string, becomes empty so it is not rendered.
 */
export function sealedFlagsmithKeyRef(ref: string | null | undefined): string {
	const trimmed = ref?.trim() ?? "";
	if (!trimmed.startsWith(FLAGSMITH_ENVELOPE_PREFIX)) return "";
	const parts = trimmed.slice(FLAGSMITH_ENVELOPE_PREFIX.length).split(":");
	if (parts.length !== 4 || parts.some(part => part.length === 0)) return "";
	return trimmed;
}

/** First candidate that is set and is not the known placeholder. */
export function coalesceFlagsmithDbPassword(...candidates: Array<string | null | undefined>): string {
	for (const candidate of candidates) {
		const value = candidate?.trim() ?? "";
		if (value && value !== KNOWN_FLAGSMITH_DB_PASSWORD) return value;
	}
	return "";
}

/**
 * Password and sealed key ref to store on generated state.
 * A sealed env ref wins. A plaintext env ref does not wipe a stored envelope.
 * `FLAGSMITH_SERVER_KEY` is never read here.
 */
export function flagsmithGeneratedSecretFields(input: {
	storedPassword?: string | null;
	storedKeyRef?: string | null;
	envPassword?: string | null;
	envKeyRef?: string | null;
}): { flagsmith_db_password: string; flagsmith_server_key_ref: string } {
	const envRef = sealedFlagsmithKeyRef(input.envKeyRef);
	const storedRef = sealedFlagsmithKeyRef(input.storedKeyRef);
	return {
		flagsmith_db_password: coalesceFlagsmithDbPassword(input.envPassword, input.storedPassword),
		flagsmith_server_key_ref: envRef || storedRef,
	};
}

/**
 * After deploy.env is merged over the template, drop a plaintext key ref.
 * An empty or plaintext local value must not hide a sealed template envelope.
 */
export function reconcileFlagsmithServerKeyRef(template: RuntimeEnv, merged: RuntimeEnv): RuntimeEnv {
	const local = sealedFlagsmithKeyRef(merged.FLAGSMITH_SERVER_KEY_REF);
	const next = local || sealedFlagsmithKeyRef(template.FLAGSMITH_SERVER_KEY_REF);
	if ((merged.FLAGSMITH_SERVER_KEY_REF ?? "") === next) return merged;
	return { ...merged, FLAGSMITH_SERVER_KEY_REF: next };
}

/**
 * Password to store before rendering.
 * A saved non-placeholder password is kept. An env password is used only when
 * saved state has none. Otherwise a new password is generated once.
 */
export function ensureFlagsmithDbPassword(
	generated: DeployGeneratedState,
	options?: { envPassword?: string | null },
): DeployGeneratedState {
	const existing = coalesceFlagsmithDbPassword(generated.secrets.flagsmith_db_password);
	if (existing) {
		if (generated.secrets.flagsmith_db_password === existing) return generated;
		return {
			...generated,
			secrets: { ...generated.secrets, flagsmith_db_password: existing },
		};
	}
	const fromEnv = coalesceFlagsmithDbPassword(options?.envPassword);
	return {
		...generated,
		secrets: {
			...generated.secrets,
			flagsmith_db_password: fromEnv || randomBytes(24).toString("hex"),
		},
	};
}

/** Flagsmith's own database password. Missing and the known placeholder both fail closed. */
function flagsmithDbPassword(generated: DeployGeneratedState): string {
	const password = coalesceFlagsmithDbPassword(generated.secrets.flagsmith_db_password);
	if (!password) {
		throw new Error("flagsmith_db_password is not set. Generate a unique password before rendering the stack.");
	}
	return password;
}

function publicBucketUrl(config: DeployConfig, host: string, bucket: string) {
	return publicHttpsUrl(config, host, `/${bucket}`);
}

function publicHttpsOriginVariants(config: DeployConfig, host: string) {
	const canonical = `https://${host}`;
	if (config.services.public_https_port === 443) {
		return [canonical];
	}
	return [canonical, publicHttpsOrigin(config, host)];
}

function publicHttpsUrlVariants(config: DeployConfig, host: string, urlPath = "") {
	return publicHttpsOriginVariants(config, host).map(origin => `${origin}${urlPath}`);
}

export const ATRIUM_IMAGE = "ghcr.io/envsync-cloud/atrium:0.2.0-rc.33";
export const MINIKMS_IMAGE = "ghcr.io/envsync-cloud/minikms:0.2.0-rc.23";

/** Official Atrium registry. Deploy keeps a persisted tag; upgrade refreshes via versionedImages. */
export const MANAGED_ATRIUM_IMAGE_PREFIXES = [
	"ghcr.io/envsync-cloud/atrium:",
] as const;

/** Former official Atrium registry. Deploy rewrites these to the CLI pin. */
export const STALE_ATRIUM_IMAGE_PREFIXES = [
	"ghcr.io/bravo68web/atrium:",
] as const;

/**
 * Atrium image for a plain Swarm deploy.
 * Missing values and former bravo68web tags use the CLI pin.
 * A persisted official tag is kept so rollback recovery can resubmit the previously running image.
 * `upgrade` refreshes official tags through versionedImages.
 */
export function resolvePinnedAtriumImage(persisted: string | undefined, pinned: string): string {
	if (!persisted) return pinned;
	if (STALE_ATRIUM_IMAGE_PREFIXES.some(prefix => persisted.startsWith(prefix))) {
		return pinned;
	}
	return persisted;
}

/** Pinned Postgres patch tag. Shared by every Postgres service and CLI helper. */
export const POSTGRES_IMAGE = "postgres:17.12";
/** RepoDigest from `docker image inspect` of POSTGRES_IMAGE. */
export const POSTGRES_IMAGE_DIGEST = "sha256:223efeb196329b55b3b9a13db144956411dbc18e727e59f681c3e0aede6475cf";

/** Pinned Redis patch tag. Shared by the Redis service and CLI helper. */
export const REDIS_IMAGE = "redis:7.4.12";
/** RepoDigest from `docker image inspect` of REDIS_IMAGE. */
export const REDIS_IMAGE_DIGEST = "sha256:2e3eb11462c4e3759e6972678dd051d150ff54b1e60714b3c33b701260172a90";

/**
 * Self-hosted Flagsmith (feature flags and A/B tests). Pinned patch tag.
 * It gets its own Postgres database and its admin stays internal by default.
 */
export const FLAGSMITH_IMAGE = "flagsmith/flagsmith:2.299.0";

/** Private registry that stores the pinned third-party images. */
export const IMAGE_REGISTRY = "registry.envsync.cloud";
/** RustFS 1.0.7 is the tag `latest` pointed at on 2026-12-17. */
export const RUSTFS_IMAGE = `${IMAGE_REGISTRY}/rustfs/rustfs:1.0.7`;
/** Mailpit v1.35.1 is the tag `latest` pointed at on 2026-12-17. */
export const MAILPIT_IMAGE = `${IMAGE_REGISTRY}/axllent/mailpit:v1.35.1`;
/** ClickStack 2.49.0 is the tag `latest` pointed at on 2026-12-17. */
export const CLICKSTACK_IMAGE = `${IMAGE_REGISTRY}/clickhouse/clickstack-all-in-one:2.49.0`;
export const FLAGSMITH_PORT = 8000;
/** Flagsmith console/admin path. Not routed publicly unless expose_admin is on. */
export const FLAGSMITH_ADMIN_PATH = "/admin/";

/** Gives a failing healthcheck time to mark the new task unhealthy before Swarm accepts it. */
export const ROLLING_UPDATE_MONITOR = "90s";
export const MINIKMS_REPLICAS = 2;

/**
 * Token bucket on the miniKMS service.
 * PerSecond is the sustained refill. Burst is the capacity.
 * Both are 200 so a steady caller keeps the cap the previous image enforced
 * as burst-only. 0.2.0-rc.16 reads both values.
 */
export const MINIKMS_RATE_LIMIT_PER_SECOND = "200";
export const MINIKMS_RATE_LIMIT_BURST = "200";

function positiveIntEnv(value: string | undefined, fallback: string): string {
	const trimmed = value?.trim() ?? "";
	return /^[1-9]\d*$/.test(trimmed) ? trimmed : fallback;
}

/** Sustained refill and bucket capacity. A deploy.env value wins when it is a positive integer. */
export function minikmsRateLimitEnvironment(runtimeEnv: RuntimeEnv): Record<string, string> {
	return {
		MINIKMS_RATE_LIMIT_PER_SECOND: positiveIntEnv(
			runtimeEnv.MINIKMS_RATE_LIMIT_PER_SECOND,
			MINIKMS_RATE_LIMIT_PER_SECOND,
		),
		MINIKMS_RATE_LIMIT_BURST: positiveIntEnv(
			runtimeEnv.MINIKMS_RATE_LIMIT_BURST,
			MINIKMS_RATE_LIMIT_BURST,
		),
	};
}

/** Combined-stack default. Self-host stays off. Hosted monitor is an operator value in the deploy env. */
export const MINIKMS_DPOP_MODE_DEFAULT = "off";
export const MINIKMS_DPOP_MAX_PROOF_AGE_SEC_DEFAULT = "60";
export const MINIKMS_DPOP_ALLOW_DOWNGRADE_DEFAULT = "false";

/**
 * miniKMS per-request proof settings for the combined stack.
 * These are set on the miniKMS service only. The API service does not receive them.
 */
export function minikmsDpopEnvironment(runtimeEnv: RuntimeEnv): Record<string, string> {
	const issuer = runtimeEnv.ATRIUM_ISSUER.replace(/\/$/, "");
	const apiOrigin = new URL(runtimeEnv.API_URL).origin;
	const requested = runtimeEnv.MINIKMS_DPOP_MODE?.trim() ?? "";
	const mode = requested === "off" || requested === "monitor" || requested === "enforce"
		? requested
		: MINIKMS_DPOP_MODE_DEFAULT;
	return {
		MINIKMS_DPOP_MODE: mode,
		MINIKMS_DPOP_MAX_PROOF_AGE_SEC: MINIKMS_DPOP_MAX_PROOF_AGE_SEC_DEFAULT,
		MINIKMS_DPOP_ISSUER: issuer,
		MINIKMS_DPOP_JWKS_URL: `${issuer}/oidc/jwks`,
		// Access tokens are issued for the identity issuer, not the API origin.
		MINIKMS_DPOP_AUDIENCE: issuer,
		MINIKMS_DPOP_ALLOWED_HTU_ORIGINS: apiOrigin,
		MINIKMS_DPOP_ALLOW_DOWNGRADE: MINIKMS_DPOP_ALLOW_DOWNGRADE_DEFAULT,
	};
}

/** Combined-stack default. Self-host stays off. Hosted production is an operator value in the deploy env. */
export const MINIKMS_HYBRID_KEM_MODE_DEFAULT = "off";

/**
 * miniKMS vault layer-2 hybrid KEM (X-Wing) writes.
 * These are set on the miniKMS service only. The API service does not receive them.
 * Valid values are `off` and `on`. Unknown values stay off so a typo cannot refuse startup.
 */
export function minikmsHybridKemEnvironment(runtimeEnv: RuntimeEnv): Record<string, string> {
	const requested = runtimeEnv.MINIKMS_HYBRID_KEM_MODE?.trim() ?? "";
	const mode = requested === "off" || requested === "on"
		? requested
		: MINIKMS_HYBRID_KEM_MODE_DEFAULT;
	return {
		MINIKMS_HYBRID_KEM_MODE: mode,
	};
}

export const ATRIUM_REPLICAS = 1;
export const MINIKMS_STOP_GRACE_PERIOD = "30s";
export const MINIKMS_HEALTHCHECK_TEST = ["CMD-SHELL", "nc -z 127.0.0.1 50051"] as const;
/**
 * Flagsmith healthcheck: the console must accept TCP connections. Written as a
 * python one-liner because the Flagsmith image ships python and not nc/curl.
 */
export const FLAGSMITH_HEALTHCHECK_TEST = [
	"CMD-SHELL",
	`python -c "import socket; socket.create_connection(('127.0.0.1', 8000), 3).close()"`,
] as const;
export const ATRIUM_HEALTHCHECK_TEST = [
	"CMD",
	"/busybox",
	"wget",
	"-q",
	"-O",
	"/dev/null",
	"http://127.0.0.1:8080/health",
] as const;

/** Static BusyBox. The Atrium image has no shell or HTTP client. */
export const ATRIUM_HEALTHCHECK_IMAGE = "busybox:1.36.1-musl";
export const ATRIUM_HEALTHCHECK_RELATIVE_PATH = "bin/busybox";

export function atriumHealthcheckHostPath(deployRoot: string) {
	return `${deployRoot}/${ATRIUM_HEALTHCHECK_RELATIVE_PATH}`;
}

export function databaseImageLock() {
	return {
		postgres: POSTGRES_IMAGE,
		redis: REDIS_IMAGE,
		digests: {
			postgres: POSTGRES_IMAGE_DIGEST,
			redis: REDIS_IMAGE_DIGEST,
		},
	};
}

/** Bounded json-file rotation keeps node disks safe when ClickStack is unreachable. */
export const SWARM_LOG_MAX_SIZE = "10m";
export const SWARM_LOG_MAX_FILE = "3";

export function renderSwarmLoggingBlock(indent = "    ") {
	return [
		`${indent}logging:`,
		`${indent}  driver: json-file`,
		`${indent}  options:`,
		`${indent}    max-size: "${SWARM_LOG_MAX_SIZE}"`,
		`${indent}    max-file: "${SWARM_LOG_MAX_FILE}"`,
	].join("\n");
}

const swarmLogging = renderSwarmLoggingBlock();

function renderStartFirstDeploy(replicas: number) {
	return `      replicas: ${replicas}
      update_config:
        parallelism: 1
        order: start-first
        failure_action: rollback
        monitor: ${ROLLING_UPDATE_MONITOR}
      rollback_config:
        parallelism: 1
        order: start-first
        failure_action: pause
        monitor: ${ROLLING_UPDATE_MONITOR}`;
}

function slotServiceName(slot: ApiSlot) {
	return `envsync_api_${slot}`;
}

function slotHasApiDeployment(state: ApiSlotState) {
	return state.api_image.length > 0;
}

function isOssConfig(config: DeployConfig) {
	return config.edition === "oss";
}

export type DeploymentMode = "hosted" | "selfhosted";

/**
 * Accept only the two deploy.yaml values. Anything else is a config error.
 * An omitted field stays omitted so existing self-hosted files are unchanged.
 */
export function parseDeploymentMode(value: unknown): DeploymentMode | undefined {
	if (value == null || value === "") return undefined;
	if (value === "hosted" || value === "selfhosted") return value;
	throw new Error('deployment_mode must be "hosted" or "selfhosted"');
}

/**
 * Hosted cloud keeps the dashboard and the marketing site on Cloudflare Workers.
 * `deployment_mode: hosted` in deploy.yaml is the switch. When that field is
 * omitted, deploy.env `ENVSYNC_DEPLOYMENT_MODE=hosted` is the older signal.
 * An explicit `selfhosted` always keeps the Swarm service.
 */
export function swarmRendersDashboard(
	config: { deployment_mode?: string | null },
	runtimeEnv?: { ENVSYNC_DEPLOYMENT_MODE?: string | null },
): boolean {
	if (config.deployment_mode === "hosted") return false;
	if (config.deployment_mode === "selfhosted") return true;
	return runtimeEnv?.ENVSYNC_DEPLOYMENT_MODE !== "hosted";
}

export function deploymentModeLabel(
	config: { deployment_mode?: string | null },
	runtimeEnv?: { ENVSYNC_DEPLOYMENT_MODE?: string | null },
): DeploymentMode {
	return swarmRendersDashboard(config, runtimeEnv) ? "selfhosted" : "hosted";
}

/** Replica gates for deploy, upgrade, and rollback. Hosted cloud does not wait on the dashboard. */
export function deployReplicaGateLabels(
	config: { deployment_mode?: string | null },
	runtimeEnv?: { ENVSYNC_DEPLOYMENT_MODE?: string | null },
): string[] {
	const labels = ["traefik", "atrium", "openfga", "minikms", "clickstack"];
	if (swarmRendersDashboard(config, runtimeEnv)) labels.push("web");
	labels.push("api");
	return labels;
}

export type SlotFollowService = "envsync_mcp" | "envsync_web";

/**
 * Services whose image must follow the active API slot after deploy, promote, or rollback.
 * Hosted cloud has no Swarm dashboard to update or wait on.
 */
export function slotFollowServices(
	config: { deployment_mode?: string | null },
	runtimeEnv?: { ENVSYNC_DEPLOYMENT_MODE?: string | null },
): SlotFollowService[] {
	const services: SlotFollowService[] = ["envsync_mcp"];
	if (swarmRendersDashboard(config, runtimeEnv)) services.push("envsync_web");
	return services;
}

/** Swarm name is `<stack>_envsync_web`, for example `envsync_envsync_web`. */
export function hostedWebSwarmServiceName(stackName: string): string {
	return `${stackName}_envsync_web`;
}

export type HostedWebRemovalPlan =
	| { action: "skip"; reason: "not-hosted" | "absent" }
	| { action: "refuse"; service: string }
	| { action: "remove"; service: string };

/**
 * Idempotent removal of one leftover hosted dashboard service.
 * Self-hosted and OSS installs never match. A service whose stack label is not
 * this install is refused, so the delete cannot reach anything else.
 */
export function planHostedWebRemoval(input: {
	config: { deployment_mode?: string | null; services: { stack_name: string } };
	runtimeEnv?: { ENVSYNC_DEPLOYMENT_MODE?: string | null };
	exists: boolean;
	stackNamespace: string | null;
}): HostedWebRemovalPlan {
	if (swarmRendersDashboard(input.config, input.runtimeEnv)) {
		return { action: "skip", reason: "not-hosted" };
	}
	const service = hostedWebSwarmServiceName(input.config.services.stack_name);
	if (!input.exists) return { action: "skip", reason: "absent" };
	if (input.stackNamespace !== input.config.services.stack_name) {
		return { action: "refuse", service };
	}
	return { action: "remove", service };
}

function createSteadyApiDeploymentState(config: DeployConfig, generated: DeployGeneratedState): DeployGeneratedState["deployment"] {
	const deployment = generated.deployment;
	const activeSlot = deployment.active_slot;
	const activeState = deployment.slots[activeSlot];
	if (slotHasApiDeployment(activeState)) {
		return deployment;
	}
	return {
		active_slot: activeSlot,
		previous_slot: "",
		maintenance_mode: deployment.maintenance_mode,
		slots: {
			...deployment.slots,
			[activeSlot]: {
				api_image: config.images.api,
				web_image: config.images.web,
				release_version: config.release.version,
				deployed_at: deployment.slots[activeSlot].deployed_at,
			},
		},
	};
}

export function buildRuntimeEnv(
	config: DeployConfig,
	generated: DeployGeneratedState,
	options?: { setupToken?: string },
): RuntimeEnv {
	const hosts = domainMap(config.domain.root_domain);
	const bucketName = "envsync-bucket";
	const oss = isOssConfig(config);
	const enterprise = !oss;
	const license = config.license ?? {};
	return {
		NODE_ENV: "production",
		ENVSYNC_EDITION: oss ? "oss" : "enterprise",
		// Hosted cloud (`deployment_mode: hosted`) serves the dashboard on Workers.
		// Every other install stays a self-hosted product, not multi-tenant SaaS mode.
		ENVSYNC_DEPLOYMENT_MODE: config.deployment_mode === "hosted" ? "hosted" : "selfhosted",
		SKIP_ROOT_ENV: "1",
		ENVSYNC_MANAGEMENT_ENABLED: oss ? "false" : "true",
		// Landing is Hosted-only; self-host does not ship marketing/signup surface.
		ENVSYNC_LANDING_ENABLED: "false",
		ENVSYNC_SINGLE_ORG_MODE: "true",
		ENFORCE_BETA_DEVICE: "false",
		ENVSYNC_PLAN: "plus",
		// max_orgs from entitlement claims (Phase 4+); no product ENVSYNC_MAX_ORGS (Phase 7)
		// Operator setup token for POST /api/setup/org (Phase 1b).
		ENVSYNC_SETUP_TOKEN: options?.setupToken ?? "",
		ENVSYNC_LICENSE_ENFORCEMENT: oss ? "false" : "true",
		ENVSYNC_LICENSE_MODE: oss ? "none" : "certificate",
		ENVSYNC_LICENSE_BUNDLE_PATH: oss ? "" : "/etc/envsync/license/enterprise-license-bundle.json",
		ENVSYNC_LICENSE_CERT_PATH: oss ? "" : "/etc/envsync/license/enterprise-cert.pem",
		ENVSYNC_LICENSE_KEY_PATH: oss ? "" : "/etc/envsync/license/enterprise-key.pem",
		ENVSYNC_LICENSE_ROOT_CA_CERT_PATH: oss ? "" : "/etc/envsync/license/root-ca.pem",
		ENVSYNC_LICENSE_SERVER_URL: enterprise ? (license.server_url ?? "") : "",
		ENVSYNC_LICENSE_KEY: enterprise ? (license.key ?? "") : "",
		ENVSYNC_INSTALL_FINGERPRINT: enterprise ? (license.install_fingerprint ?? "") : "",
		ENVSYNC_LICENSE_LEASE_TTL_SECONDS: String(license.lease_ttl_seconds ?? 300),
		ENVSYNC_STACK_NAME: config.services.stack_name,
		DB_AUTO_MIGRATE: "false",
		PORT: `${config.services.api_port}`,
		DATABASE_HOST: "postgres",
		DATABASE_PORT: "5432",
		DATABASE_USER: "postgres",
		DATABASE_PASSWORD: "envsync-postgres",
		DATABASE_NAME: "envsync",
		POSTGRES_USER: "postgres",
		POSTGRES_PASSWORD: "envsync-postgres",
		POSTGRES_DB: "envsync",
		S3_BUCKET: bucketName,
		S3_REGION: "us-east-1",
		S3_ACCESS_KEY: "envsync-rustfs",
		S3_SECRET_KEY: generated.secrets.s3_secret_key,
		S3_BUCKET_URL: publicBucketUrl(config, hosts.s3, bucketName),
		S3_ENDPOINT: "http://rustfs:9000",
		REDIS_URL: "redis://redis:6379",
		SMTP_HOST: config.smtp.host,
		SMTP_PORT: `${config.smtp.port}`,
		SMTP_SECURE: `${config.smtp.secure}`,
		SMTP_USER: config.smtp.user,
		SMTP_PASS: config.smtp.pass,
		SMTP_FROM: config.smtp.from,
		ATRIUM_INTERNAL_URL: "http://atrium:8080",
		// Traefik is the only published path to the API. Trust overlay peers so
		// reset limits use the forwarded client. A published API port must leave
		// this empty, or a client can pick the address that the limit uses.
		ENVSYNC_TRUSTED_PROXIES: "10.0.0.0/8,172.16.0.0/12",
		ATRIUM_PUBLIC_URL: publicHttpsUrl(config, hosts.auth),
		ATRIUM_ISSUER: publicHttpsUrl(config, hosts.auth),
		ATRIUM_DB_PASSWORD: generated.secrets.atrium_db_password,
		ATRIUM_MANAGEMENT_CLIENT_ID: config.auth.management_client_id,
		ATRIUM_MANAGEMENT_CLIENT_SECRET: generated.secrets.atrium_management_client_secret,
		ATRIUM_DATA_KEY: generated.secrets.atrium_data_key,
		ATRIUM_WEB_CLIENT_ID: config.auth.web_client_id,
		ATRIUM_WEB_CLIENT_SECRET: generated.secrets.atrium_web_client_secret,
		ATRIUM_CLI_CLIENT_ID: config.auth.cli_client_id,
		ATRIUM_API_CLIENT_ID: config.auth.api_client_id,
		ATRIUM_API_CLIENT_SECRET: generated.secrets.atrium_api_client_secret,
		// Self-host leaves these empty, so renderHostedOAuthUI stays disabled.
		ATRIUM_HOSTED_OAUTH_UI_URL: "",
		ATRIUM_HOSTED_OAUTH_SIGNING_KEY: "",
		ATRIUM_HOSTED_OAUTH_API_SECRET: "",
		ATRIUM_WEB_REDIRECT_URI: publicHttpsUrl(config, hosts.api, "/api/access/web/callback"),
		ATRIUM_WEB_CALLBACK_URL: publicHttpsUrl(config, hosts.app, "/auth/callback"),
		ATRIUM_API_REDIRECT_URI: publicHttpsUrl(config, hosts.api, "/api/access/api/callback"),
		ATRIUM_IMAGE: config.images.atrium,
		// Hosted: the landing site serves `/auth`, so invite emails and bootstrap
		// URLs must point at the marketing origin. Self-host has no landing, but
		// `invite-links.ts` detects that and routes to `/accept-invite/:code` on
		// the dashboard instead — so this value is harmless on self-host and is
		// correct on hosted. See grok review (30 Dec 2026) finding #3.
		LANDING_PAGE_URL: publicHttpsUrl(config, hosts.landing),
		DASHBOARD_URL: publicHttpsUrl(config, hosts.app),
		OPENFGA_API_URL: "http://openfga:8090",
		OPENFGA_STORE_ID: generated.openfga.store_id,
		OPENFGA_MODEL_ID: generated.openfga.model_id,
		OPENFGA_DB_PASSWORD: generated.secrets.openfga_db_password,
		API_URL: publicHttpsUrl(config, hosts.api),
		// API-host aliases. The MCP process ignores this and always serves the root host.
		MCP_API_ALIASES: "true",
		// Added to the loopback and MCP Inspector defaults. Empty keeps those defaults.
		// The API aliases and the MCP host both read this value.
		MCP_ALLOWED_ORIGINS: "",
		// Same values renderAtriumConfig writes under registration.*.
		// Unset and this default are on. "false" turns discovery and Atrium off together.
		MCP_DCR_ENABLED: MCP_DCR_ENABLED_DEFAULT,
		MCP_DCR_REDIRECT_ALLOWLIST: MCP_DCR_REDIRECT_ALLOWLIST_DEFAULT,
		MCP_DCR_RATE_LIMIT_MAX: MCP_DCR_RATE_LIMIT_MAX_DEFAULT,
		MCP_DCR_RATE_LIMIT_WINDOW_MS: MCP_DCR_RATE_LIMIT_WINDOW_MS_DEFAULT,
		SAML_SESSION_SECRET: generated.secrets.saml_session_secret,
		WEB_SESSION_SECRET: generated.secrets.web_session_secret,
		MANAGEMENT_API_URL: oss ? "" : publicHttpsUrl(config, hosts.api, "/api/v1/manage"),
		CLICKSTACK_OPERATOR_EMAIL: generated.clickstack.operator_email,
		CLICKSTACK_OPERATOR_PASSWORD: generated.clickstack.operator_password,
		CLICKSTACK_ACCESS_KEY: generated.clickstack.access_key,
		CLICKSTACK_BROWSER_API_KEY: generated.clickstack.browser_api_key,
		MINIKMS_GRPC_ADDR: "minikms:50051",
		MINIKMS_TLS_ENABLED: "true",
		MINIKMS_TLS_CA_CERT_FILE: "/run/secrets/minikms-grpc-ca-cert",
		MINIKMS_TLS_CLIENT_CERT_FILE: "/run/secrets/minikms-grpc-client-cert",
		MINIKMS_TLS_CLIENT_KEY_FILE: "/run/secrets/minikms-grpc-client-key",
		MINIKMS_DB_USER: "postgres",
		MINIKMS_DB_PASSWORD: generated.secrets.minikms_db_password,
		// Self-hosted Flagsmith. The server key is sealed in miniKMS — only the
		// envelope reference is rendered here, never the key itself.
		FLAGSMITH_API_URL: `http://flagsmith:${FLAGSMITH_PORT}`,
		// Empty when the admin is hidden (expose_admin off): the browser then gets
		// no admin link at all, never the internal flagsmith host.
		FLAGSMITH_ADMIN_URL: flagsmithAdminUrl(config, hosts) ?? "",
		FLAGSMITH_SERVER_KEY_REF: sealedFlagsmithKeyRef(generated.secrets.flagsmith_server_key_ref),
		FLAGSMITH_TIMEOUT_MS: "1500",
		OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-agent:4318",
		OTEL_SERVICE_NAME: "envsync-api",
		OTEL_SDK_DISABLED: "false",
		POSTHOG_KEY: config.analytics?.posthog_key || process.env.POSTHOG_KEY || "",
		POSTHOG_HOST: config.analytics?.posthog_host || process.env.POSTHOG_HOST || "https://eu.i.posthog.com",
		ENVSYNC_POSTHOG_DISABLED: config.analytics?.disabled ? "true" : (process.env.ENVSYNC_POSTHOG_DISABLED || "false"),
		CLICKSTACK_URL: publicHttpsUrl(config, hosts.obs),
		// Is this too hacky? We go Shawn way.
		...(config.vpn?.provider && config.vpn.provider !== "none" && config.vpn.nb_setup_key
			? { NB_SETUP_KEY: config.vpn.nb_setup_key }
			: {}),
	};
}

/**
 * Keys that must follow the generated template. Local deploy.env must not override them.
 * miniKMS TLS stays in lockstep with the stack. FLAGSMITH_ADMIN_URL follows expose_admin,
 * so a previous http://flagsmith:8000/admin/ line cannot outlive a hidden admin (DEV-168).
 * ATRIUM_IMAGE follows config.images.atrium so a local deploy.env pin cannot diverge from the selected image.
 */
export const RUNTIME_ENV_FORCE_FROM_TEMPLATE = new Set([
	"MINIKMS_TLS_ENABLED",
	"MINIKMS_TLS_CA_CERT_FILE",
	"MINIKMS_TLS_CLIENT_CERT_FILE",
	"MINIKMS_TLS_CLIENT_KEY_FILE",
	"FLAGSMITH_ADMIN_URL",
	"ATRIUM_IMAGE",
]);

export function mergeRuntimeEnvLocalFirst(generated: RuntimeEnv, local: RuntimeEnv): {
	env: RuntimeEnv;
	kept: string[];
	added: string[];
	forced: string[];
} {
	const env = { ...generated };
	const kept: string[] = [];
	const added: string[] = [];
	const forced: string[] = [];
	for (const [key, localValue] of Object.entries(local)) {
		if (!(key in generated)) {
			env[key] = localValue;
			added.push(key);
			continue;
		}
		if (generated[key] === localValue) continue;
		if (RUNTIME_ENV_FORCE_FROM_TEMPLATE.has(key)) {
			forced.push(key);
			continue;
		}
		env[key] = localValue;
		kept.push(key);
	}
	return { env, kept, added, forced };
}

function encodeEnvValue(value: string) {
	if (/[\s#"']/.test(value) || value.includes("\n")) {
		return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
	}
	return value;
}

export function renderEnvFile(env: RuntimeEnv) {
	return Object.entries(env)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([key, value]) => `${key}=${encodeEnvValue(value)}`)
		.join("\n") + "\n";
}

export function renderEnvList(values: Record<string, string | number | boolean>, indent = 6) {
	const prefix = " ".repeat(indent);
	return Object.entries(values)
		.map(([key, value]) => `${prefix}- ${JSON.stringify(`${key}=${String(value)}`)}`)
		.join("\n");
}

function yamlQuote(value: string) {
	return JSON.stringify(value);
}

function renderRegistrationBlock(runtimeEnv: RuntimeEnv): string[] {
	const settings = resolveMcpDcrRegistration(runtimeEnv);
	const allowlist = settings.redirectAllowlist.length === 0
		? ["  dcr_redirect_allowlist: []"]
		: ["  dcr_redirect_allowlist:", ...settings.redirectAllowlist.map(entry => `    - ${yamlQuote(entry)}`)];
	return [
		"registration:",
		`  dcr_enabled: ${settings.enabled ? "true" : "false"}`,
		"  cimd_enabled: true",
		...allowlist,
		`  dcr_rate_limit_max: ${settings.rateLimitMax}`,
		`  dcr_rate_limit_window_ms: ${settings.rateLimitWindowMs}`,
	];
}

export function renderAtriumConfig(config: DeployConfig, runtimeEnv: RuntimeEnv) {
	const password = encodeURIComponent(runtimeEnv.ATRIUM_DB_PASSWORD);
	const dsn = `postgres://atrium:${password}@atrium_db:5432/atrium?sslmode=disable`;
	const implicitTls = config.smtp.secure && config.smtp.port === 465;
	const startTls = config.smtp.secure && !implicitTls;
	return [
		"server:",
		"  host: 0.0.0.0",
		"  port: 8080",
		"",
		"database:",
		"  driver: postgres",
		`  dsn: ${yamlQuote(dsn)}`,
		"  migrations: true",
		"",
		"security:",
		`  issuer: ${yamlQuote(runtimeEnv.ATRIUM_ISSUER)}`,
		"  login_identifier: username",
		"  identifier_first: true",
		`  data_key: ${yamlQuote(runtimeEnv.ATRIUM_DATA_KEY)}`,
		"  access_token_format: jwt",
		"  access_token_lifetime: 1h",
		"  refresh_token_lifetime: 168h",
		"  session_lifetime: 168h",
		"  disable_registration: true",
		"  disable_social_registration: false",
		"  # Password reset from the API forwards the caller in X-Forwarded-For.",
		"  # Set trusted_proxies to that API CIDR only when Atrium is not published on the host.",
		"  # Otherwise every reset shares the API address and Atrium stops at 20 per hour.",
		"  mfa:",
		"    issuer: EnvSync",
		...renderHostedOAuthUI(runtimeEnv),
		"",
		...renderRegistrationBlock(runtimeEnv),
		"",
		"management:",
		`  client_id: ${yamlQuote(runtimeEnv.ATRIUM_MANAGEMENT_CLIENT_ID)}`,
		`  client_secret: ${yamlQuote(runtimeEnv.ATRIUM_MANAGEMENT_CLIENT_SECRET)}`,
		"",
		"oidc:",
		// Atrium publishes this list as scopes_supported. token_vault matches the MCP protected-resource metadata.
		// The other names are Atrium's built-in defaults. Setting the key replaces that default list.
		"  supported_scopes:",
		...atriumSupportedScopeLines(),
		"  optional_scopes:",
		...atriumOptionalScopeLines(yamlQuote),
		"",
		...renderAtriumDevice(runtimeEnv),
		"smtp:",
		"  enabled: true",
		`  host: ${yamlQuote(config.smtp.host)}`,
		`  port: ${config.smtp.port}`,
		`  username: ${yamlQuote(config.smtp.user)}`,
		`  password: ${yamlQuote(config.smtp.pass)}`,
		`  from: ${yamlQuote(config.smtp.from)}`,
		`  starttls: ${startTls ? "true" : "false"}`,
		`  implicit_tls: ${implicitTls ? "true" : "false"}`,
		"",
		"email:",
		"  templates_dir: /branding/email",
		"",
		"queue:",
		"  type: memory",
		"",
		// Atrium exports traces only. JSON stdout is what filelog/docker ships to ClickStack.
		"log:",
		"  format: json",
		"",
		"telemetry:",
		"  enabled: true",
		"  service_name: atrium",
		"  otlp_endpoint: http://otel-agent:4318/v1/traces",
		"  insecure: true",
		"  sample_ratio: 1",
		"",
		"org:",
		// MCP login records one org_id. Ship this with an Atrium image that includes the organization selector.
		"  enabled: true",
		"",
		"branding:",
		"  product_name: EnvSync",
		"  login_title: Welcome back",
		"  username_label: Username",
		"  password_label: Password",
		"  submit_label: Continue",
		"  assets_dir: /branding/assets",
		"  logo_file: logo.png",
		"  favicon_file: logo.png",
		'  primary_color: "#3ddc84"',
		'  background_color: "#050507"',
		'  text_color: "#f5f5f6"',
		"  show_register: false",
		"  show_forgot_password: true",
		"  # Landing is not part of this stack. Leave the support URL unset so",
		"  # Atrium keeps its own reset form. A hosted install points that URL",
		"  # at the /auth card, which is the only path reset.html redirects.",
		"  templates: /branding/templates",
		"",
		...renderAtriumSocial(config, runtimeEnv),
		"",
	].join("\n");
}

/** Hosted device sign-in. The CLI opens whatever verification_uri Atrium returns. */
export const HOSTED_DEVICE_VERIFICATION_URI = "https://envsync.cloud/auth?mode=device";

/**
 * Self-host keeps Atrium's `/device` page by omitting `device.verification_uri`.
 * Only an explicit hosted deployment mode points the CLI at the landing card.
 */
export function hostedAtriumDeviceUi(runtimeEnv: RuntimeEnv): boolean {
	return runtimeEnv.ENVSYNC_DEPLOYMENT_MODE === "hosted";
}

function renderAtriumDevice(runtimeEnv: RuntimeEnv): string[] {
	if (!hostedAtriumDeviceUi(runtimeEnv)) return [];
	return [
		"device:",
		`  verification_uri: ${yamlQuote(HOSTED_DEVICE_VERIFICATION_URI)}`,
		"",
	];
}

/**
 * Self-hosted stacks keep Atrium's built-in login and consent pages.
 * Hosted EnvSync opts in by setting ENVSYNC_DEPLOYMENT_MODE=hosted and the
 * three ATRIUM_HOSTED_OAUTH_* values. The URL is the landing /auth card.
 */
export function renderHostedOAuthUI(runtimeEnv: RuntimeEnv): string[] {
	const hosted = runtimeEnv.ENVSYNC_DEPLOYMENT_MODE === "hosted";
	const url = (runtimeEnv.ATRIUM_HOSTED_OAUTH_UI_URL ?? "").trim();
	const signing = (runtimeEnv.ATRIUM_HOSTED_OAUTH_SIGNING_KEY ?? "").trim();
	const secret = (runtimeEnv.ATRIUM_HOSTED_OAUTH_API_SECRET ?? "").trim();
	if (!hosted || !url || !signing || !secret) {
		return ["  hosted_oauth_ui:", "    enabled: false"];
	}
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new Error("ATRIUM_HOSTED_OAUTH_UI_URL must be an absolute https URL");
	}
	const loopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
	if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
		throw new Error("ATRIUM_HOSTED_OAUTH_UI_URL must be https");
	}
	if (signing.length < 32 || secret.length < 32 || signing.includes("CHANGE_ME") || secret.includes("CHANGE_ME")) {
		throw new Error("hosted MCP OAuth UI signing key and API secret must be set");
	}
	return [
		"  hosted_oauth_ui:",
		"    enabled: true",
		`    url: ${yamlQuote(url)}`,
		`    signing_key: ${yamlQuote(signing)}`,
		`    api_secret: ${yamlQuote(secret)}`,
		"    lifetime: 10m",
	];
}

/**
 * Landing /auth URL for a hosted install. Atrium checks `hosted_auth_url`
 * against `social.return_allowlist`, so the value has to be that page and
 * nothing else. A trailing slash or an extra path on LANDING_PAGE_URL does
 * not change the card's path.
 */
function hostedAuthUrl(config: DeployConfig, runtimeEnv: RuntimeEnv): string {
	const landing = runtimeEnv.LANDING_PAGE_URL?.trim() ?? "";
	if (landing) {
		try {
			const url = new URL(landing);
			if (url.protocol === "https:" || url.protocol === "http:") {
				return `${url.origin}/auth`;
			}
		} catch {
			// Fall through to the domain map.
		}
	}
	const hosts = domainMap(config.domain.root_domain);
	return publicHttpsUrl(config, hosts.landing, "/auth");
}

function renderAtriumSocial(config: DeployConfig, runtimeEnv: RuntimeEnv): string[] {
	const lines = ["social:"];
	// Allowlist the landing /auth URL so Atrium will issue a headless ticket
	// there instead of rendering its own HTML. The unified landing auth card
	// is the only legitimate consumer today; expand this list deliberately
	// per environment.
	const hosts = domainMap(config.domain.root_domain);
	const landingAuth = publicHttpsUrl(config, hosts.landing, "/auth");
	const allowlist = [landingAuth];
	// Self-host has no landing card. Leave hosted_auth_url unset so an older
	// Atrium keeps its own pages, and so a self-host config stays valid if a
	// build rejects unknown fields. Hosted Cancel/Back uses the landing URL.
	if (runtimeEnv.ENVSYNC_DEPLOYMENT_MODE === "hosted") {
		const hostedAuth = hostedAuthUrl(config, runtimeEnv);
		lines.push(`  hosted_auth_url: ${yamlQuote(hostedAuth)}`);
		if (!allowlist.includes(hostedAuth)) allowlist.push(hostedAuth);
	}
	lines.push("  return_allowlist:");
	for (const entry of allowlist) lines.push(`    - ${yamlQuote(entry)}`);
	lines.push("  providers:");
	const github = socialProvider("github", "github", "GitHub", config.auth.github_client_id, config.auth.github_client_secret);
	// Microsoft is intentionally absent — product owner refused it. GitHub +
	// Google are the only social providers the unified auth card offers.
	const google = socialProvider("google", "google", "Google", config.auth.google_client_id, config.auth.google_client_secret);
	lines.push(...github, ...google);
	return lines;
}

function socialProvider(id: string, type: string, name: string, clientId?: string, clientSecret?: string): string[] {
	const enabled = Boolean(clientId && clientSecret);
	return [
		`    - id: ${id}`,
		`      type: ${type}`,
		`      name: ${name}`,
		`      enabled: ${enabled ? "true" : "false"}`,
		`      client_id: ${yamlQuote(clientId ?? "")}`,
		`      client_secret: ${yamlQuote(clientSecret ?? "")}`,
	];
}

export function renderAtriumClients(config: DeployConfig, runtimeEnv: RuntimeEnv) {
	const hosts = domainMap(config.domain.root_domain);
	const webRedirectUris = [
		...publicHttpsUrlVariants(config, hosts.api, "/api/access/web/callback"),
		...publicHttpsUrlVariants(config, hosts.app, "/auth/callback"),
		...publicHttpsUrlVariants(config, hosts.app),
		...publicHttpsUrlVariants(config, hosts.landing, "/auth"),
	];
	const postLogout = publicHttpsOriginVariants(config, hosts.app);
	const apiRedirectUris = publicHttpsUrlVariants(config, hosts.api, "/api/access/api/callback");
	return JSON.stringify(
		{
			version: 1,
			users: [],
			clients: [
				{
					id: config.auth.web_client_id,
					secret: runtimeEnv.ATRIUM_WEB_CLIENT_SECRET,
					name: "EnvSync Web",
					redirect_uris: [...new Set(webRedirectUris)],
					post_logout_redirect_uris: [...new Set(postLogout)],
					grant_types: ["authorization_code", "refresh_token", "password"],
					scopes: ["openid", "profile", "email"],
					optional_scopes: [...ATRIUM_WEB_OPTIONAL_SCOPES],
					token_endpoint_auth_method: "client_secret_post",
					dpop_bound_access_tokens: true,
					skip_consent: true,
				},
				{
					id: config.auth.api_client_id,
					secret: runtimeEnv.ATRIUM_API_CLIENT_SECRET,
					name: "EnvSync API",
					redirect_uris: [...new Set(apiRedirectUris)],
					grant_types: ["authorization_code", "refresh_token", "password"],
					scopes: ["openid", "profile", "email"],
					token_endpoint_auth_method: "client_secret_post",
					skip_consent: true,
				},
				{
					id: config.auth.cli_client_id,
					name: "EnvSync CLI",
					redirect_uris: [],
					grant_types: ["urn:ietf:params:oauth:grant-type:device_code"],
					scopes: ["openid", "profile", "email", "token_vault"],
					optional_scopes: [...ATRIUM_CLI_OPTIONAL_SCOPES],
					token_endpoint_auth_method: "none",
					dpop_bound_access_tokens: true,
					skip_consent: false,
				},
			],
			organizations: [],
			consents: [],
			scopes: ATRIUM_SCOPE_CATALOG.map(scope => ({
				name: scope.name,
				label: scope.label,
				optional: true,
				is_default: false,
			})),
			resources: [],
			webhooks: [],
			social_identities: [],
			push_devices: [],
			pairwise_subjects: [],
			signing_keys: [],
		},
		null,
		2,
	) + "\n";
}

export function renderTraefikDynamicConfig(
	config: DeployConfig,
	generated: DeployGeneratedState,
	runtimeEnv?: RuntimeEnv,
) {
	const hosts = domainMap(config.domain.root_domain);
	const activeSlot = generated.deployment.active_slot;
	const apiServiceName = generated.deployment.maintenance_mode ? "envsync-api-maintenance" : "envsync-api";
	// Landing is Hosted-only and runs on Workers, not in this Swarm stack.
	const landingEnabled = false;
	const includeWeb = swarmRendersDashboard(config, runtimeEnv);
	const flagsmithAdminPublic = config.flagsmith?.expose_admin === true;
	const otelAllowedOrigins = [
		...publicHttpsOriginVariants(config, hosts.landing),
		...publicHttpsOriginVariants(config, hosts.app),
	];
	return [
		"http:",
		"  middlewares:",
		"    secure-headers:",
		"      headers:",
		"        browserXssFilter: true",
		"        contentTypeNosniff: true",
		"        forceSTSHeader: true",
		"        stsSeconds: 31536000",
		"    gzip:",
		"      compress: {}",
		"    otel-cors:",
		"      headers:",
		"        accessControlAllowOriginList:",
		...otelAllowedOrigins.map(origin => `          - ${origin}`),
		"        accessControlAllowMethods:",
		"          - POST",
		"          - OPTIONS",
		"        accessControlAllowHeaders:",
		"          - Content-Type",
		"          - content-type",
		"          - Content-Encoding",
		"          - content-encoding",
		"          - Authorization",
		"          - authorization",
		"        accessControlAllowCredentials: true",
		"        accessControlMaxAge: 600",
		"        addVaryHeader: true",
		"  services:",
		"    envsync-api:",
		"      loadBalancer:",
		"        healthCheck:",
		"          path: /health",
		"          interval: 5s",
		"          timeout: 3s",
		"        servers:",
		`          - url: http://${slotServiceName(activeSlot)}:4000`,
		"    envsync-api-blue:",
		"      loadBalancer:",
		"        healthCheck:",
		"          path: /health",
		"          interval: 5s",
		"          timeout: 3s",
		"        servers:",
		"          - url: http://envsync_api_blue:4000",
		"    envsync-api-green:",
		"      loadBalancer:",
		"        healthCheck:",
		"          path: /health",
		"          interval: 5s",
		"          timeout: 3s",
		"        servers:",
		"          - url: http://envsync_api_green:4000",
		"    envsync-api-maintenance:",
		"      loadBalancer:",
		"        servers:",
		"          - url: http://api_maintenance:8080",
		"    envsync-mcp:",
		"      loadBalancer:",
		"        healthCheck:",
		"          path: /health",
		"          interval: 5s",
		"          timeout: 3s",
		"        servers:",
		"          - url: http://envsync_mcp:4000",
		...(landingEnabled ? [
			"    landing:",
			"      loadBalancer:",
			"        servers:",
			"          - url: http://landing_nginx:8080",
		] : []),
		...(includeWeb ? [
			"    web:",
			"      loadBalancer:",
			"        healthCheck:",
			"          path: /healthz",
			"          interval: 5s",
			"          timeout: 3s",
			"        servers:",
			"          - url: http://envsync_web:8080",
		] : []),
		"    clickstack-ui:",
		"      loadBalancer:",
		"        servers:",
		"          - url: http://clickstack:8080",
		"    clickstack-otlp:",
		"      loadBalancer:",
		"        servers:",
		`          - url: http://clickstack:${config.services.clickstack_otlp_http_port}`,
		// The Flagsmith admin is not routed publicly by default (FLG-AC-1).
		...(flagsmithAdminPublic ? [
			"    flagsmith-admin:",
			"      loadBalancer:",
			"        servers:",
			`          - url: http://flagsmith:${FLAGSMITH_PORT}`,
		] : []),
		"  routers:",
		...(landingEnabled ? [
			"    landing-router:",
			`      rule: Host(\`${hosts.landing}\`)`,
			"      service: landing",
			"      entryPoints: [websecure]",
			"      tls:",
			"        certResolver: letsencrypt",
		] : []),
		...(includeWeb ? [
			"    web-router:",
			`      rule: Host(\`${hosts.app}\`)`,
			"      service: web",
			"      entryPoints: [websecure]",
			"      tls:",
			"        certResolver: letsencrypt",
		] : []),
		"    obs-otlp-router:",
		`      rule: Host(\`${hosts.obs}\`) && (PathPrefix(\`/v1/traces\`) || PathPrefix(\`/v1/logs\`) || PathPrefix(\`/v1/metrics\`))`,
		"      service: clickstack-otlp",
		"      middlewares: [otel-cors]",
		"      priority: 100",
		"      entryPoints: [websecure]",
		"      tls:",
		"        certResolver: letsencrypt",
		"    obs-api-router:",
		`      rule: Host(\`${hosts.obs}\`) && PathPrefix(\`/api\`)`,
		"      service: clickstack-ui",
		"      priority: 90",
		"      entryPoints: [websecure]",
		"      tls:",
		"        certResolver: letsencrypt",
		"    obs-ui-router:",
		`      rule: Host(\`${hosts.obs}\`)`,
		"      service: clickstack-ui",
		"      priority: 10",
		"      entryPoints: [websecure]",
		"      tls:",
		"        certResolver: letsencrypt",
		"    api-router:",
		`      rule: Host(\`${hosts.api}\`)`,
		`      service: ${apiServiceName}`,
		"      entryPoints: [websecure]",
		"      tls:",
		"        certResolver: letsencrypt",
		"    mcp-router:",
		`      rule: Host(\`${hosts.mcp}\`)`,
		"      service: envsync-mcp",
		"      entryPoints: [websecure]",
		"      tls:",
		"        certResolver: letsencrypt",
		"    track-router:",
		`      rule: Host(\`${hosts.track}\`)`,
		`      service: ${apiServiceName}`,
		"      entryPoints: [websecure]",
		"      tls:",
		"        certResolver: letsencrypt",
		...(flagsmithAdminPublic ? [
			"    flagsmith-admin-router:",
			`      rule: Host(\`${hosts.flagsmith}\`) && PathPrefix(\`${FLAGSMITH_ADMIN_PATH}\`)`,
			"      service: flagsmith-admin",
			"      entryPoints: [websecure]",
			"      tls:",
			"        certResolver: letsencrypt",
		] : []),
	].join("\n") + "\n";
}

export function renderNginxConf(kind: "landing") {
	return [
		"server {",
		"  listen 8080;",
		"  server_name _;",
		`  root /srv/${kind};`,
		"  index index.html;",
		"  location = /runtime-config.js {",
		"    add_header Cache-Control \"no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0\" always;",
		"    add_header Pragma \"no-cache\" always;",
		"    add_header Expires \"0\" always;",
		"    try_files /runtime-config.js =404;",
		"  }",
		"  location = /index.html {",
		"    add_header Cache-Control \"no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0\" always;",
		"    add_header Pragma \"no-cache\" always;",
		"    add_header Expires \"0\" always;",
		"    try_files /index.html =404;",
		"  }",
		"  location / {",
		"    try_files $uri $uri/ /index.html;",
		"  }",
		"}",
	].join("\n") + "\n";
}

export function renderApiMaintenanceConf() {
	return [
		"server {",
		"  listen 8080;",
		"  server_name _;",
		"  location / {",
		"    default_type application/json;",
		"    add_header Cache-Control \"no-store\" always;",
		"    return 503 '{\"error\":\"Upgrade in progress. Please retry shortly.\"}';",
		"  }",
		"}",
	].join("\n") + "\n";
}

/** The dashboard server follows the active API slot, like the MCP server does. */
export function activeWebImage(config: DeployConfig, deployment: DeployGeneratedState["deployment"]) {
	return deployment.slots[deployment.active_slot].web_image || config.images.web;
}

/** Only what the dashboard server reads. It holds no database, sign-in or miniKMS credentials. */
export function buildWebServiceEnvironment(
	config: DeployConfig,
	generated: DeployGeneratedState,
	runtimeEnv: RuntimeEnv,
): RuntimeEnv {
	const hosts = domainMap(config.domain.root_domain);
	const { active_slot, maintenance_mode, slots } = generated.deployment;
	const browserKey = generated.clickstack.browser_api_key;
	return {
		NODE_ENV: "production",
		PORT: "8080",
		API_URL: runtimeEnv.API_URL,
		// This address skips Traefik, so it has to honor maintenance mode itself.
		API_INTERNAL_URL: maintenance_mode ? "http://api_maintenance:8080" : `http://${slotServiceName(active_slot)}:4000`,
		ATRIUM_ISSUER: runtimeEnv.ATRIUM_ISSUER,
		DASHBOARD_URL: runtimeEnv.DASHBOARD_URL,
		// Hosted sign-in and invite links leave the dashboard for this address.
		LANDING_PAGE_URL: runtimeEnv.LANDING_PAGE_URL,
		REDIS_URL: runtimeEnv.REDIS_URL,
		WEB_SESSION_SECRET: runtimeEnv.WEB_SESSION_SECRET,
		ENVSYNC_DEPLOYMENT_MODE: runtimeEnv.ENVSYNC_DEPLOYMENT_MODE,
		RELEASE_VERSION: slots[active_slot].release_version || config.release.version,
		HYPERDX_URL: publicHttpsUrl(config, hosts.track, "/obs"),
		HYPERDX_API_KEY: browserKey,
		HYPERDX_DISABLED: String(browserKey.length === 0),
		POSTHOG_KEY: runtimeEnv.POSTHOG_KEY,
		// Browsers go through this install's own address instead of PostHog's.
		POSTHOG_HOST: config.analytics?.posthog_host || process.env.POSTHOG_HOST || publicHttpsUrl(config, hosts.track, "/ph"),
		POSTHOG_DISABLED: runtimeEnv.ENVSYNC_POSTHOG_DISABLED,
	};
}

function renderNetutilsService(config: DeployConfig) {
	const netutils = config.netutils;
	if (!netutils?.enabled) return "";
	const forwards = Array.isArray(netutils.forwards) ? netutils.forwards : [];
	if (forwards.length === 0) return "";

	const commands = forwards
		.map(forward => {
			const protocol = forward.protocol ?? "tcp";
			if (protocol === "udp") {
				return `socat UDP-LISTEN:${forward.host_port},fork,reuseaddr UDP:${forward.service}:${forward.service_port} &`;
			}
			return `socat TCP-LISTEN:${forward.host_port},fork,reuseaddr TCP:${forward.service}:${forward.service_port} &`;
		})
		.join("\n          ");

	const ports = forwards
		.map(forward => {
			const protocol = forward.protocol ?? "tcp";
			return `      - target: ${forward.host_port}
      published: ${forward.host_port}
      protocol: ${protocol}
      mode: ingress`;
		})
		.join("\n");

	return `
  netutils:
    image: alpine/socat
${swarmLogging}
    command:
      - sh
      - -c
      - |
          set -eu
          ${commands}
          wait
    ports:
${ports}
    networks: [envsync]`;
}

type VpnProvider = NonNullable<DeployConfig["vpn"]>["provider"];

interface VpnServiceRenderResult {
	serviceBlock: string;
	extraVolumes: string[];
}

const VPN_SERVICE_RENDERERS: Record<VpnProvider, (config: DeployConfig, paths: DeployRenderPaths, runtimeEnv: RuntimeEnv) => VpnServiceRenderResult | null> = {
	none: () => null,
	netbird: renderNetbirdService,
};

function renderNetbirdService(config: DeployConfig, paths: DeployRenderPaths, runtimeEnv: RuntimeEnv): VpnServiceRenderResult {
	const nbSetupKey = runtimeEnv.NB_SETUP_KEY ?? "";
	return {
		serviceBlock: `
  netbird_nginx:
    image: ghcr.io/envsync-cloud/netbird-nginx
${swarmLogging}
    cap_add:
      - NET_ADMIN
      - SYS_ADMIN
      - SYS_RESOURCE
    networks: [envsync]
    environment:
${renderEnvList({ NB_SETUP_KEY: nbSetupKey })}
    volumes:
      - netbird_client:/var/lib/netbird
      - ${paths.nginxVpnConf}:/etc/nginx/nginx.conf:ro`,
		// Adding comment for readability, extra volume below. We gotta do something about too many ` bhaiya.
		extraVolumes: ["netbird_client"],
	};
}

function renderVpnService(config: DeployConfig, paths: DeployRenderPaths, runtimeEnv: RuntimeEnv): VpnServiceRenderResult | null {
	const provider = config.vpn?.provider ?? "none";
	const renderer = VPN_SERVICE_RENDERERS[provider];
	if (!renderer) return null;
	return renderer(config, paths, runtimeEnv);
}

export function renderNginxVpnConf(config: DeployConfig) {
	const domain = config.vpn?.internal_domain ?? "envsync.local";
	return `events {}

stream {
  server {
    listen 5432;
    proxy_pass postgres:5432;
  }
  server {
    listen 6379;
    proxy_pass redis:6379;
  }
  server {
    listen 50051;
    proxy_pass minikms:50051;
  }
  server {
    listen 5544;
    proxy_pass minikms_db:5432;
  }
  server {
    listen 8091;
    proxy_pass openfga:8091;
  }
}

http {
  server {
    listen 80;
    server_name atrium.${domain};
    location / {
      proxy_pass http://atrium:8080/;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
  }
  server {
    listen 80;
    server_name openfga.${domain};
    location / {
      proxy_pass http://openfga:8090/;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
    }
  }
  server {
    listen 80;
    server_name clickstack.${domain};
    location / {
      proxy_pass http://clickstack:8080/;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
    }
  }
  server {
    listen 80;
    server_name rustfs.${domain};
    location / {
      proxy_pass http://rustfs:9001/;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
    }
  }
  server {
    listen 80;
    server_name flagsmith.${domain};
    location / {
      proxy_pass http://flagsmith:${FLAGSMITH_PORT}/;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      # Flagsmith treats X-Forwarded-Proto: https as a secure request. Pin the
      # header to this HTTP listener so a client cannot supply https.
      proxy_set_header X-Forwarded-Proto $scheme;
    }
  }
}
`;
}

export interface OtelAgentOverrides {
	/** External ClickStack OTLP/HTTP endpoint. Falls back to the in-stack ClickStack service. */
	otlpEndpoint?: string;
	/** Ingest key sent as the ClickStack Authorization header. Only used with an external endpoint. */
	ingestKey?: string;
}

/**
 * OTTL statements for otel collector-contrib 0.111.
 * That release accepts double-quoted strings and rejects backtick raw strings.
 * Double-quoted OTTL unescapes a pair of backslashes, so a regex backslash
 * is written twice in the config the collector reads.
 */
export const OTEL_REDACT_SECRET_STATEMENTS = [
	String.raw`replace_pattern(body, "(?i)(api[_-]?key|token|secret|password|authorization)\\s*[:=]\\s*\\S+", "[REDACTED]")`,
	String.raw`replace_pattern(body, "(?i)Bearer\\s+\\S+", "Bearer [REDACTED]")`,
	String.raw`replace_pattern(body, "-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----", "[REDACTED PRIVATE KEY]")`,
	String.raw`replace_pattern(attributes["authorization"], "\\S+", "[REDACTED]") where attributes["authorization"] != nil`,
	String.raw`replace_pattern(attributes["http.request.header.authorization"], "\\S+", "[REDACTED]") where attributes["http.request.header.authorization"] != nil`,
] as const;

/**
 * OTel collector config for the Swarm-global otel-agent.
 *
 * Traces and metrics stay on the OTLP receivers. The logs pipeline also tails the
 * Docker json-file logs of every node (`filelog/docker`), enriches them with Swarm
 * metadata, and scrubs secret-shaped values before export to ClickStack.
 */
export function renderOtelAgentConfig(config: DeployConfig, overrides: OtelAgentOverrides = {}) {
	const externalEndpoint = (overrides.otlpEndpoint ?? "").trim();
	const ingestKey = (overrides.ingestKey ?? "").trim();
	const endpoint = externalEndpoint || `http://clickstack:${config.services.clickstack_otlp_http_port}`;
	return [
		"receivers:",
		"  otlp:",
		"    protocols:",
		"      grpc:",
		"        endpoint: 0.0.0.0:4317",
		"      http:",
		"        endpoint: 0.0.0.0:4318",
		"  filelog/docker:",
		"    include:",
		"      - /var/lib/docker/containers/*/*-json.log",
		"    start_at: beginning",
		"    include_file_path: true",
		"    operators:",
		// Docker json-file parser: {"log":"...","stream":"stdout","time":"..."}
		"      - type: json_parser",
		"        parse_from: body",
		"        on_error: send",
		"        timestamp:",
		"          parse_from: attributes.time",
		"          layout: \"%Y-%m-%dT%H:%M:%S.%LZ\"",
		"      - type: move",
		"        from: attributes.log",
		"        to: body",
		"        if: attributes.log != nil",
		"      - type: move",
		"        from: attributes.stream",
		"        to: attributes[\"log.iostream\"]",
		"        if: attributes.stream != nil",
		"      - type: regex_parser",
		"        parse_from: attributes[\"file.path\"]",
		"        parse_to: attributes",
		"        on_error: send",
		"        regex: '/var/lib/docker/containers/(?P<container_id>[^/]+)/'",
		"processors:",
		"  batch: {}",
		"  resource:",
		"    attributes:",
		"      - key: deployment.environment",
		"        value: production",
		"        action: upsert",
		"  resourcedetection:",
		"    detectors: [system]",
		"    system:",
		"      hostname_sources: [os]",
		"  transform/swarm_enrich:",
		"    log_statements:",
		"      - context: log",
		"        statements:",
		"          - 'set(attributes[\"container.id\"], attributes[\"container_id\"]) where attributes[\"container_id\"] != nil'",
		"          - 'set(attributes[\"service.name\"], attributes[\"com.docker.swarm.service.name\"]) where attributes[\"com.docker.swarm.service.name\"] != nil'",
		"          - 'set(attributes[\"service.name\"], attributes[\"container.name\"]) where attributes[\"service.name\"] == nil and attributes[\"container.name\"] != nil'",
		"          - 'set(attributes[\"service.name\"], attributes[\"container.id\"]) where attributes[\"service.name\"] == nil'",
		"          - 'set(attributes[\"host.name\"], resource.attributes[\"host.name\"]) where resource.attributes[\"host.name\"] != nil'",
		"  transform/redact_secrets:",
		"    error_mode: ignore",
		"    log_statements:",
		"      - context: log",
		"        statements:",
		// Scrub secret-shaped values. Quotes are doubled OTTL strings, not backticks.
		...OTEL_REDACT_SECRET_STATEMENTS.map(statement => `          - '${statement}'`),
		"exporters:",
		"  otlphttp/clickstack:",
		`    endpoint: ${endpoint}`,
		...(externalEndpoint && ingestKey
			? ["    headers:", `      Authorization: ${ingestKey}`]
			: []),
		"service:",
		"  pipelines:",
		"    traces:",
		"      receivers: [otlp]",
		"      processors: [resourcedetection, resource, batch]",
		"      exporters: [otlphttp/clickstack]",
		"    logs:",
		"      receivers: [otlp, filelog/docker]",
		"      processors: [resourcedetection, resource, transform/swarm_enrich, transform/redact_secrets, batch]",
		"      exporters: [otlphttp/clickstack]",
		"    metrics:",
		"      receivers: [otlp]",
		"      processors: [resourcedetection, resource, batch]",
		"      exporters: [otlphttp/clickstack]",
	].join("\n") + "\n";
}

export function renderClickstackClickHouseConfig() {
	return [
		"<clickhouse>",
		"  <listen_host>0.0.0.0</listen_host>",
		"  <listen_try>1</listen_try>",
		"</clickhouse>",
	].join("\n") + "\n";
}

/** API container env. Root and session-signing private keys are never included. */
export function buildApiServiceEnvironment(
	runtimeEnv: RuntimeEnv,
	overrides: RuntimeEnv = {},
): RuntimeEnv {
	const { WEB_SESSION_SECRET: _webOnly, ...apiEnv } = runtimeEnv;
	return omitProtectedEnv({
		...apiEnv,
		OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-agent:4318",
		ATRIUM_INTERNAL_URL: "http://atrium:8080",
		OPENFGA_API_URL: "http://openfga:8090",
		MINIKMS_GRPC_ADDR: "minikms:50051",
		S3_ENDPOINT: "http://rustfs:9000",
		...overrides,
	});
}

function swarmPgHealthcheck(user: string, database: string) {
	return [
		"    healthcheck:",
		`      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U ${user} -d ${database}"]`,
		"      interval: 5s",
		"      timeout: 5s",
		"      retries: 20",
		"      start_period: 10s",
	].join("\n");
}

function swarmRedisHealthcheck() {
	return [
		"    healthcheck:",
		`      test: ["CMD", "redis-cli", "ping"]`,
		"      interval: 5s",
		"      timeout: 5s",
		"      retries: 20",
		"      start_period: 5s",
	].join("\n");
}

export function renderStack(
	config: DeployConfig,
	runtimeEnv: RuntimeEnv,
	generated: DeployGeneratedState,
	mode: DeployRenderMode,
	paths: DeployRenderPaths,
) {
	const hosts = domainMap(config.domain.root_domain);
	const includeRuntimeInfra = mode !== "base";
	const includeAppServices = mode === "full";
	const includeWeb = includeAppServices && swarmRendersDashboard(config, runtimeEnv);
	const landingEnabled = false;
	const managementEnabled = !isOssConfig(config);
	// License mount is enterprise (management), not tied to landing.
	const apiVolumeLines = [
		managementEnabled ? "      - /etc/envsync/license:/etc/envsync/license:ro" : "",
		`      - ${paths.deployRoot}/minikms-grpc-ca-cert.pem:/run/secrets/minikms-grpc-ca-cert:ro`,
		`      - ${paths.deployRoot}/minikms-grpc-client-cert.pem:/run/secrets/minikms-grpc-client-cert:ro`,
	].filter(Boolean);
	const apiLicenseVolume = `\n    volumes:\n${apiVolumeLines.join("\n")}`;
	const apiSecretBlock = renderServiceSecretBlock("api");
	const deployment = createSteadyApiDeploymentState(config, generated);
	const stackName = config.services.stack_name;
	const configName = (logical: string, filePath: string) =>
		swarmConfigObjectName(stackName, logical, filePath, config.release.version);
	const s3RouterName = `${stackName}-s3-router`;
	const s3ServiceName = `${stackName}-s3-service`;
	const s3ConsoleRouterName = `${stackName}-s3-console-router`;
	const s3ConsoleServiceName = `${stackName}-s3-console-service`;
	const netutilsService = renderNetutilsService(config);
	const vpnResult = renderVpnService(config, paths, runtimeEnv);
	const apiEnvironment = buildApiServiceEnvironment(runtimeEnv, {
		S3_BUCKET_URL: publicBucketUrl(config, hosts.s3, runtimeEnv.S3_BUCKET),
	});
	const mcpEnvironment = {
		...apiEnvironment,
		OTEL_SERVICE_NAME: "envsync-mcp",
		// This process is mcp.<domain>. Root is MCP. /token_vault is Token Vault.
		// The API service keeps the /api/mcp aliases and does not set these discovery paths.
		// MCP_ALLOWED_ORIGINS is on both services via the shared runtime env.
		MCP_PUBLIC_BASE_URL: publicHttpsUrl(config, hosts.mcp),
		MCP_RESOURCE_PATH: "/",
		MCP_TOKEN_VAULT_RESOURCE_PATH: "/token_vault",
	};
	const mcpImage = deployment.slots[deployment.active_slot].api_image || config.images.api;
	const protectedServices: ProtectedService[] = [];
	if (includeRuntimeInfra) protectedServices.push("minikms");
	if (includeAppServices) protectedServices.push("api");
	const swarmSecretsBlock = renderSwarmSecretsBlock(stackName, protectedServices);

	return `
version: "3.9"
services:
  traefik:
    image: ${config.images.traefik}
${swarmLogging}
    command:
      - --providers.swarm=true
      - --providers.swarm.endpoint=unix:///var/run/docker.sock
      - --providers.swarm.exposedByDefault=false
      - --providers.file.filename=/etc/traefik/dynamic/traefik-dynamic.yaml
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entryPoint.to=websecure
      - --entrypoints.web.http.redirections.entryPoint.scheme=https
      - --entrypoints.web.http.redirections.entryPoint.permanent=true
      - --entrypoints.websecure.address=:443
      - --certificatesresolvers.letsencrypt.acme.email=${config.domain.acme_email}
      - --certificatesresolvers.letsencrypt.acme.storage=/var/lib/traefik/acme.json
      - --certificatesresolvers.letsencrypt.acme.httpchallenge=true
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
    ports:
      - target: 80
        published: ${config.services.public_http_port}
        protocol: tcp
        mode: host
      - target: 443
        published: ${config.services.public_https_port}
        protocol: tcp
        mode: host
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - ${paths.traefikStateRoot}:/var/lib/traefik
      - ${paths.deployRoot}:/etc/traefik/dynamic:ro
    networks: [envsync]

  postgres:
    image: ${POSTGRES_IMAGE}
${swarmLogging}
    environment:
${renderEnvList({
		POSTGRES_USER: "postgres",
		POSTGRES_PASSWORD: "envsync-postgres",
		POSTGRES_DB: "envsync",
	})}
    volumes:
      - postgres_data:/var/lib/postgresql/data
${swarmPgHealthcheck("postgres", "envsync")}
    networks: [envsync]

  redis:
    image: ${REDIS_IMAGE}
${swarmLogging}
    volumes:
      - redis_data:/data
${swarmRedisHealthcheck()}
    networks: [envsync]

  rustfs:
    image: ${RUSTFS_IMAGE}
${swarmLogging}
    environment:
${renderEnvList({
		RUSTFS_DATA_DIR: "/data",
		RUSTFS_ACCESS_KEY: "envsync-rustfs",
		RUSTFS_SECRET_KEY: runtimeEnv.S3_SECRET_KEY,
		RUSTFS_CONSOLE_ENABLE: "true",
	})}
    volumes:
      - rustfs_data:/data
    networks: [envsync]
    deploy:
      labels:
        - traefik.enable=true
        - traefik.http.routers.${s3RouterName}.rule=Host(\`${hosts.s3}\`)
        - traefik.http.routers.${s3RouterName}.entrypoints=websecure
        - traefik.http.routers.${s3RouterName}.tls.certresolver=letsencrypt
        - traefik.http.routers.${s3RouterName}.service=${s3ServiceName}
        - traefik.http.services.${s3ServiceName}.loadbalancer.server.port=9000
        - traefik.http.routers.${s3ConsoleRouterName}.rule=Host(\`${hosts.s3Console}\`)
        - traefik.http.routers.${s3ConsoleRouterName}.entrypoints=websecure
        - traefik.http.routers.${s3ConsoleRouterName}.tls.certresolver=letsencrypt
        - traefik.http.routers.${s3ConsoleRouterName}.service=${s3ConsoleServiceName}
        - traefik.http.services.${s3ConsoleServiceName}.loadbalancer.server.port=9001

  atrium_db:
    image: ${POSTGRES_IMAGE}
${swarmLogging}
    environment:
${renderEnvList({
		POSTGRES_USER: "atrium",
		POSTGRES_PASSWORD: runtimeEnv.ATRIUM_DB_PASSWORD,
		POSTGRES_DB: "atrium",
	})}
    volumes:
      - atrium_db_data:/var/lib/postgresql/data
${swarmPgHealthcheck("atrium", "atrium")}
    networks: [envsync]
${includeRuntimeInfra ? `
  atrium:
    image: ${config.images.atrium}
${swarmLogging}
    configs:
      - source: atrium_config
        target: /app/config.yaml
    volumes:
      - ${paths.deployRoot}/atrium-branding/templates:/branding/templates:ro
      - ${paths.deployRoot}/atrium-branding/assets:/branding/assets:ro
      - ${paths.deployRoot}/atrium-branding/email:/branding/email:ro
      - ${atriumHealthcheckHostPath(paths.deployRoot)}:/busybox:ro
    healthcheck:
      test: ["CMD", "/busybox", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/health"]
      interval: 5s
      timeout: 3s
      retries: 3
      start_period: 40s
    networks: [envsync]
    deploy:
${renderStartFirstDeploy(ATRIUM_REPLICAS)}
      labels:
        - traefik.enable=true
        - traefik.http.routers.atrium.rule=Host(\`${hosts.auth}\`)
        - traefik.http.routers.atrium.entrypoints=websecure
        - traefik.http.routers.atrium.tls.certresolver=letsencrypt
        - traefik.http.services.atrium.loadbalancer.server.port=8080

  atrium_seed:
    image: curlimages/curl:8.10.1
${swarmLogging}
    environment:
${renderEnvList({
		ATRIUM_MANAGEMENT_CLIENT_ID: runtimeEnv.ATRIUM_MANAGEMENT_CLIENT_ID,
		ATRIUM_MANAGEMENT_CLIENT_SECRET: runtimeEnv.ATRIUM_MANAGEMENT_CLIENT_SECRET,
		ATRIUM_WEB_CLIENT_ID: config.auth.web_client_id,
		ATRIUM_CLI_CLIENT_ID: config.auth.cli_client_id,
	})}
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
${renderAtriumSeedScript().replace(/\n$/, "").split("\n").map(line => (line.length === 0 ? "" : `        ${line}`)).join("\n")}
    configs:
      - source: atrium_clients
        target: /clients.json
    networks: [envsync]
    deploy:
      restart_policy:
        condition: none` : ""}

  openfga_db:
    image: ${POSTGRES_IMAGE}
${swarmLogging}
    environment:
${renderEnvList({
		POSTGRES_USER: "openfga",
		POSTGRES_PASSWORD: runtimeEnv.OPENFGA_DB_PASSWORD,
		POSTGRES_DB: "openfga",
	})}
    volumes:
      - openfga_db_data:/var/lib/postgresql/data
${swarmPgHealthcheck("openfga", "openfga")}
    networks: [envsync]
${includeRuntimeInfra ? `
  openfga:
    image: openfga/openfga:v1.12.0
${swarmLogging}
    command: run
    environment:
${renderEnvList({
		OPENFGA_DATASTORE_ENGINE: "postgres",
		OPENFGA_DATASTORE_URI: `postgres://openfga:${runtimeEnv.OPENFGA_DB_PASSWORD}@openfga_db:5432/openfga?sslmode=disable`,
		OPENFGA_HTTP_ADDR: "0.0.0.0:8090",
		OPENFGA_GRPC_ADDR: "0.0.0.0:8091",
	})}
    networks: [envsync]` : ""}

  minikms_db:
    image: ${POSTGRES_IMAGE}
${swarmLogging}
    environment:
${renderEnvList({
		POSTGRES_USER: "postgres",
		POSTGRES_PASSWORD: runtimeEnv.MINIKMS_DB_PASSWORD,
		POSTGRES_DB: "minikms",
	})}
    volumes:
      - minikms_db_data:/var/lib/postgresql/data
${swarmPgHealthcheck("postgres", "minikms")}
    networks: [envsync]
${includeRuntimeInfra ? `
  minikms:
    image: ${MINIKMS_IMAGE}
${swarmLogging}
    entrypoint: ["/bin/sh", "-c"]
    command:
      - umask 077 && cp /run/secrets/minikms-root-key /tmp/minikms-root-key && cp /run/secrets/minikms-root-ca-key /tmp/minikms-root-ca-key && chmod 600 /tmp/minikms-root-key /tmp/minikms-root-ca-key && exec minikms
    environment:
${renderEnvList({
		MINIKMS_ROOT_KEY_FILE: "/tmp/minikms-root-key",
		MINIKMS_SESSION_SIGNING_KEY_FILE: "/run/secrets/minikms-session-signing-key",
		MINIKMS_ROOT_CA_CERT_FILE: "/run/secrets/minikms-root-ca-cert",
		MINIKMS_ROOT_CA_KEY_FILE: "/tmp/minikms-root-ca-key",
		MINIKMS_DB_URL: `postgres://postgres:${runtimeEnv.MINIKMS_DB_PASSWORD}@minikms_db:5432/minikms?sslmode=disable`,
		MINIKMS_REDIS_URL: "redis://redis:6379",
		MINIKMS_GRPC_ADDR: "0.0.0.0:50051",
		...minikmsRateLimitEnvironment(runtimeEnv),
		// 0.2.0-rc.4 refreshes the org admin session on CreateOrgCA with TLS on.
		// MINIKMS_ALLOW_INSECURE only permits a plaintext listener and is not set here.
		MINIKMS_TLS_ENABLED: "true",
		MINIKMS_TLS_CERT: "/run/secrets/minikms-grpc-server-cert",
		MINIKMS_TLS_KEY: "/run/secrets/minikms-grpc-server-key",
		MINIKMS_TLS_CA_FILE: "/run/secrets/minikms-grpc-ca-cert",
		...minikmsDpopEnvironment(runtimeEnv),
		...minikmsHybridKemEnvironment(runtimeEnv),
	})}
${renderServiceSecretBlock("minikms")}
    volumes:
      - ${paths.deployRoot}/minikms-root-ca-cert.pem:/run/secrets/minikms-root-ca-cert:ro
      - ${paths.deployRoot}/minikms-grpc-ca-cert.pem:/run/secrets/minikms-grpc-ca-cert:ro
      - ${paths.deployRoot}/minikms-grpc-server-cert.pem:/run/secrets/minikms-grpc-server-cert:ro
      - ${paths.deployRoot}/minikms-grpc-client-cert.pem:/run/secrets/minikms-grpc-client-cert:ro
    healthcheck:
      test: ["CMD-SHELL", "nc -z 127.0.0.1 50051"]
      interval: 5s
      timeout: 3s
      retries: 3
      start_period: 20s
    stop_grace_period: ${MINIKMS_STOP_GRACE_PERIOD}
    networks: [envsync]
    deploy:
${renderStartFirstDeploy(MINIKMS_REPLICAS)}` : ""}

  flagsmith_db:
    image: ${POSTGRES_IMAGE}
${swarmLogging}
    environment:
${renderEnvList({
		POSTGRES_USER: "flagsmith",
		POSTGRES_PASSWORD: flagsmithDbPassword(generated),
		POSTGRES_DB: "flagsmith",
	})}
    volumes:
      - flagsmith_db_data:/var/lib/postgresql/data
${swarmPgHealthcheck("flagsmith", "flagsmith")}
    networks: [envsync]
${includeRuntimeInfra ? `
  flagsmith:
    image: ${config.images.flagsmith ?? FLAGSMITH_IMAGE}
${swarmLogging}
    environment:
${renderEnvList({
		// Flagsmith's own database — never the EnvSync Postgres.
		DATABASE_URL: `postgres://flagsmith:${encodeURIComponent(flagsmithDbPassword(generated))}@flagsmith_db:5432/flagsmith?sslmode=disable`,
		DJANGO_ALLOWED_HOSTS: "*",
		ENV: "production",
		ENABLE_ADMIN: "true",
		LOG_FORMAT: "json",
		ACCESS_LOG_LOCATION: "-",
		OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-agent:4318",
		OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf",
		OTEL_SERVICE_NAME: "flagsmith",
		OTEL_TRACING_EXCLUDED_URL_PATHS: "health",
	})}
    healthcheck:
      test: ${JSON.stringify(FLAGSMITH_HEALTHCHECK_TEST)}
      interval: 5s
      timeout: 5s
      retries: 20
      start_period: 30s
    networks: [envsync]
    deploy:
      restart_policy:
        condition: any` : ""}

  clickstack:
    image: ${config.images.clickstack}
${swarmLogging}
    environment:
${renderEnvList({
		HYPERDX_APP_URL: publicHttpsUrl(config, hosts.obs),
		HYPERDX_API_URL: publicHttpsUrl(config, hosts.obs),
		FRONTEND_URL: publicHttpsUrl(config, hosts.obs),
	})}
    volumes:
      - clickstack_data:/data/db
      - clickstack_ch_data:/var/lib/clickhouse
      - clickstack_ch_logs:/var/log/clickhouse-server
    configs:
      - source: clickstack_clickhouse_conf
        target: /etc/clickhouse-server/config.d/envsync-listen-host.xml
    networks: [envsync]
    healthcheck:
      disable: true

  otel-agent:
    image: ${config.images.otel_agent}
${swarmLogging}
    command: ["--config=/etc/otel-agent.yaml"]
    configs:
      - source: otel_agent_conf
        target: /etc/otel-agent.yaml
    volumes:
      - /var/lib/docker/containers:/var/lib/docker/containers:ro
      - /var/run/docker.sock:/var/run/docker.sock:ro
    networks: [envsync]
    deploy:
      mode: global
${includeAppServices ? `

  api_maintenance:
    image: nginx:1.27-alpine
${swarmLogging}
    configs:
      - source: nginx_api_maintenance_conf
        target: /etc/nginx/conf.d/default.conf
    networks: [envsync]

${landingEnabled ? `
  landing_nginx:
    image: nginx:1.27-alpine
${swarmLogging}
    configs:
      - source: nginx_landing_conf
        target: /etc/nginx/conf.d/default.conf
    volumes:
      - ${paths.releasesRoot}/landing/current:/srv/landing:ro
    networks: [envsync]` : ""}

${includeWeb ? `  envsync_web:
    image: ${activeWebImage(config, deployment)}
${swarmLogging}
    environment:
${renderEnvList(buildWebServiceEnvironment(config, { ...generated, deployment }, runtimeEnv))}
    networks: [envsync]
    deploy:
${renderStartFirstDeploy(1)}
` : ""}
  envsync_mcp:
    image: ${mcpImage}
${swarmLogging}
    command: ["bun", "run", "src/entrypoint.mcp.ts"]
    environment:
${renderEnvList(mcpEnvironment)}
${apiLicenseVolume}
${apiSecretBlock}
    networks: [envsync]
    healthcheck:
      disable: true
    deploy:
      replicas: 1

  envsync_api_blue:
    image: ${deployment.slots.blue.api_image || config.images.api}
${swarmLogging}
    environment:
${renderEnvList({
		...apiEnvironment,
		ENVSYNC_DEPLOY_SLOT: "blue",
		ENVSYNC_DEPLOY_RELEASE_VERSION: deployment.slots.blue.release_version || config.release.version,
	})}
${apiLicenseVolume}
${apiSecretBlock}
    networks: [envsync]
    healthcheck:
      disable: true
    deploy:
      replicas: ${slotHasApiDeployment(deployment.slots.blue) ? 1 : 0}

  envsync_api_green:
    image: ${deployment.slots.green.api_image || config.images.api}
${swarmLogging}
    environment:
${renderEnvList({
		...apiEnvironment,
		ENVSYNC_DEPLOY_SLOT: "green",
		ENVSYNC_DEPLOY_RELEASE_VERSION: deployment.slots.green.release_version || config.release.version,
	})}
${apiLicenseVolume}
${apiSecretBlock}
    networks: [envsync]
    healthcheck:
      disable: true
    deploy:
      replicas: ${slotHasApiDeployment(deployment.slots.green) ? 1 : 0}` : ""}${netutilsService}${vpnResult?.serviceBlock ?? ""}

networks:
  envsync:
    driver: overlay
    attachable: true

volumes:
  postgres_data:
  redis_data:
  rustfs_data:
  atrium_db_data:
  openfga_db_data:
  minikms_db_data:
  flagsmith_db_data:
  clickstack_data:
  clickstack_ch_data:
  clickstack_ch_logs:
  ${vpnResult?.extraVolumes.map(v => `
  ${v}:`).join("") ?? ""}

configs:
  atrium_config:
    name: ${configName("atrium_config", paths.atriumConfigFile)}
    file: ${paths.atriumConfigFile}
  atrium_clients:
    name: ${configName("atrium_clients", paths.atriumClientsFile)}
    file: ${paths.atriumClientsFile}
  clickstack_clickhouse_conf:
    name: ${configName("clickstack_clickhouse_conf", paths.clickstackClickhouseConf)}
    file: ${paths.clickstackClickhouseConf}
  otel_agent_conf:
    name: ${configName("otel_agent_conf", paths.otelAgentConf)}
    file: ${paths.otelAgentConf}
${landingEnabled ? `  nginx_landing_conf:
    name: ${configName("nginx_landing_conf", paths.nginxLandingConf)}
    file: ${paths.nginxLandingConf}
` : ""}
  nginx_api_maintenance_conf:
    name: ${configName("nginx_api_maintenance_conf", paths.nginxApiMaintenanceConf)}
    file: ${paths.nginxApiMaintenanceConf}
${swarmSecretsBlock ? `\n${swarmSecretsBlock}\n` : ""}`.trimStart();
}
