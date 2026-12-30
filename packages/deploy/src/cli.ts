import { createHash, generateKeyPairSync, randomBytes, randomInt } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import chalk from "chalk";
import YAML from "yaml";
import { formatDeploymentPlan, loadDeploymentPlanFromFile } from "@envsync-cloud/deploy-core";
import * as renderHelpers from "./render";
import {
	apiMigrationCommandFailure,
	migrationProcessFailure,
	pendingMigrationWhileHeadUnchanged,
	type ApiMigrationCommandResult,
} from "./api-upgrade-migration";
import { assertDeployReleaseVersion, DEPLOY_RELEASE_VERSION_RE } from "./release-version";
import { parseReplicaHealth, type ServiceHealth } from "./replica-health";
import {
	ROLLING_INSPECT_FORMAT,
	ROLLING_SETTLE_OBSERVATIONS,
	ROLLING_UPDATE_WAIT_SECONDS,
	classifyUpdateState,
	evaluateDataPlaneUpdate,
	evaluateRollingService,
	imageReferenceMatches,
	parseRollingInspect,
	rollingSpecMismatches,
	type ObservedRollingService,
	type RollingDecision,
	type RollingServiceName,
} from "./rolling-update";
import * as staticBundleHelpers from "./static-bundle";
import * as orgSetup from "./org-setup";
import { generateMinikmsGrpcTlsPemSet, PRIVATE_KEY_FILE_MODE, writePrivateKeyFile } from "./minikms-tls";
import {
	applyProtectedFileRestore,
	enforceProtectedMaterialModes,
	materialById,
	migrateLegacySecretFiles,
	omitProtectedEnv,
	planProtectedFileRestore,
	planSwarmSecretSync,
	PROTECTED_ENV_KEYS,
	PROTECTED_MATERIAL,
	PROTECTED_MATERIAL_ARCHIVE_DIR,
	PROTECTED_SECRET_FILE_MODE,
	readExistingMaterial,
	redactProtectedConfigSecrets,
	removeLegacySecretFiles,
	type ProtectedSecretRef,
	writeProtectedMaterialFile,
} from "./protected-secrets";
import {
	assertBackupMode,
	assertIncludeKeysAllowed,
	decryptBackup,
	DEFAULT_SNAPSHOT_RETENTION_DAYS,
	ensurePrivateDir,
	identityPathForArchive,
	isAgeCiphertext,
	pruneUpgradeSnapshots,
	removeSealedSnapshot,
	sealPlaintextArchiveFile,
	sealPlaintextBackupArchives,
	sealPlaintextFile,
	sealPlaintextUpgradeDumps,
} from "./backup-archive";
import {
	assertDistinctExportKeysPaths,
	type KeyBundleFile,
	privateKeyMaterials,
	readKeyBundleEntries,
	resolveRestoreKeys,
	restoreKeyFiles,
	sealKeyBundle,
	stageDataBackup,
} from "./key-bundle";
import {
	DEPLOY_DATA_PLANE_TIMEOUT_SECONDS,
	REDIS_PING_COMMAND,
	deployDataPlaneWaits,
	deployRuntimeWaits,
	pgIsReadyCommand,
	shouldStageInfraFirst,
	waitForLabeledProbes,
} from "./readiness";

// Edition is forced by package entrypoints:
// - packages/deploy/src/index.ts → oss
// - packages/deploy-cli/src/index.ts → enterprise
// Default here is enterprise only for direct `bun run src/cli.ts` in monorepo EE workflows.
if (!process.env.ENVSYNC_DEPLOY_FORCE_EDITION) {
	process.env.ENVSYNC_DEPLOY_FORCE_EDITION =
		process.env.npm_package_name === "@envsync-cloud/deploy" ? "oss" : "enterprise";
}

interface DeployConfig {
	edition?: "oss" | "enterprise";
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
		recipients?: string[];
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
		snapshot_retention_days: number;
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
	license?: {
		server_url?: string;
		key?: string;
		install_fingerprint?: string;
		certificate_bundle_file?: string;
		lease_ttl_seconds?: number;
		certificate_validity_days?: number;
	};
	analytics?: {
		posthog_key?: string;
		posthog_host?: string;
		disabled?: boolean;
	};
	release_channel?: string;
}

interface DeployGeneratedState {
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
		flagsmith_db_password: string;
		flagsmith_server_key_ref: string;
		protected_secrets?: ProtectedSecretRef[];
	};
	bootstrap: {
		completed_at: string;
	};
}

interface InternalState {
	config: DeployConfig;
	generated: DeployGeneratedState;
}

type ApiSlot = "blue" | "green";
type ApiSlotState = {
	api_image: string;
	release_version: string;
	deployed_at: string;
};
type RuntimeEnv = Record<string, string>;
type CommandOptions = {
	dryRun: boolean;
	force: boolean;
	insecureUnencrypted: boolean;
	includeKeys: boolean;
	identityPath?: string;
	keysBundlePath?: string;
	keysIdentityPath?: string;
	outputPath?: string;
};
type NetutilsForward = {
	service: string;
	service_port: number;
	host_port: number;
	protocol: "tcp" | "udp";
};
type NetutilsExposeAllSpec = {
	service: string;
	service_port: number;
	protocol: "tcp" | "udp";
};

const NETUTILS_EXPOSE_ALL_START_PORT = 15000;
const NETUTILS_EXPOSE_ALL_PORTS: readonly NetutilsExposeAllSpec[] = [
	{ service: "postgres", service_port: 5432, protocol: "tcp" },
	{ service: "envsync_api_blue", service_port: 4000, protocol: "tcp" },
	{ service: "envsync_api_green", service_port: 4000, protocol: "tcp" },
	{ service: "atrium", service_port: 8080, protocol: "tcp" },
	{ service: "openfga", service_port: 8090, protocol: "tcp" },
	{ service: "minikms", service_port: 50051, protocol: "tcp" },
	{ service: "atrium_db", service_port: 5432, protocol: "tcp" },
	{ service: "openfga_db", service_port: 5432, protocol: "tcp" },
	{ service: "minikms_db", service_port: 5432, protocol: "tcp" },
	{ service: "redis", service_port: 6379, protocol: "tcp" },
	{ service: "rustfs", service_port: 9000, protocol: "tcp" },
	{ service: "rustfs", service_port: 9001, protocol: "tcp" },
	{ service: "clickstack", service_port: 8080, protocol: "tcp" },
	{ service: "otel-agent", service_port: 4317, protocol: "tcp" },
	{ service: "otel-agent", service_port: 4318, protocol: "tcp" },
	{ service: "traefik", service_port: 80, protocol: "tcp" },
	{ service: "traefik", service_port: 443, protocol: "tcp" },
	{ service: "web_nginx", service_port: 80, protocol: "tcp" },
	{ service: "landing_nginx", service_port: 80, protocol: "tcp" },
	{ service: "api_maintenance", service_port: 80, protocol: "tcp" },
] as const;
type WireguardPeer = {
	public_key: string;
	allowed_ip: string;
	added_at: string;
};
type WireguardState = {
	private_key: string;
	public_key: string;
	listen_port: number;
	network: string;
	server_ip: string;
	peers: WireguardPeer[];
};
type DockerServicePort = {
	PublishedPort?: number;
	TargetPort?: number;
	Protocol?: string;
	PublishMode?: string;
};
type DockerTaskInspect = {
	NetworksAttachments?: Array<{
		Network?: {
			Spec?: {
				Name?: string;
			};
		};
		Addresses?: string[];
	}>;
	Status?: {
		ContainerStatus?: {
			ContainerID?: string;
		};
	};
};
type EnterpriseLicenseCertificateBundle = {
	certificate_pem: string;
	private_key_pem: string;
	root_ca_pem: string;
	serial_hex: string;
	certificate_fingerprint_sha256: string;
	root_ca_fingerprint_sha256: string;
	issued_at: string;
	expires_at: string;
	metadata: {
		license_key_hash: string;
		install_fingerprint: string;
		stack_name: string;
		root_domain: string;
		edition: "enterprise";
	};
};

const HOST_ROOT = process.env.ENVSYNC_HOST_ROOT ?? "/opt/envsync";
const ETC_ROOT = process.env.ENVSYNC_ETC_ROOT ?? "/etc/envsync";
const TRAEFIK_STATE_ROOT = process.env.ENVSYNC_TRAEFIK_STATE_ROOT ?? "/var/lib/envsync/traefik";
const DEPLOY_ROOT = path.join(HOST_ROOT, "deploy");
const RELEASES_ROOT = path.join(HOST_ROOT, "releases");
const BACKUPS_ROOT = path.join(HOST_ROOT, "backups");
const REPO_ROOT = process.env.ENVSYNC_REPO_ROOT ?? path.join(HOST_ROOT, "repo");
const DEPLOY_ENV = path.join(ETC_ROOT, "deploy.env");
const DEPLOY_YAML = path.join(ETC_ROOT, "deploy.yaml");
const WIREGUARD_ROOT = path.join(ETC_ROOT, "wireguard");
const LICENSE_ROOT = path.join(ETC_ROOT, "license");
const SETUP_TOKEN_FILE = path.join(ETC_ROOT, "setup.token");
const LICENSE_BUNDLE_FILE = path.join(LICENSE_ROOT, "enterprise-license-bundle.json");
const LICENSE_CERT_FILE = path.join(LICENSE_ROOT, "enterprise-cert.pem");
const LICENSE_KEY_FILE = path.join(LICENSE_ROOT, "enterprise-key.pem");
const LICENSE_ROOT_CA_FILE = path.join(LICENSE_ROOT, "root-ca.pem");
const LICENSE_FILE_MODE = 0o644;
const LICENSE_KEY_FILE_MODE = PRIVATE_KEY_FILE_MODE;
const LICENSE_DIR_MODE = 0o755;
const VERSIONS_LOCK = path.join(DEPLOY_ROOT, "versions.lock.json");
const STACK_FILE = path.join(DEPLOY_ROOT, "docker-stack.yaml");
const BOOTSTRAP_BASE_STACK_FILE = path.join(DEPLOY_ROOT, "docker-stack.bootstrap.base.yaml");
const BOOTSTRAP_STACK_FILE = path.join(DEPLOY_ROOT, "docker-stack.bootstrap.yaml");
const TRAEFIK_DYNAMIC_FILE = path.join(DEPLOY_ROOT, "traefik-dynamic.yaml");
const ATRIUM_CONFIG_FILE = path.join(DEPLOY_ROOT, "atrium-config.yaml");
const ATRIUM_CLIENTS_FILE = path.join(DEPLOY_ROOT, "atrium-clients.json");
const NGINX_WEB_CONF = path.join(DEPLOY_ROOT, "nginx-web.conf");
const NGINX_LANDING_CONF = path.join(DEPLOY_ROOT, "nginx-landing.conf");
const NGINX_API_MAINTENANCE_CONF = path.join(DEPLOY_ROOT, "nginx-api-maintenance.conf");
const NGINX_VPN_CONF = path.join(DEPLOY_ROOT, "nginx-vpn.conf");
const OTEL_AGENT_CONF = path.join(DEPLOY_ROOT, "otel-agent.yaml");
const CLICKSTACK_CLICKHOUSE_CONF = path.join(DEPLOY_ROOT, "clickhouse-listen.xml");
const INTERNAL_CONFIG_JSON = path.join(DEPLOY_ROOT, "config.json");
const MINIKMS_SECRET_DIR = path.join(ETC_ROOT, "minikms");
const SECRET_FILE_MODE = PROTECTED_SECRET_FILE_MODE;
const MINIKMS_ROOT_KEY_FILE = path.join(MINIKMS_SECRET_DIR, materialById("minikms_root_key").fileName);
const MINIKMS_SESSION_SIGNING_KEY_FILE = path.join(MINIKMS_SECRET_DIR, materialById("minikms_session_signing_key").fileName);
const MINIKMS_ROOT_CA_CERT_FILE = path.join(DEPLOY_ROOT, materialById("minikms_root_ca_cert").fileName);
const MINIKMS_ROOT_CA_KEY_FILE = path.join(MINIKMS_SECRET_DIR, materialById("minikms_root_ca_key").fileName);
const MINIKMS_GRPC_CA_CERT_FILE = path.join(DEPLOY_ROOT, materialById("minikms_grpc_ca_cert").fileName);
const MINIKMS_GRPC_CA_KEY_FILE = path.join(MINIKMS_SECRET_DIR, materialById("minikms_grpc_ca_key").fileName);
const MINIKMS_GRPC_SERVER_CERT_FILE = path.join(DEPLOY_ROOT, materialById("minikms_grpc_server_cert").fileName);
const MINIKMS_GRPC_SERVER_KEY_FILE = path.join(MINIKMS_SECRET_DIR, materialById("minikms_grpc_server_key").fileName);
const MINIKMS_GRPC_CLIENT_CERT_FILE = path.join(DEPLOY_ROOT, materialById("minikms_grpc_client_cert").fileName);
const MINIKMS_GRPC_CLIENT_KEY_FILE = path.join(MINIKMS_SECRET_DIR, materialById("minikms_grpc_client_key").fileName);
const UPGRADE_BACKUPS_ROOT = path.join(BACKUPS_ROOT, "upgrade");
const WIREGUARD_STATE_FILE = path.join(WIREGUARD_ROOT, "state.json");
const WIREGUARD_PRIVATE_KEY_FILE = path.join(WIREGUARD_ROOT, "server-private.key");
const WIREGUARD_PUBLIC_KEY_FILE = path.join(WIREGUARD_ROOT, "server-public.key");
const WIREGUARD_CONFIG_FILE = path.join(WIREGUARD_ROOT, "envsync-wg.conf");
const DEPLOY_RENDER_PATHS = {
	traefikStateRoot: TRAEFIK_STATE_ROOT,
	deployRoot: DEPLOY_ROOT,
	releasesRoot: RELEASES_ROOT,
	atriumConfigFile: ATRIUM_CONFIG_FILE,
	atriumClientsFile: ATRIUM_CLIENTS_FILE,
	clickstackClickhouseConf: CLICKSTACK_CLICKHOUSE_CONF,
	otelAgentConf: OTEL_AGENT_CONF,
	nginxLandingConf: NGINX_LANDING_CONF,
	nginxWebConf: NGINX_WEB_CONF,
	nginxApiMaintenanceConf: NGINX_API_MAINTENANCE_CONF,
	nginxVpnConf: NGINX_VPN_CONF,
} as const;

const REMOVE_TARGETS = [
	DEPLOY_ROOT,
	RELEASES_ROOT,
	BACKUPS_ROOT,
	TRAEFIK_STATE_ROOT,
	REPO_ROOT,
	DEPLOY_ENV,
	DEPLOY_YAML,
	LICENSE_ROOT,
	LICENSE_BUNDLE_FILE,
	LICENSE_CERT_FILE,
	LICENSE_KEY_FILE,
	LICENSE_ROOT_CA_FILE,
	INTERNAL_CONFIG_JSON,
	MINIKMS_SECRET_DIR,
	VERSIONS_LOCK,
	WIREGUARD_ROOT,
	WIREGUARD_STATE_FILE,
	WIREGUARD_PRIVATE_KEY_FILE,
	WIREGUARD_PUBLIC_KEY_FILE,
	WIREGUARD_CONFIG_FILE,
	STACK_FILE,
	BOOTSTRAP_BASE_STACK_FILE,
	BOOTSTRAP_STACK_FILE,
	TRAEFIK_DYNAMIC_FILE,
	ATRIUM_CONFIG_FILE,
	ATRIUM_CLIENTS_FILE,
	NGINX_WEB_CONF,
	NGINX_LANDING_CONF,
	NGINX_API_MAINTENANCE_CONF,
	OTEL_AGENT_CONF,
	CLICKSTACK_CLICKHOUSE_CONF,
] as const;

const REMOVE_CONFIRMATION_TOKEN = "YES, DO IT";

const STACK_VOLUMES = [
	"postgres_data",
	"redis_data",
	"rustfs_data",
	"atrium_db_data",
	"openfga_db_data",
	"minikms_db_data",
	"clickstack_data",
	"clickstack_ch_data",
	"clickstack_ch_logs",
] as const;

// ClickHouse stores traces, logs, and metrics. A release backup does not need it.
const BACKUP_EXCLUDED_VOLUMES = new Set<string>(["clickstack_ch_data", "clickstack_ch_logs"]);

function volumesForBackup() {
	return STACK_VOLUMES.filter(volume => !BACKUP_EXCLUDED_VOLUMES.has(volume));
}

const REQUIRED_BOOTSTRAP_ENV_KEYS = [
	"S3_SECRET_KEY",
	"ATRIUM_MANAGEMENT_CLIENT_SECRET",
	"ATRIUM_WEB_CLIENT_SECRET",
	"ATRIUM_API_CLIENT_SECRET",
	"OPENFGA_DB_PASSWORD",
	"MINIKMS_ROOT_KEY",
	"MINIKMS_DB_PASSWORD",
	"OPENFGA_STORE_ID",
	"OPENFGA_MODEL_ID",
] as const;

const REQUIRED_CLICKSTACK_SAVED_SEARCHES = [
	"Frontend Errors - Web",
	"Frontend Errors - Landing",
	"API Errors",
	"Org Onboarding Completed",
	"Apps Created",
	"Users Invited",
	"Webhooks Created",
	"Slow API Traces",
	"Frontend API Calls",
] as const;

const REQUIRED_CLICKSTACK_TAGS = [
	"envsync",
	"frontend",
	"backend",
	"onboarding",
	"applications",
	"webhooks",
	"errors",
	"performance",
	"alerts",
] as const;
const CLICKSTACK_SELFHOST_TEAM_NAME = "EnvSync Self-Hosted Team";

let currentOptions: CommandOptions = { dryRun: false, force: false, insecureUnencrypted: false, includeKeys: false };
const DEFAULT_SOURCE_REPO_URL = "https://github.com/EnvSync-Cloud/envsync.git";
const DEFAULT_ENTERPRISE_LICENSE_SERVER_URL = "https://license.envsync.cloud";
const MANAGED_VERSIONED_IMAGE_PREFIXES = {
	api: "ghcr.io/envsync-cloud/envsync-api:",
	api_enterprise: "ghcr.io/envsync-cloud/envsync-api-enterprise:",
	atrium: "ghcr.io/envsync-cloud/atrium:",
	web: "ghcr.io/envsync-cloud/envsync-web-static:",
	web_oss: "ghcr.io/envsync-cloud/envsync-web-oss-static:",
	landing: "ghcr.io/envsync-cloud/envsync-landing-static:",
} as const;

/** Set by OSS package entry (`ENVSYNC_DEPLOY_FORCE_EDITION=oss`) so one codebase serves both products. */
function getForcedDeployEdition(): "oss" | "enterprise" | null {
	const value = process.env.ENVSYNC_DEPLOY_FORCE_EDITION?.trim().toLowerCase();
	if (value === "oss" || value === "enterprise") {
		return value;
	}
	return null;
}

function formatShellArg(arg: string) {
	if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(arg)) return arg;
	return JSON.stringify(arg);
}

function formatCommand(cmd: string, args: string[]) {
	return [cmd, ...args].map(formatShellArg).join(" ");
}

function logSection(title: string) {
	console.log(`\n${chalk.bold.blue(title)}`);
}

function logStep(message: string) {
	console.log(`${chalk.cyan("[step]")} ${message}`);
}

function logInfo(message: string) {
	console.log(`${chalk.blue("[info]")} ${message}`);
}

function logSuccess(message: string) {
	console.log(`${chalk.green("[ok]")} ${message}`);
}

function logWarn(message: string) {
	console.log(`${chalk.yellow("[warn]")} ${message}`);
}

function logDryRun(message: string) {
	console.log(`${chalk.magenta("[dry-run]")} ${message}`);
}

function cmdEnterpriseTopologyPlan(configPath = DEPLOY_YAML, json = false) {
	const plan = loadDeploymentPlanFromFile(configPath, "enterprise");
	console.log(formatDeploymentPlan(plan, json ? "json" : "yaml"));
}

function cmdEnterpriseTopologyValidate(configPath = DEPLOY_YAML, json = false) {
	const plan = loadDeploymentPlanFromFile(configPath, "enterprise");
	if (json) {
		console.log(JSON.stringify({ valid: true, edition: plan.edition, warnings: plan.warnings }, null, 2));
		return;
	}
	logSuccess("Enterprise topology is valid.");
	for (const warning of plan.warnings) {
		logWarn(warning);
	}
}

function logCommand(cmd: string, args: string[]) {
	console.log(chalk.dim(`$ ${formatCommand(cmd, args)}`));
}

function run(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string>; quiet?: boolean } = {}) {
	const result = spawnSync(cmd, args, {
		cwd: opts.cwd,
		env: { ...process.env, ...opts.env },
		stdio: opts.quiet ? "pipe" : "inherit",
		encoding: "utf8",
	});
	if (result.status !== 0) {
		const stderr = typeof result.stderr === "string" ? result.stderr : "";
		throw new Error(`Command failed: ${cmd} ${args.join(" ")}${stderr ? `\n${stderr}` : ""}`);
	}
	return result.stdout?.toString() ?? "";
}

function runCapture(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string>; input?: string } = {}) {
	const result = spawnSync(cmd, args, {
		cwd: opts.cwd,
		env: { ...process.env, ...opts.env },
		input: opts.input,
		stdio: "pipe",
		encoding: "utf8",
	});
	if (result.status !== 0) {
		const stderr = typeof result.stderr === "string" ? result.stderr : "";
		throw new Error(`Command failed: ${cmd} ${args.join(" ")}${stderr ? `\n${stderr}` : ""}`);
	}
	return (result.stdout ?? "").toString().trim();
}

function chunkByMax<T>(items: T[], max: number) {
	if (items.length === 0) return [];
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += max) {
		chunks.push(items.slice(i, i + max));
	}
	return chunks;
}

function formatPortRangesForIptables(ports: number[]) {
	const sortedPorts = Array.from(new Set(ports))
		.map(port => parseInt(String(port), 10))
		.filter(port => Number.isInteger(port) && port >= 1 && port <= 65535)
		.sort((a, b) => a - b);
	if (sortedPorts.length === 0) return [];

	const ranges: string[] = [];
	let rangeStart = sortedPorts[0];
	let previous = sortedPorts[0];

	for (let i = 1; i < sortedPorts.length; i++) {
		const current = sortedPorts[i];
		if (current === previous + 1) {
			previous = current;
			continue;
		}
		ranges.push(rangeStart === previous ? `${rangeStart}` : `${rangeStart}:${previous}`);
		rangeStart = current;
		previous = current;
	}
	ranges.push(rangeStart === previous ? `${rangeStart}` : `${rangeStart}:${previous}`);
	return ranges;
}

function formatNetutilsFirewallRules(config: DeployConfig | null) {
	if (!config?.netutils?.enabled || !Array.isArray(config.netutils.forwards) || config.netutils.forwards.length === 0) {
		return [] as string[];
	}
	const tcpPorts = config.netutils.forwards.filter(item => item.protocol === "tcp").map(item => item.host_port);
	const udpPorts = config.netutils.forwards.filter(item => item.protocol === "udp").map(item => item.host_port);
	const tcpRanges = formatPortRangesForIptables(tcpPorts);
	const udpRanges = formatPortRangesForIptables(udpPorts);
	if (tcpRanges.length === 0 && udpRanges.length === 0) return [];

	const lines: string[] = [];
	const addRules = (protocol: "tcp" | "udp", ranges: string[]) => {
		for (const chunk of chunkByMax(ranges, 15)) {
			const portSpec = chunk.join(",");
			lines.push(
				`PostUp = iptables -I DOCKER-USER -i envsync-wg -p ${protocol} -m multiport --dports ${portSpec} -j ACCEPT`,
			);
			lines.push(`PostUp = iptables -A DOCKER-USER -p ${protocol} -m multiport --dports ${portSpec} -j DROP`);
			lines.push(
				`PostDown = iptables -D DOCKER-USER -p ${protocol} -m multiport --dports ${portSpec} -j DROP`,
			);
			lines.push(
				`PostDown = iptables -D DOCKER-USER -i envsync-wg -p ${protocol} -m multiport --dports ${portSpec} -j ACCEPT`,
			);
		}
	};
	addRules("tcp", tcpRanges);
	addRules("udp", udpRanges);
	return lines;
}

function tryLoadOptionalConfig(): DeployConfig | null {
	try {
		return loadConfig();
	} catch {
		return null;
	}
}

function parseJsonOrDefault<T>(value: string, fallback: T): T {
	try {
		return JSON.parse(value) as T;
	} catch {
		return fallback;
	}
}

function tryRun(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string>; quiet?: boolean } = {}) {
	try {
		return run(cmd, args, opts);
	} catch {
		return "";
	}
}

function commandSucceeds(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}) {
	const result = spawnSync(cmd, args, {
		cwd: opts.cwd,
		env: { ...process.env, ...opts.env },
		stdio: "ignore",
		encoding: "utf8",
	});
	return result.status === 0;
}

function runIgnoringAbsent(
	cmd: string,
	args: string[],
	opts: { cwd?: string; env?: Record<string, string>; absentPatterns?: string[] } = {},
) {
	const result = spawnSync(cmd, args, {
		cwd: opts.cwd,
		env: { ...process.env, ...opts.env },
		stdio: "pipe",
		encoding: "utf8",
	});
	if (result.status === 0) {
		const stdout = typeof result.stdout === "string" ? result.stdout.trim() : "";
		if (stdout) console.log(stdout);
		return true;
	}
	const combined = `${typeof result.stdout === "string" ? result.stdout : ""}\n${typeof result.stderr === "string" ? result.stderr : ""}`
		.toLowerCase();
	const absentPatterns = (opts.absentPatterns ?? []).map(pattern => pattern.toLowerCase());
	if (absentPatterns.some(pattern => combined.includes(pattern))) {
		return false;
	}
	const stderr = typeof result.stderr === "string" ? result.stderr : "";
	throw new Error(`Command failed: ${cmd} ${args.join(" ")}${stderr ? `\n${stderr}` : ""}`);
}

function ensureDir(dir: string) {
	fs.mkdirSync(dir, { recursive: true });
}

function writeFile(target: string, content: string, mode?: number) {
	ensureDir(path.dirname(target));
	fs.writeFileSync(target, content, "utf8");
	if (mode != null) fs.chmodSync(target, mode);
}

function writeFileMaybe(target: string, content: string, mode?: number) {
	if (currentOptions.dryRun) {
		logDryRun(`Would write ${target}`);
		return;
	}
	writeFile(target, content, mode);
}

function writePrivateKeyMaybe(target: string, content: string) {
	if (currentOptions.dryRun) {
		logDryRun(`Would write ${target}`);
		return;
	}
	writePrivateKeyFile(target, content);
}

function writeProtectedMaybe(target: string, content: string) {
	if (currentOptions.dryRun) {
		logDryRun(`Would write ${target} (mode 0600)`);
		return;
	}
	writeProtectedMaterialFile(target, content, PROTECTED_SECRET_FILE_MODE);
}

function syncProtectedSecretFiles(generated: DeployGeneratedState, opts?: { generate?: boolean }) {
	const generate = opts?.generate !== false;
	const roots = protectedMaterialRoots();
	if (currentOptions.dryRun) {
		logDryRun(`Would store miniKMS root key, session-signing key, and private PEMs under ${MINIKMS_SECRET_DIR} (mode 0600)`);
		for (const item of PROTECTED_MATERIAL) {
			if (item.location !== "secret") continue;
			const legacy = path.join(DEPLOY_ROOT, item.fileName);
			const target = path.join(MINIKMS_SECRET_DIR, item.fileName);
			if (legacy !== target && exists(legacy)) {
				logDryRun(`Would move ${legacy} to ${target} and remove the legacy file`);
			}
		}
		return;
	}
	migrateLegacySecretFiles(roots);
	const rootOnDisk = readExistingMaterial(roots, "minikms_root_key", true);
	if (rootOnDisk) {
		generated.secrets.minikms_root_key = rootOnDisk;
	} else if (!generated.secrets.minikms_root_key.trim() && generate) {
		generated.secrets.minikms_root_key = randomBytes(32).toString("hex");
	}
	if (generated.secrets.minikms_root_key.trim()) {
		const rootBody = `${generated.secrets.minikms_root_key.trim()}\n`;
		if (!exists(MINIKMS_ROOT_KEY_FILE) || fs.readFileSync(MINIKMS_ROOT_KEY_FILE, "utf8") !== rootBody) {
			writeProtectedMaterialFile(MINIKMS_ROOT_KEY_FILE, rootBody, PROTECTED_SECRET_FILE_MODE);
		}
	} else {
		logWarn(`Protected material ${path.basename(MINIKMS_ROOT_KEY_FILE)} is missing`);
	}
	const sessionOnDisk = readExistingMaterial(roots, "minikms_session_signing_key", false);
	if (sessionOnDisk) {
		generated.secrets.minikms_session_signing_key = sessionOnDisk;
	} else if (!generated.secrets.minikms_session_signing_key.trim() && generate) {
		generated.secrets.minikms_session_signing_key = generateMinikmsSessionSigningKey();
	}
	if (generated.secrets.minikms_session_signing_key.trim()) {
		const sessionBody = generated.secrets.minikms_session_signing_key.endsWith("\n")
			? generated.secrets.minikms_session_signing_key
			: `${generated.secrets.minikms_session_signing_key}\n`;
		generated.secrets.minikms_session_signing_key = sessionBody;
		if (!exists(MINIKMS_SESSION_SIGNING_KEY_FILE) || fs.readFileSync(MINIKMS_SESSION_SIGNING_KEY_FILE, "utf8") !== sessionBody) {
			writeProtectedMaterialFile(MINIKMS_SESSION_SIGNING_KEY_FILE, sessionBody, PROTECTED_SECRET_FILE_MODE);
		}
	} else {
		logWarn(`Protected material ${path.basename(MINIKMS_SESSION_SIGNING_KEY_FILE)} is missing`);
	}
	removeLegacySecretFiles(roots);
	enforceProtectedMaterialModes(roots);
}

function persistedGeneratedState(config: DeployConfig, generated: DeployGeneratedState): DeployGeneratedState {
	return {
		...generated,
		secrets: redactProtectedConfigSecrets(generated.secrets, MINIKMS_SECRET_DIR, config.services.stack_name),
	};
}

function writeInternalConfig(config: DeployConfig, generated: DeployGeneratedState) {
	writeFileMaybe(
		INTERNAL_CONFIG_JSON,
		JSON.stringify({ config, generated: persistedGeneratedState(config, generated) }, null, 2) + "\n",
		SECRET_FILE_MODE,
	);
}

function ensureProtectedSwarmSecrets(config: DeployConfig) {
	const plan = planSwarmSecretSync({
		secretDir: MINIKMS_SECRET_DIR,
		stackName: config.services.stack_name,
		recreate: false,
	});
	if (currentOptions.dryRun) {
		for (const line of plan.dryRunLines) logDryRun(line);
		return;
	}
	for (const secret of plan.secrets) {
		if (!exists(secret.file)) {
			throw new Error(`Missing protected secret file ${secret.file}`);
		}
		if (commandSucceeds("docker", ["secret", "inspect", secret.name])) continue;
		logCommand("docker", ["secret", "create", secret.name, secret.file]);
		run("docker", ["secret", "create", secret.name, secret.file]);
	}
}

function recreateProtectedSwarmSecrets(config: DeployConfig) {
	const plan = planSwarmSecretSync({
		secretDir: MINIKMS_SECRET_DIR,
		stackName: config.services.stack_name,
		recreate: true,
	});
	if (currentOptions.dryRun) {
		for (const line of plan.dryRunLines) logDryRun(line);
		return;
	}
	for (const secret of plan.secrets) {
		if (!exists(secret.file)) {
			logWarn(`Skipping Swarm secret ${secret.name}; ${secret.file} is missing`);
			continue;
		}
		if (commandSucceeds("docker", ["secret", "inspect", secret.name])) {
			logCommand("docker", ["secret", "rm", secret.name]);
			runIgnoringAbsent("docker", ["secret", "rm", secret.name], {
				absentPatterns: ["not found", "no such"],
			});
		}
		logCommand("docker", ["secret", "create", secret.name, secret.file]);
		run("docker", ["secret", "create", secret.name, secret.file]);
	}
}

function removeProtectedSwarmSecrets(config: DeployConfig) {
	const plan = planSwarmSecretSync({
		secretDir: MINIKMS_SECRET_DIR,
		stackName: config.services.stack_name,
		recreate: true,
	});
	for (const secret of plan.secrets) {
		if (currentOptions.dryRun) {
			logDryRun(`Would remove Swarm secret ${secret.name} if present`);
			logCommand("docker", ["secret", "rm", secret.name]);
			continue;
		}
		if (!commandSucceeds("docker", ["secret", "inspect", secret.name])) continue;
		logCommand("docker", ["secret", "rm", secret.name]);
		runIgnoringAbsent("docker", ["secret", "rm", secret.name], {
			absentPatterns: ["not found", "no such"],
		});
	}
}

function ensureEnterpriseLicenseFilesReadable() {
	if (exists(LICENSE_ROOT)) {
		try {
			fs.chmodSync(LICENSE_ROOT, LICENSE_DIR_MODE);
		} catch {
			throw new Error(
				`Cannot update directory mode for ${LICENSE_ROOT}. Fix by running: chmod ${LICENSE_DIR_MODE.toString(8)} ${LICENSE_ROOT}`,
			);
		}
	}
	for (const filePath of [LICENSE_BUNDLE_FILE, LICENSE_CERT_FILE, LICENSE_ROOT_CA_FILE]) {
		if (!exists(filePath)) continue;
		try {
			fs.chmodSync(filePath, LICENSE_FILE_MODE);
		} catch {
			// Surface a clear, actionable error so users can recover outside automation.
			throw new Error(
				`Cannot update file mode for ${filePath}. Fix by running: chmod ${LICENSE_FILE_MODE.toString(8)} ${filePath}`,
			);
		}
	}
	if (exists(LICENSE_KEY_FILE)) {
		try {
			fs.chmodSync(LICENSE_KEY_FILE, LICENSE_KEY_FILE_MODE);
		} catch {
			throw new Error(
				`Cannot update file mode for ${LICENSE_KEY_FILE}. Fix by running: chmod ${LICENSE_KEY_FILE_MODE.toString(8)} ${LICENSE_KEY_FILE}`,
			);
		}
	}
}

function exists(target: string) {
	return fs.existsSync(target);
}

function randomSecret(bytes = 24) {
	return randomBytes(bytes).toString("hex");
}

function generateMinikmsSessionSigningKey() {
	const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
	return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

function minikmsMaterialExists(target: string) {
	if (exists(target)) return true;
	const legacy = path.join(DEPLOY_ROOT, path.basename(target));
	return legacy !== target && exists(legacy);
}

function writeMinikmsRootCaIfMissing() {
	if (exists(MINIKMS_ROOT_CA_CERT_FILE) && minikmsMaterialExists(MINIKMS_ROOT_CA_KEY_FILE)) {
		return;
	}
	const key = spawnSync(
		"openssl",
		["ecparam", "-name", "secp384r1", "-genkey", "-noout"],
		{ encoding: "utf8" },
	);
	if (key.status !== 0) {
		throw new Error(`openssl failed to generate miniKMS root CA key: ${key.stderr}`);
	}
	writeProtectedMaybe(MINIKMS_ROOT_CA_KEY_FILE, key.stdout);
	const cert = spawnSync(
		"openssl",
		[
			"req",
			"-new",
			"-x509",
			"-key",
			MINIKMS_ROOT_CA_KEY_FILE,
			"-sha384",
			"-days",
			"3650",
			"-subj",
			"/CN=EnvSync miniKMS Root CA/O=EnvSync",
			"-addext",
			"basicConstraints=critical,CA:TRUE,pathlen:1",
			"-addext",
			"keyUsage=critical,keyCertSign,cRLSign",
		],
		{ encoding: "utf8" },
	);
	if (cert.status !== 0) {
		throw new Error(`openssl failed to generate miniKMS root CA cert: ${cert.stderr}`);
	}
	writeFileMaybe(MINIKMS_ROOT_CA_CERT_FILE, cert.stdout, 0o644);
}

function writeMinikmsGrpcTlsIfMissing() {
	if (
		exists(MINIKMS_GRPC_CA_CERT_FILE)
		&& minikmsMaterialExists(MINIKMS_GRPC_CA_KEY_FILE)
		&& exists(MINIKMS_GRPC_SERVER_CERT_FILE)
		&& exists(MINIKMS_GRPC_CLIENT_CERT_FILE)
		&& minikmsMaterialExists(MINIKMS_GRPC_SERVER_KEY_FILE)
		&& minikmsMaterialExists(MINIKMS_GRPC_CLIENT_KEY_FILE)
	) {
		return;
	}
	logInfo("Generating missing miniKMS gRPC mTLS certificates under /opt/envsync/deploy/");
	const pems = generateMinikmsGrpcTlsPemSet();
	writeProtectedMaybe(MINIKMS_GRPC_CA_KEY_FILE, pems.caKey);
	writeFileMaybe(MINIKMS_GRPC_CA_CERT_FILE, pems.caCert, 0o644);
	writeProtectedMaybe(MINIKMS_GRPC_SERVER_KEY_FILE, pems.serverKey);
	writeFileMaybe(MINIKMS_GRPC_SERVER_CERT_FILE, pems.serverCert, 0o644);
	writeProtectedMaybe(MINIKMS_GRPC_CLIENT_KEY_FILE, pems.clientKey);
	writeFileMaybe(MINIKMS_GRPC_CLIENT_CERT_FILE, pems.clientCert, 0o644);
}

function deterministicInstallFingerprint(rootDomain: string, stackName: string) {
	return `envsync-${createHash("sha256").update(`${rootDomain}:${stackName}`).digest("hex").slice(0, 32)}`;
}

function randomStrongPassword() {
	return `EnvSync!${randomBytes(8).toString("hex")}Aa1`;
}

function randomWireguardPort() {
	return randomInt(50000, 65535);
}

function parsePort(value: unknown, label: string) {
	const numericValue = typeof value === "string" ? Number(value.trim()) : Number(value);
	if (!Number.isInteger(numericValue) || numericValue < 1 || numericValue > 65535) {
		throw new Error(`Invalid ${label}: expected an integer from 1 to 65535.`);
	}
	return numericValue;
}

function parseNetutilsForwardsFromInput(raw: string, stackName: string) {
	const chunks = asStringList(raw);
	if (chunks.length === 0) {
		return [] as NetutilsForward[];
	}
	const candidates = chunks.map(chunk => {
		const parts = chunk.split(":");
		if (parts.length < 3 || parts.length > 4) {
			throw new Error(
				`Invalid netutils forward '${chunk}'. Expected format service:service_port:host_port[:protocol].`,
			);
		}
		return {
			service: parts[0].trim(),
			service_port: parts[1].trim(),
			host_port: parts[2].trim(),
			protocol: parts[3] ?? "tcp",
		};
	});
	return normalizeNetutilsForwards(candidates, stackName, true).forwards;
}

function buildNetutilsExposeAllForwards(stackName: string) {
	const candidates = NETUTILS_EXPOSE_ALL_PORTS.map((forward, index) => ({
		service: forward.service,
		service_port: forward.service_port,
		host_port: NETUTILS_EXPOSE_ALL_START_PORT + index,
		protocol: forward.protocol,
	}));
	return normalizeNetutilsForwards(candidates, stackName, true).forwards;
}

function normalizeNetutilsProtocol(raw: unknown) {
	if (typeof raw === "string") {
		const protocol = raw.toLowerCase();
		if (protocol === "tcp" || protocol === "udp") return protocol;
		throw new Error(`Invalid protocol '${raw}'. Supported values are tcp or udp.`);
	}
	return "tcp";
}

function normalizeNetutilsForwards(raw: unknown, stackName: string, enabled: boolean) {
	if (!Array.isArray(raw)) {
		return {
			enabled,
			forwards: [] as NetutilsForward[],
		};
	}
	const usedHostPorts = new Set<string>();
	const unique = new Set<string>();
	const forwards: NetutilsForward[] = [];
	for (const entry of raw) {
		const candidate = (entry ?? {}) as {
			service?: unknown;
			service_port?: unknown;
			host_port?: unknown;
			protocol?: unknown;
		};
		const rawService = typeof candidate.service === "string" ? candidate.service.trim() : "";
		if (!rawService) {
			throw new Error("Invalid netutils forward: missing service");
		}
		const service = rawService.includes(".") || rawService.includes(":") || rawService.startsWith(`${stackName}_`)
			? rawService
			: rawService;
		const servicePort = parsePort(candidate.service_port, "service_port");
		const hostPort = parsePort(candidate.host_port, "host_port");
		const protocol = normalizeNetutilsProtocol(candidate.protocol);
		const mapKey = `${service}:${servicePort}:${hostPort}:${protocol}`;
		if (unique.has(mapKey)) {
			continue;
		}
		const hostKey = `${protocol}:${hostPort}`;
		if (usedHostPorts.has(hostKey)) {
			throw new Error(
				`Duplicate netutils host port mapping detected for ${protocol.toUpperCase()} ${hostPort}. Use unique host ports per protocol.`,
			);
		}
		unique.add(mapKey);
		usedHostPorts.add(hostKey);
		forwards.push({
			service,
			service_port: servicePort,
			host_port: hostPort,
			protocol,
		});
	}
	forwards.sort((a, b) => {
		if (a.protocol !== b.protocol) return a.protocol.localeCompare(b.protocol);
		if (a.host_port !== b.host_port) return a.host_port - b.host_port;
		return a.service.localeCompare(b.service);
	});
	return {
		enabled,
		forwards,
	};
}

function loadWireguardState(): WireguardState | null {
	if (!exists(WIREGUARD_STATE_FILE)) return null;
	const raw = JSON.parse(fs.readFileSync(WIREGUARD_STATE_FILE, "utf8")) as WireguardState;
	return {
		private_key: raw.private_key,
		public_key: raw.public_key,
		listen_port: raw.listen_port,
		network: raw.network,
		server_ip: raw.server_ip,
		peers: Array.isArray(raw.peers) ? raw.peers : [],
	};
}

function saveWireguardState(state: WireguardState) {
	if (currentOptions.dryRun) {
		logDryRun(`Would save WireGuard state to ${WIREGUARD_STATE_FILE}`);
		return;
	}
	writeFile(WIREGUARD_STATE_FILE, JSON.stringify(state, null, 2), 0o600);
}

function ensureWireguardState(): WireguardState {
	ensureDir(WIREGUARD_ROOT);
	let state: WireguardState | null = loadWireguardState();
	if (state) {
		state.private_key = state.private_key?.trim();
		state.public_key = state.public_key?.trim();
		state.network = state.network || "10.66.0.0/24";
		state.server_ip = state.server_ip || "10.66.0.1";
		state.listen_port = state.listen_port || randomWireguardPort();
		state.peers = Array.isArray(state.peers) ? state.peers : [];
		if (state.private_key && !state.public_key) {
			state.public_key = runCapture("wg", ["pubkey"], { input: `${state.private_key}\n` });
		}
		if (!state.private_key || !state.public_key) {
			state = null;
		}
	}
	if (!state) {
		const privateKey = runCapture("wg", ["genkey"]);
		const publicKey = runCapture("wg", ["pubkey"], { input: `${privateKey}\n` });
		state = {
			private_key: privateKey,
			public_key: publicKey,
			listen_port: randomWireguardPort(),
			network: "10.66.0.0/24",
			server_ip: "10.66.0.1",
			peers: [],
		};
		saveWireguardState(state);
	}
	writeFileMaybe(WIREGUARD_PRIVATE_KEY_FILE, `${state.private_key}\n`, 0o600);
	writeFileMaybe(WIREGUARD_PUBLIC_KEY_FILE, `${state.public_key}\n`);
	return state;
}

function wireguardPeerAllowedIp(state: WireguardState) {
	const usedIps = new Set(state.peers.map(peer => peer.allowed_ip));
	for (let i = 2; i <= 254; i++) {
		const candidate = `${state.server_ip.split(".").slice(0, 3).join(".")}.${i}/32`;
		if (!usedIps.has(candidate)) {
			return candidate;
		}
	}
	throw new Error("WireGuard client IP pool exhausted in subnet 10.66.0.0/24.");
}

function writeWireguardConfig(state: WireguardState) {
	const config = tryLoadOptionalConfig();
	const netutilsFirewallRules = formatNetutilsFirewallRules(config);
	const peersSection = state.peers
		.map(peer => `\n[Peer]\nPublicKey = ${peer.public_key}\nAllowedIPs = ${peer.allowed_ip}`)
		.join("\n");
	const content = `[Interface]
Address = ${state.server_ip}/24
ListenPort = ${state.listen_port}
PrivateKey = ${state.private_key}
PostUp = iptables -A FORWARD -i envsync-wg -j ACCEPT
PostDown = iptables -D FORWARD -i envsync-wg -j ACCEPT
PostUp = iptables -t nat -A POSTROUTING -o eth0 -j MASQUERADE
PostDown = iptables -t nat -D POSTROUTING -o eth0 -j MASQUERADE
${netutilsFirewallRules.join("\n")}
${peersSection}
`;
	writeFileMaybe(WIREGUARD_CONFIG_FILE, content, SECRET_FILE_MODE);
}

function emptyApiSlotState(): ApiSlotState {
	return {
		api_image: "",
		release_version: "",
		deployed_at: "",
	};
}

function normalizeApiSlot(value: unknown): ApiSlot {
	return value === "green" ? "green" : "blue";
}

function normalizeApiSlotState(raw?: Partial<ApiSlotState>): ApiSlotState {
	const defaults = emptyApiSlotState();
	return {
		api_image: raw?.api_image ?? defaults.api_image,
		release_version: raw?.release_version ?? defaults.release_version,
		deployed_at: raw?.deployed_at ?? defaults.deployed_at,
	};
}

function otherApiSlot(slot: ApiSlot): ApiSlot {
	return slot === "blue" ? "green" : "blue";
}

function toYaml(value: unknown, indent = 0): string {
	return YAML.stringify(value, {
		indent: Math.max(2, indent || 2),
	});
}

function parseSimpleYamlObject(input: string): Record<string, unknown> {
	const parsed = YAML.parse(input);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`Invalid deploy config in ${DEPLOY_YAML}. Expected a YAML object at the document root.`);
	}
	return parsed as Record<string, unknown>;
}

function parseEnvFile(content: string): RuntimeEnv {
	const out: RuntimeEnv = {};
	for (const line of content.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const eq = trimmed.indexOf("=");
		if (eq === -1) continue;
		const key = trimmed.slice(0, eq).trim();
		let value = trimmed.slice(eq + 1).trim();
		if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
			value = value.slice(1, -1).replace(/\\n/g, "\n").replace(/\\"/g, '"');
		}
		out[key] = value;
	}
	return out;
}

function asBool(value: string) {
	return value.trim().toLowerCase() === "true" || value.trim().toLowerCase() === "y" || value.trim().toLowerCase() === "yes";
}

function asStringList(value: string) {
	return value
		.split(",")
		.map(item => item.trim())
		.filter(item => item.length > 0);
}

async function ask(question: string, fallback = ""): Promise<string> {
	if (!process.stdin.isTTY) return fallback;
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	return await new Promise(resolve => {
		rl.question(fallback ? `${question} [${fallback}]: ` : `${question}: `, answer => {
			rl.close();
			resolve(answer.trim() || fallback);
		});
	});
}

async function askRequired(question: string, context = "Operation"): Promise<string> {
	if (!process.stdin.isTTY) {
		throw new Error(`${context} confirmation requires an interactive terminal. Re-run with --force to bypass the prompt.`);
	}
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	return await new Promise(resolve => {
		rl.question(`${question} `, answer => {
			rl.close();
			resolve(answer.trim());
		});
	});
}

function sleepSeconds(seconds: number) {
	spawnSync("sleep", [`${seconds}`], { stdio: "ignore" });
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
	};
}

function publicHttpsOrigin(config: DeployConfig, host: string) {
	return `https://${host}${config.services.public_https_port === 443 ? "" : `:${config.services.public_https_port}`}`;
}

function publicHttpsUrl(config: DeployConfig, host: string, path = "") {
	return `${publicHttpsOrigin(config, host)}${path}`;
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

function publicHttpsUrlVariants(config: DeployConfig, host: string, path = "") {
	return publicHttpsOriginVariants(config, host).map(origin => `${origin}${path}`);
}

function cliBin() {
	return getForcedDeployEdition() === "oss" ? "envsync-deploy" : "envsync-deploy-enterprise";
}

function getDeployCliVersion() {
	try {
		const packageJsonPath = new URL("../package.json", import.meta.url);
		const raw = fs.readFileSync(packageJsonPath, "utf8");
		return (JSON.parse(raw) as { version?: string }).version ?? "0.0.0";
	} catch {
		return process.env.npm_package_version ?? "0.0.0";
	}
}

function hasExplicitRepoOverride() {
	return typeof process.env.ENVSYNC_REPO_ROOT === "string" && process.env.ENVSYNC_REPO_ROOT.length > 0;
}

function logReleaseContext(config: DeployConfig) {
	const cliVersion = getDeployCliVersion();
	logInfo(`Configured release version from ${DEPLOY_YAML}: ${config.release.version}`);
	logInfo(`Running deploy-cli version: ${cliVersion}`);
	if (cliVersion !== config.release.version) {
		logWarn(
			`The running deploy-cli version does not change the configured release target. This run will deploy the version pinned in ${DEPLOY_YAML}.`,
		);
	}
}

function renderHelpBlock() {
	const forced = getForcedDeployEdition();
	const product =
		forced === "oss"
			? "EnvSync OSS Self-Host Deploy"
			: forced === "enterprise"
				? "EnvSync Enterprise Self-Host Deploy"
				: "EnvSync Self-Host Deploy CLI";
	const bin = forced === "oss" ? "envsync-deploy" : forced === "enterprise" ? "envsync-deploy-enterprise" : "envsync-deploy";
	const lines = [
		`${chalk.bold(product)}`,
		forced ? chalk.dim(`Forced edition: ${forced}`) : "",
		"",
		`${chalk.dim("Usage")}`,
		`  ${bin} <command> [options]`,
		"",
		`${chalk.dim("Commands")}`,
		"  preinstall           Prepare the host with Docker, Swarm, and required packages",
		"  setup                Write /etc/envsync/deploy.yaml for a new self-hosted install",
		"  bootstrap            Destructively rebuild managed infra and bootstrap runtime state",
		"  remove               Remove local self-hosted deployment files and runtime resources",
		"  deploy               Deploy the configured release",
		"  promote [blue|green] Promote the requested or inactive API slot",
		"  rollback             Switch traffic back to the previous API slot",
		"  health [--json]      Show operator health or machine-readable health JSON",
		"  plan-topology [file] Render the topology plan from deploy.yaml",
		"  validate-topology    Validate edition topology rules",
		"  upgrade [version]    Pin a target release and deploy it",
		"  upgrade-deps         Refresh dependency images and redeploy",
		"  get-env [NAME]       Print a value from /etc/envsync/deploy.env (or list keys)",
		"  set-env NAME VALUE   Set a local deploy.env key (prompts before overwrite)",
		"  vpn pubkey           Generate or print WireGuard server public key",
		"  vpn whitelist <key>  Add a client public key to allowed peers",
		"  vpn status           Show WireGuard server/peer status",
	];
	if (forced !== "oss") {
		lines.push(
			"  license issue-cert   Issue and install an Enterprise certificate bundle",
			"  license renew-cert   Renew and install the Enterprise certificate bundle",
			"  license validate-cert Validate the installed Enterprise certificate bundle files",
		);
	}
	lines.push(
		"  org create           Create organization via setup token (self-host; first org + further if allowed)",
		"  org status           Show setup/org readiness via setup token",
		"  backup               Create an age-encrypted data backup. Key material is excluded unless --include-keys is set",
		"  export-keys          Write an age-encrypted miniKMS key bundle and a separate identity file",
		"  restore <archive>    Restore a .tar.gz.age archive. Pass --keys when the backup excluded key material",
		"",
		`${chalk.dim("Options")}`,
		"  --dry-run            Preview mutating work without changing the host",
		"  --force              Skip destructive confirmations where supported",
		"  --deploy             Used with restore to start services after restore",
		"  --identity <file>    Age identity for restore, or the identity path written by export-keys",
		"  --include-keys       Include miniKMS private keys in the data backup. Requires age encryption",
		"  --keys <bundle>      Age-encrypted key bundle from export-keys",
		"  --keys-identity <file>  Age identity for --keys. Defaults to the .identity file beside the bundle",
		"  --output <file>      Output path for export-keys",
		"  --insecure-unencrypted  Write a plaintext .tar.gz. Allowed only when backup.encrypted is false",
		"  --name/--email/--password  Non-interactive org create flags",
		"  --interactive / -i   Prompt for org create fields",
	);
	return lines.filter(Boolean).join("\n");
}

type OperatorOverview = {
	statusLines: string[];
	nextSteps: string[];
};

function buildOperatorOverview(): OperatorOverview {
	const statusLines = [
		`CLI version: ${chalk.cyan(getDeployCliVersion())}`,
		`Config path: ${chalk.dim(DEPLOY_YAML)}`,
	];

	const dockerReady = commandSucceeds("docker", ["info"]);
	statusLines.push(`Docker: ${dockerReady ? chalk.green("available") : chalk.red("not available")}`);

	if (!exists(DEPLOY_YAML)) {
		statusLines.push(`Configured: ${chalk.red("no")}`);
		return {
			statusLines,
			nextSteps: [
				"`envsync-deploy preinstall` if this host has not been prepared yet",
				"`envsync-deploy setup` to create the self-host deploy config",
			],
		};
	}

	const { config, generated } = loadState();
	const services = listStackServices(config);
	const stackRunning = stackExists(config);
	const bootstrapComplete = hasCompleteBootstrapState(generated) && generated.bootstrap.completed_at.length > 0;
	const api = apiHealth(services, config.services.stack_name);
	const web = serviceHealth(services, `${config.services.stack_name}_web_nginx`);

	statusLines.push(`Configured: ${chalk.green("yes")}`);
	statusLines.push(`Pinned release: ${chalk.cyan(config.release.version)}`);
	statusLines.push(`Stack: ${stackRunning ? chalk.green(config.services.stack_name) : chalk.yellow("not running")}`);
	statusLines.push(`Bootstrap: ${bootstrapComplete ? chalk.green("complete") : chalk.yellow("pending")}`);
	statusLines.push(`Active API slot: ${chalk.cyan(generated.deployment.active_slot)}`);
	statusLines.push(`API: ${api === "healthy" ? chalk.green(api) : api === "missing" ? chalk.red(api) : chalk.yellow(api)}`);
	statusLines.push(`Web: ${web === "healthy" ? chalk.green(web) : web === "missing" ? chalk.red(web) : chalk.yellow(web)}`);
	statusLines.push(`Landing: ${chalk.dim("omitted")}`);

	if (!bootstrapComplete) {
		return {
			statusLines,
			nextSteps: [
				"`envsync-deploy bootstrap` to create infrastructure, runtime secrets, and generated state",
				"`envsync-deploy bootstrap --force` for non-interactive automation",
			],
		};
	}

	if (api !== "healthy" || web !== "healthy") {
		return {
			statusLines,
			nextSteps: [
				"`envsync-deploy deploy` to reconcile services to the pinned release",
				"`envsync-deploy health --json` to inspect exact slot and observability state",
			],
		};
	}

	return {
		statusLines,
		nextSteps: [
			"`envsync-deploy health --json` for machine-readable checks",
			"`envsync-deploy upgrade` to move to the current deploy-cli release",
			"`envsync-deploy backup` before an upgrade or major change",
		],
	};
}

function printOperatorOverview() {
	const overview = buildOperatorOverview();
	const commonCommands = [
		"`envsync-deploy setup`",
		"`envsync-deploy remove --force`",
		"`envsync-deploy bootstrap --force`",
		"`envsync-deploy deploy`",
		"`envsync-deploy upgrade`",
		"`envsync-deploy license issue-cert`",
		"`envsync-deploy health --json`",
		"`envsync-deploy plan-topology --json`",
		"`envsync-deploy backup`",
		"`envsync-deploy export-keys`",
		"`envsync-deploy restore <archive> --keys <bundle>`",
		"`envsync-deploy promote`",
		"`envsync-deploy rollback`",
	];
	const importantNotes = [
		"`bootstrap` is destructive",
		"`upgrade` updates the pinned release target automatically",
		"blue/green keeps the previous API slot for rollback",
		"self-hosted release targets must be x.y.z or x.y.z-rc.N",
	];

	console.log(chalk.bold("EnvSync Self-Host Deploy CLI"));
	printHealthSection("Current Status");
	for (const line of overview.statusLines) {
		console.log(`  ${line}`);
	}

	printHealthSection("Recommended Next Step");
	for (const line of overview.nextSteps) {
		console.log(`  - ${line}`);
	}

	printHealthSection("Common Commands");
	for (const line of commonCommands) {
		console.log(`  - ${line}`);
	}

	printHealthSection("Important Notes");
	for (const line of importantNotes) {
		console.log(`  - ${line}`);
	}
}

function assertSemverVersion(version: string, label = "release version") {
	assertDeployReleaseVersion(version, label);
}

function versionedImages(version: string, edition: "oss" | "enterprise" = "enterprise") {
	assertSemverVersion(version);
	const web =
		edition === "oss"
			? `ghcr.io/envsync-cloud/envsync-web-oss-static:${version}`
			: `ghcr.io/envsync-cloud/envsync-web-static:${version}`;
	// Enterprise API image bundles manage surface (/api/v1/manage); no second process.
	const api =
		edition === "oss"
			? `ghcr.io/envsync-cloud/envsync-api:${version}`
			: `ghcr.io/envsync-cloud/envsync-api-enterprise:${version}`;
	return {
		api,
		atrium: renderHelpers.ATRIUM_IMAGE,
		web,
		landing: `ghcr.io/envsync-cloud/envsync-landing-static:${version}`,
	};
}

function defaultSourceConfig(version: string) {
	return {
		repo_url: DEFAULT_SOURCE_REPO_URL,
		ref: `v${version}`,
	};
}

function isOssConfig(config: DeployConfig) {
	if (getForcedDeployEdition() === "oss") {
		return true;
	}
	if (getForcedDeployEdition() === "enterprise") {
		return false;
	}
	return config.edition === "oss";
}

function isManagedVersionedImage(
	image: string | undefined,
	key: keyof Pick<DeployConfig["images"], "api" | "atrium" | "web" | "landing">,
) {
	if (typeof image !== "string") {
		return false;
	}
	if (key === "api") {
		return (
			image.startsWith(MANAGED_VERSIONED_IMAGE_PREFIXES.api)
			|| image.startsWith(MANAGED_VERSIONED_IMAGE_PREFIXES.api_enterprise)
		);
	}
	if (key === "web") {
		return (
			image.startsWith(MANAGED_VERSIONED_IMAGE_PREFIXES.web)
			|| image.startsWith(MANAGED_VERSIONED_IMAGE_PREFIXES.web_oss)
		);
	}
	return image.startsWith(MANAGED_VERSIONED_IMAGE_PREFIXES[key]);
}

function resolveReleaseVersion(raw: Partial<DeployConfig>) {
	const releaseVersion = raw.release?.version;
	if (releaseVersion) {
		assertSemverVersion(releaseVersion);
		return releaseVersion;
	}
	if (typeof raw.release_channel === "string" && raw.release_channel.length > 0) {
		if (DEPLOY_RELEASE_VERSION_RE.test(raw.release_channel)) {
			return raw.release_channel;
		}
		if (raw.release_channel === "stable" || raw.release_channel === "latest") {
			throw new Error(
				"Legacy release channel config is no longer supported for self-hosted installs. Set an exact release version in /etc/envsync/deploy.yaml.",
			);
		}
		throw new Error(`Invalid legacy release channel '${raw.release_channel}'. Set an exact release version in /etc/envsync/deploy.yaml.`);
	}
	return getDeployCliVersion();
}

function requireDefined<T>(value: T | undefined, label: string): T {
	if (value === undefined) {
		throw new Error(`Missing ${label} in ${DEPLOY_YAML}. Run setup again.`);
	}
	return value;
}

function normalizeBackupRecipients(value: unknown): string[] | undefined {
	if (value == null) return undefined;
	if (!Array.isArray(value) || value.some(item => typeof item !== "string" || item.trim().length === 0)) {
		throw new Error("backup.recipients must be a list of age recipient strings");
	}
	return value.map(item => item.trim());
}

function normalizeSnapshotRetentionDays(value: unknown) {
	if (value == null) return DEFAULT_SNAPSHOT_RETENTION_DAYS;
	const days = typeof value === "number" ? value : Number(value);
	if (!Number.isInteger(days) || days < 0) {
		throw new Error("upgrade.snapshot_retention_days must be a non-negative integer");
	}
	return days;
}

function normalizeConfig(raw: Partial<DeployConfig>): DeployConfig {
	const version = resolveReleaseVersion(raw);
	const forced = getForcedDeployEdition();
	const edition = forced ?? raw.edition ?? "enterprise";
	const derivedImages = versionedImages(version, edition);
	const { release_channel: _legacyReleaseChannel, ...rest } = raw;
	const rootDomain = requireDefined(raw.domain?.root_domain, "domain.root_domain");
	const acmeEmail = requireDefined(raw.domain?.acme_email, "domain.acme_email");
	const stackName = requireDefined(raw.services?.stack_name, "services.stack_name");
	if (forced && raw.edition && raw.edition !== forced) {
		logWarn(`Ignoring deploy.yaml edition=${raw.edition}; this CLI is forced to edition=${forced}.`);
	}
	return {
		...rest,
		edition,
		source: {
			repo_url: raw.source?.repo_url ?? DEFAULT_SOURCE_REPO_URL,
			ref: `v${version}`,
		},
		release: {
			version,
		},
		domain: {
			root_domain: rootDomain,
			acme_email: acmeEmail,
		},
		images: {
			api: !raw.images?.api || isManagedVersionedImage(raw.images.api, "api") ? derivedImages.api : raw.images.api,
			atrium: renderHelpers.resolvePinnedAtriumImage(raw.images?.atrium, derivedImages.atrium),
			web: !raw.images?.web || isManagedVersionedImage(raw.images.web, "web") ? derivedImages.web : raw.images.web,
			landing: !raw.images?.landing || isManagedVersionedImage(raw.images.landing, "landing")
				? derivedImages.landing
				: raw.images.landing,
			clickstack: raw.images?.clickstack ?? renderHelpers.CLICKSTACK_IMAGE,
			traefik: raw.images?.traefik ?? "traefik:v3.6.6",
			otel_agent: raw.images?.otel_agent ?? "otel/opentelemetry-collector-contrib:0.111.0",
		},
		services: {
			stack_name: stackName,
			api_port: requireDefined(raw.services?.api_port, "services.api_port"),
			public_http_port: raw.services?.public_http_port ?? 80,
			public_https_port: raw.services?.public_https_port ?? 443,
			clickstack_ui_port: requireDefined(raw.services?.clickstack_ui_port, "services.clickstack_ui_port"),
			clickstack_otlp_http_port: requireDefined(raw.services?.clickstack_otlp_http_port, "services.clickstack_otlp_http_port"),
			clickstack_otlp_grpc_port: requireDefined(raw.services?.clickstack_otlp_grpc_port, "services.clickstack_otlp_grpc_port"),
			atrium_port: raw.services?.atrium_port ?? 8080,
			rustfs_port: requireDefined(raw.services?.rustfs_port, "services.rustfs_port"),
			rustfs_console_port: requireDefined(raw.services?.rustfs_console_port, "services.rustfs_console_port"),
		},
		auth: {
			admin_user: raw.auth?.admin_user ?? "",
			admin_password: raw.auth?.admin_password ?? "",
			web_client_id: requireDefined(raw.auth?.web_client_id, "auth.web_client_id"),
			api_client_id: requireDefined(raw.auth?.api_client_id, "auth.api_client_id"),
			cli_client_id: requireDefined(raw.auth?.cli_client_id, "auth.cli_client_id"),
			management_client_id: raw.auth?.management_client_id ?? "management",
			github_client_id: raw.auth?.github_client_id,
			github_client_secret: raw.auth?.github_client_secret,
			gitlab_client_id: raw.auth?.gitlab_client_id,
			gitlab_client_secret: raw.auth?.gitlab_client_secret,
			google_client_id: raw.auth?.google_client_id,
			google_client_secret: raw.auth?.google_client_secret,
		},
		observability: {
			retention_days: requireDefined(raw.observability?.retention_days, "observability.retention_days"),
			public_obs: requireDefined(raw.observability?.public_obs, "observability.public_obs"),
			alert_webhook_url: raw.observability?.alert_webhook_url,
			alert_webhook_headers: raw.observability?.alert_webhook_headers ?? {},
		},
		backup: {
			output_dir: requireDefined(raw.backup?.output_dir, "backup.output_dir"),
			encrypted: requireDefined(raw.backup?.encrypted, "backup.encrypted"),
			recipients: normalizeBackupRecipients(raw.backup?.recipients),
		},
		smtp: {
			host: requireDefined(raw.smtp?.host, "smtp.host"),
			port: requireDefined(raw.smtp?.port, "smtp.port"),
			secure: requireDefined(raw.smtp?.secure, "smtp.secure"),
			user: requireDefined(raw.smtp?.user, "smtp.user"),
			pass: requireDefined(raw.smtp?.pass, "smtp.pass"),
			from: requireDefined(raw.smtp?.from, "smtp.from"),
		},
		exposure: {
			public_auth: requireDefined(raw.exposure?.public_auth, "exposure.public_auth"),
			public_obs: requireDefined(raw.exposure?.public_obs, "exposure.public_obs"),
			mailpit_enabled: requireDefined(raw.exposure?.mailpit_enabled, "exposure.mailpit_enabled"),
			s3_public: requireDefined(raw.exposure?.s3_public, "exposure.s3_public"),
			s3_console_public: requireDefined(raw.exposure?.s3_console_public, "exposure.s3_console_public"),
		},
		upgrade: {
			maintenance_mode_enabled: raw.upgrade?.maintenance_mode_enabled ?? true,
			db_snapshot_on_api_upgrade: raw.upgrade?.db_snapshot_on_api_upgrade ?? true,
			keep_failed_upgrade_db_snapshot: raw.upgrade?.keep_failed_upgrade_db_snapshot ?? true,
			snapshot_retention_days: normalizeSnapshotRetentionDays(raw.upgrade?.snapshot_retention_days),
		},
		netutils: normalizeNetutilsForwards(raw.netutils?.forwards, stackName, raw.netutils?.enabled ?? false),
		vpn: {
			provider: raw.vpn?.provider ?? "none",
			internal_domain: raw.vpn?.internal_domain ?? "envsync.local",
			nb_setup_key: raw.vpn?.nb_setup_key ?? "",
		},
		license: raw.license ? {
			server_url: raw.license.server_url,
			key: raw.license.key,
			install_fingerprint: raw.license.install_fingerprint ?? deterministicInstallFingerprint(rootDomain, stackName),
			certificate_bundle_file: raw.license.certificate_bundle_file,
			lease_ttl_seconds: raw.license.lease_ttl_seconds,
			certificate_validity_days: raw.license.certificate_validity_days,
		} : raw.edition === "oss" ? undefined : {
			install_fingerprint: deterministicInstallFingerprint(rootDomain, stackName),
			certificate_validity_days: 1095,
		},
		analytics: raw.analytics
			? {
					posthog_key: raw.analytics.posthog_key,
					posthog_host: raw.analytics.posthog_host,
					disabled: raw.analytics.disabled,
				}
			: undefined,
	};
}

function emptyGeneratedState(): DeployGeneratedState {
	return {
		openfga: {
			store_id: "",
			model_id: "",
		},
		deployment: {
			active_slot: "blue",
			previous_slot: "",
			maintenance_mode: false,
			slots: {
				blue: emptyApiSlotState(),
				green: emptyApiSlotState(),
			},
		},
		clickstack: {
			operator_email: "",
			operator_password: "",
			access_key: "",
			browser_api_key: "",
		},
		secrets: {
			s3_secret_key: "",
			atrium_db_password: "",
			atrium_management_client_secret: "",
			atrium_data_key: "",
			atrium_web_client_secret: "",
			atrium_api_client_secret: "",
			openfga_db_password: "",
			minikms_root_key: "",
			minikms_session_signing_key: "",
			minikms_db_password: "",
			saml_session_secret: "",
			flagsmith_db_password: "",
			flagsmith_server_key_ref: "",
		},
		bootstrap: {
			completed_at: "",
		},
	};
}

function normalizeGeneratedState(raw?: Partial<DeployGeneratedState>): DeployGeneratedState {
	const defaults = emptyGeneratedState();
	return {
		openfga: {
			store_id: raw?.openfga?.store_id ?? defaults.openfga.store_id,
			model_id: raw?.openfga?.model_id ?? defaults.openfga.model_id,
		},
		deployment: {
			active_slot: normalizeApiSlot(raw?.deployment?.active_slot ?? defaults.deployment.active_slot),
			previous_slot: raw?.deployment?.previous_slot === "blue" || raw?.deployment?.previous_slot === "green"
				? raw.deployment.previous_slot
				: defaults.deployment.previous_slot,
			maintenance_mode: raw?.deployment?.maintenance_mode ?? defaults.deployment.maintenance_mode,
			slots: {
				blue: normalizeApiSlotState(raw?.deployment?.slots?.blue),
				green: normalizeApiSlotState(raw?.deployment?.slots?.green),
			},
		},
		clickstack: {
			operator_email: raw?.clickstack?.operator_email ?? defaults.clickstack.operator_email,
			operator_password: raw?.clickstack?.operator_password ?? defaults.clickstack.operator_password,
			access_key: raw?.clickstack?.access_key ?? defaults.clickstack.access_key,
			browser_api_key: raw?.clickstack?.browser_api_key ?? defaults.clickstack.browser_api_key,
		},
		secrets: {
			s3_secret_key: raw?.secrets?.s3_secret_key ?? defaults.secrets.s3_secret_key,
			atrium_db_password: legacyGeneratedSecret(raw, "atrium_db_password", "keycloak_db_password") ?? defaults.secrets.atrium_db_password,
			atrium_management_client_secret: legacyGeneratedSecret(raw, "atrium_management_client_secret") ?? defaults.secrets.atrium_management_client_secret,
			atrium_data_key: legacyGeneratedSecret(raw, "atrium_data_key") ?? defaults.secrets.atrium_data_key,
			atrium_web_client_secret: legacyGeneratedSecret(raw, "atrium_web_client_secret", "keycloak_web_client_secret") ?? defaults.secrets.atrium_web_client_secret,
			atrium_api_client_secret: legacyGeneratedSecret(raw, "atrium_api_client_secret", "keycloak_api_client_secret") ?? defaults.secrets.atrium_api_client_secret,
			openfga_db_password: raw?.secrets?.openfga_db_password ?? defaults.secrets.openfga_db_password,
			minikms_root_key: raw?.secrets?.minikms_root_key ?? defaults.secrets.minikms_root_key,
			minikms_session_signing_key:
				raw?.secrets?.minikms_session_signing_key ?? defaults.secrets.minikms_session_signing_key,
			minikms_db_password: raw?.secrets?.minikms_db_password ?? defaults.secrets.minikms_db_password,
			saml_session_secret: raw?.secrets?.saml_session_secret ?? defaults.secrets.saml_session_secret,
			...renderHelpers.flagsmithGeneratedSecretFields({
				storedPassword: raw?.secrets?.flagsmith_db_password,
				storedKeyRef: raw?.secrets?.flagsmith_server_key_ref,
			}),
			protected_secrets: normalizeProtectedSecretRefs(raw?.secrets?.protected_secrets),
		},
		bootstrap: {
			completed_at: raw?.bootstrap?.completed_at ?? defaults.bootstrap.completed_at,
		},
	};
}

function readInternalState() {
	if (!exists(INTERNAL_CONFIG_JSON)) return null;
	const raw = JSON.parse(fs.readFileSync(INTERNAL_CONFIG_JSON, "utf8")) as Partial<InternalState>;
	return {
		config: raw.config ? normalizeConfig(raw.config) : undefined,
		generated: normalizeGeneratedState(raw.generated),
	};
}

function loadConfig(): DeployConfig {
	if (!exists(DEPLOY_YAML)) {
		throw new Error(`Missing deploy config at ${DEPLOY_YAML}. Run setup first.`);
	}
	const raw = fs.readFileSync(DEPLOY_YAML, "utf8");
	if (raw.trimStart().startsWith("{")) {
		return normalizeConfig(JSON.parse(raw) as DeployConfig);
	}
	return normalizeConfig(parseSimpleYamlObject(raw) as unknown as DeployConfig);
}

function loadGeneratedEnv() {
	if (!exists(DEPLOY_ENV)) return {};
	return parseEnvFile(fs.readFileSync(DEPLOY_ENV, "utf8"));
}

function mergeGeneratedState(env: RuntimeEnv, generated?: Partial<DeployGeneratedState>) {
	const normalized = normalizeGeneratedState(generated);
	return normalizeGeneratedState({
		openfga: {
			store_id: env.OPENFGA_STORE_ID ?? normalized.openfga.store_id,
			model_id: env.OPENFGA_MODEL_ID ?? normalized.openfga.model_id,
		},
		deployment: normalized.deployment,
		clickstack: {
			operator_email: env.CLICKSTACK_OPERATOR_EMAIL ?? normalized.clickstack.operator_email,
			operator_password: env.CLICKSTACK_OPERATOR_PASSWORD ?? normalized.clickstack.operator_password,
			access_key: env.CLICKSTACK_ACCESS_KEY ?? normalized.clickstack.access_key,
			browser_api_key: env.CLICKSTACK_BROWSER_API_KEY ?? normalized.clickstack.browser_api_key,
		},
		secrets: {
			s3_secret_key: env.S3_SECRET_KEY ?? normalized.secrets.s3_secret_key, // gitleaks:allow
			atrium_db_password: env.ATRIUM_DB_PASSWORD ?? env.KEYCLOAK_DB_PASSWORD ?? normalized.secrets.atrium_db_password,
			atrium_management_client_secret: env.ATRIUM_MANAGEMENT_CLIENT_SECRET ?? normalized.secrets.atrium_management_client_secret,
			atrium_data_key: env.ATRIUM_DATA_KEY ?? normalized.secrets.atrium_data_key,
			atrium_web_client_secret: env.ATRIUM_WEB_CLIENT_SECRET ?? env.KEYCLOAK_WEB_CLIENT_SECRET ?? normalized.secrets.atrium_web_client_secret,
			atrium_api_client_secret: env.ATRIUM_API_CLIENT_SECRET ?? env.KEYCLOAK_API_CLIENT_SECRET ?? normalized.secrets.atrium_api_client_secret,
			openfga_db_password: env.OPENFGA_DB_PASSWORD ?? normalized.secrets.openfga_db_password,
			minikms_root_key: env.MINIKMS_ROOT_KEY ?? normalized.secrets.minikms_root_key,
			minikms_session_signing_key:
				env.MINIKMS_SESSION_SIGNING_KEY ?? normalized.secrets.minikms_session_signing_key,
			minikms_db_password: env.MINIKMS_DB_PASSWORD ?? normalized.secrets.minikms_db_password,
			saml_session_secret: env.SAML_SESSION_SECRET ?? normalized.secrets.saml_session_secret,
			...renderHelpers.flagsmithGeneratedSecretFields({
				storedPassword: normalized.secrets.flagsmith_db_password,
				storedKeyRef: normalized.secrets.flagsmith_server_key_ref,
				envPassword: env.FLAGSMITH_DB_PASSWORD,
				envKeyRef: env.FLAGSMITH_SERVER_KEY_REF,
			}),
		},
		bootstrap: normalized.bootstrap,
	});
}

function normalizeProtectedSecretRefs(value: unknown): ProtectedSecretRef[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const refs: ProtectedSecretRef[] = [];
	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const record = item as Record<string, unknown>;
		if (typeof record.id !== "string" || typeof record.file !== "string") continue;
		refs.push({
			id: record.id,
			file: record.file,
			...(typeof record.secret === "string" && record.secret.length > 0 ? { secret: record.secret } : {}),
		});
	}
	return refs;
}

function protectedMaterialRoots() {
	return { secretDir: MINIKMS_SECRET_DIR, deployRoot: DEPLOY_ROOT };
}

function hydrateProtectedSecrets(generated: DeployGeneratedState): DeployGeneratedState {
	const roots = protectedMaterialRoots();
	const rootKey = readExistingMaterial(roots, "minikms_root_key", true);
	const sessionKey = readExistingMaterial(roots, "minikms_session_signing_key", false);
	return {
		...generated,
		secrets: {
			...generated.secrets,
			minikms_root_key: rootKey || generated.secrets.minikms_root_key,
			minikms_session_signing_key: sessionKey || generated.secrets.minikms_session_signing_key,
		},
	};
}

function loadState() {
	const config = loadConfig();
	const internal = readInternalState();
	const generated = hydrateProtectedSecrets(mergeGeneratedState(loadGeneratedEnv(), internal?.generated));
	return { config, generated };
}

function ensureGeneratedRuntimeState(config: DeployConfig, generated: DeployGeneratedState) {
	const flagsmithSecrets = renderHelpers.flagsmithGeneratedSecretFields({
		storedPassword: generated.secrets.flagsmith_db_password,
		storedKeyRef: generated.secrets.flagsmith_server_key_ref,
	});
	return normalizeGeneratedState({
		openfga: generated.openfga,
		deployment: generated.deployment,
		clickstack: {
			operator_email: generated.clickstack.operator_email || `operator@${config.domain.root_domain}`,
			operator_password: generated.clickstack.operator_password || randomStrongPassword(),
			access_key: generated.clickstack.access_key || `envsync-selfhost-${config.domain.root_domain}-dashboard-access-key`,
			browser_api_key: generated.clickstack.browser_api_key,
		},
		secrets: {
			s3_secret_key: generated.secrets.s3_secret_key || randomSecret(16),
			atrium_db_password: generated.secrets.atrium_db_password || randomSecret(),
			atrium_management_client_secret: generated.secrets.atrium_management_client_secret || randomSecret(),
			atrium_data_key: generated.secrets.atrium_data_key || randomBytes(32).toString("base64"),
			atrium_web_client_secret: generated.secrets.atrium_web_client_secret || randomSecret(),
			atrium_api_client_secret: generated.secrets.atrium_api_client_secret || randomSecret(),
			openfga_db_password: generated.secrets.openfga_db_password || randomSecret(),
			minikms_root_key: generated.secrets.minikms_root_key || randomBytes(32).toString("hex"),
			minikms_session_signing_key:
				generated.secrets.minikms_session_signing_key || generateMinikmsSessionSigningKey(),
			minikms_db_password: generated.secrets.minikms_db_password || randomSecret(),
			saml_session_secret: generated.secrets.saml_session_secret || randomBytes(32).toString("hex"),
			flagsmith_db_password: flagsmithSecrets.flagsmith_db_password || randomSecret(),
			flagsmith_server_key_ref: flagsmithSecrets.flagsmith_server_key_ref,
		},
		bootstrap: generated.bootstrap,
	});
}

function resetBootstrapGeneratedState(generated: DeployGeneratedState) {
	return normalizeGeneratedState({
		openfga: {
			store_id: "",
			model_id: "",
		},
		deployment: {
			active_slot: "blue",
			previous_slot: "",
			maintenance_mode: false,
			slots: {
				blue: emptyApiSlotState(),
				green: emptyApiSlotState(),
			},
		},
		clickstack: generated.clickstack,
		secrets: generated.secrets,
		bootstrap: {
			completed_at: "",
		},
	});
}

function legacyGeneratedSecret(raw: Partial<DeployGeneratedState> | undefined, next: string, previous?: string) {
	const secrets = raw?.secrets as Record<string, string> | undefined;
	if (!secrets) return undefined;
	return secrets[next] ?? (previous ? secrets[previous] : undefined);
}

function slotServiceName(slot: ApiSlot) {
	return `envsync_api_${slot}`;
}

function serviceStackName(config: DeployConfig, serviceName: string) {
	return `${config.services.stack_name}_${serviceName}`;
}

function slotStackServiceName(config: DeployConfig, slot: ApiSlot) {
	return serviceStackName(config, slotServiceName(slot));
}

function slotHasApiDeployment(state: ApiSlotState) {
	return state.api_image.length > 0;
}

function createSteadyApiDeploymentState(
	config: DeployConfig,
	generated: DeployGeneratedState,
): DeployGeneratedState["deployment"] {
	const deployment = normalizeGeneratedState(generated).deployment;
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
				release_version: config.release.version,
				deployed_at: deployment.slots[activeSlot].deployed_at,
			},
		},
	};
}

function prepareApiSlotStateForTarget(state: ApiSlotState, config: DeployConfig) {
	return normalizeApiSlotState({
		...state,
		api_image: config.images.api,
		release_version: config.release.version,
	});
}

function stampApiSlotState(state: ApiSlotState, config: DeployConfig) {
	return normalizeApiSlotState({
		...state,
		api_image: config.images.api,
		release_version: config.release.version,
		deployed_at: new Date().toISOString(),
	});
}

function createPromotionCandidateState(
	config: DeployConfig,
	generated: DeployGeneratedState,
): DeployGeneratedState["deployment"] | null {
	const deployment = createSteadyApiDeploymentState(config, generated);
	const activeSlot = deployment.active_slot;
	const activeState = deployment.slots[activeSlot];
	if (!slotHasApiDeployment(activeState) || activeState.api_image === config.images.api) {
		return null;
	}
	const targetSlot = otherApiSlot(activeSlot);
	return normalizeGeneratedState({
		...generated,
		deployment: {
			active_slot: activeSlot,
			previous_slot: deployment.previous_slot,
			maintenance_mode: deployment.maintenance_mode,
			slots: {
				...deployment.slots,
				[targetSlot]: prepareApiSlotStateForTarget(deployment.slots[targetSlot], config),
			},
		},
	}).deployment;
}

function createPromotedApiDeploymentState(
	config: DeployConfig,
	generated: DeployGeneratedState,
): DeployGeneratedState["deployment"] {
	const candidate = createPromotionCandidateState(config, generated);
	if (!candidate) {
		return createSteadyApiDeploymentState(config, generated);
	}
	const currentActive = candidate.active_slot;
	const targetSlot = otherApiSlot(currentActive);
	return {
		active_slot: targetSlot,
		previous_slot: currentActive,
		maintenance_mode: candidate.maintenance_mode,
		slots: {
			...candidate.slots,
			[targetSlot]: stampApiSlotState(candidate.slots[targetSlot], config),
		},
	};
}

function createRolledBackApiDeploymentState(generated: DeployGeneratedState): DeployGeneratedState["deployment"] {
	const deployment = generated.deployment;
	const rollbackSlot = deployment.previous_slot;
	if (!rollbackSlot) {
		throw new Error("No rollback target is available. A previous promoted slot has not been recorded yet.");
	}
	if (!slotHasApiDeployment(deployment.slots[rollbackSlot])) {
		throw new Error(`Rollback target slot '${rollbackSlot}' has no deployed API image recorded.`);
	}
	return {
		active_slot: rollbackSlot,
		previous_slot: deployment.active_slot,
		maintenance_mode: deployment.maintenance_mode,
		slots: deployment.slots,
	};
}

function markActiveApiSlotDeployed(config: DeployConfig, deployment: DeployGeneratedState["deployment"]) {
	const activeSlot = deployment.active_slot;
	if (!slotHasApiDeployment(deployment.slots[activeSlot])) {
		return deployment;
	}
	return {
		...deployment,
		slots: {
			...deployment.slots,
			[activeSlot]: stampApiSlotState(deployment.slots[activeSlot], config),
		},
	};
}

function touchApiSlotDeployment(deployment: DeployGeneratedState["deployment"], slot: ApiSlot) {
	if (!slotHasApiDeployment(deployment.slots[slot])) {
		return deployment;
	}
	return {
		...deployment,
		slots: {
			...deployment.slots,
			[slot]: {
				...deployment.slots[slot],
				deployed_at: new Date().toISOString(),
			},
		},
	};
}

// Phase 7: duplicate local render helpers removed — use ./render (renderHelpers) only.

const ATRIUM_HEALTHCHECK_STAMP = `${renderHelpers.ATRIUM_HEALTHCHECK_IMAGE}\n`;

function ensureAtriumHealthcheckBinary() {
	const target = renderHelpers.atriumHealthcheckHostPath(DEPLOY_ROOT);
	const stampPath = `${target}.image`;
	if (currentOptions.dryRun) {
		logDryRun(`Would install ${renderHelpers.ATRIUM_HEALTHCHECK_IMAGE} at ${target} for the auth service /health check`);
		return;
	}
	if (exists(target) && exists(stampPath) && fs.readFileSync(stampPath, "utf8") === ATRIUM_HEALTHCHECK_STAMP) {
		return;
	}
	ensureDir(path.dirname(target));
	const name = `envsync-atrium-healthcheck-${process.pid}`;
	logStep("Installing the auth HTTP healthcheck helper");
	run("docker", ["rm", "-f", name]);
	run("docker", ["create", "--name", name, renderHelpers.ATRIUM_HEALTHCHECK_IMAGE]);
	try {
		fs.rmSync(target, { force: true });
		run("docker", ["cp", `${name}:/bin/busybox`, target]);
		fs.chmodSync(target, 0o755);
		fs.writeFileSync(stampPath, ATRIUM_HEALTHCHECK_STAMP, { mode: 0o644 });
	} finally {
		run("docker", ["rm", "-f", name]);
	}
}

function writeDeployArtifacts(config: DeployConfig, generated: DeployGeneratedState) {
	ensureAtriumHealthcheckBinary();
	const setupToken = currentOptions.dryRun
		? (orgSetup.readSetupTokenFile(SETUP_TOKEN_FILE) ?? orgSetup.generateSetupToken())
		: orgSetup.ensureSetupTokenFile(SETUP_TOKEN_FILE);
	const existingEnv = loadGeneratedEnv();
	// Upgrade and deploy both render here. Only bootstrap used to generate this
	// password, so state saved by an older CLI still has it empty and render throws.
	// Fill it once. A password that is already set is not rotated.
	const ensuredFlagsmith = renderHelpers.ensureFlagsmithDbPassword(generated, {
		envPassword: existingEnv.FLAGSMITH_DB_PASSWORD,
	});
	const flagsmithDbPassword = ensuredFlagsmith.secrets.flagsmith_db_password;
	if (!flagsmithDbPassword) {
		throw new Error("flagsmith_db_password is not set. Generate a unique password before rendering the stack.");
	}
	generated.secrets.flagsmith_db_password = flagsmithDbPassword;
	if (!generated.secrets.atrium_data_key) {
		generated.secrets.atrium_data_key = randomBytes(32).toString("base64");
	}
	const generatedEnv = renderHelpers.buildRuntimeEnv(config, generated, { setupToken });
	const merged = renderHelpers.mergeRuntimeEnvLocalFirst(generatedEnv, existingEnv);
	const protectedEnvKeys = new Set<string>(PROTECTED_ENV_KEYS);
	const runtimeEnv = renderHelpers.reconcileFlagsmithServerKeyRef(generatedEnv, omitProtectedEnv(merged.env));
	for (const key of merged.forced) {
		if (protectedEnvKeys.has(key)) continue;
		logInfo(`Applying generated ${key} (overriding ${DEPLOY_ENV})`);
	}
	for (const key of merged.kept) {
		if (protectedEnvKeys.has(key)) continue;
		logWarn(
			`Keeping local ${key} from ${DEPLOY_ENV} (template differs). Use \`${cliBin()} set-env ${key} <value> --force\` to replace.`,
		);
	}
	const added = merged.added.filter(key => !protectedEnvKeys.has(key));
	if (added.length > 0) {
		logInfo(`Preserving ${added.length} extra key(s) from ${DEPLOY_ENV}`);
	}
	// Reject a bad MCP_DCR_* value before the env file and atrium config are written.
	renderHelpers.resolveMcpDcrRegistration(runtimeEnv);
	logStep("Rendering deploy artifacts");
	if (!currentOptions.dryRun) {
		orgSetup.ensureSetupTokenFile(SETUP_TOKEN_FILE, setupToken);
		logInfo(`Setup token fingerprint: ${orgSetup.setupTokenFingerprint(setupToken)} (${SETUP_TOKEN_FILE})`);
	}
	syncProtectedSecretFiles(generated);
	writeMinikmsRootCaIfMissing();
	writeMinikmsGrpcTlsIfMissing();
	if (!currentOptions.dryRun) enforceProtectedMaterialModes(protectedMaterialRoots());
	writeFileMaybe(DEPLOY_ENV, renderHelpers.renderEnvFile(runtimeEnv), SECRET_FILE_MODE);
	writeInternalConfig(config, mergeGeneratedState(runtimeEnv, generated));
	writeFileMaybe(
		VERSIONS_LOCK,
		JSON.stringify({ ...config.images, ...renderHelpers.databaseImageLock() }, null, 2) + "\n",
	);
	writeFileMaybe(ATRIUM_CONFIG_FILE, renderHelpers.renderAtriumConfig(config, runtimeEnv), SECRET_FILE_MODE);
	writeFileMaybe(ATRIUM_CLIENTS_FILE, renderHelpers.renderAtriumClients(config, runtimeEnv), SECRET_FILE_MODE);
	copyAtriumBranding();
	writeFileMaybe(TRAEFIK_DYNAMIC_FILE, renderHelpers.renderTraefikDynamicConfig(config, generated));
	writeFileMaybe(BOOTSTRAP_BASE_STACK_FILE, renderHelpers.renderStack(config, runtimeEnv, generated, "base", DEPLOY_RENDER_PATHS), SECRET_FILE_MODE);
	writeFileMaybe(BOOTSTRAP_STACK_FILE, renderHelpers.renderStack(config, runtimeEnv, generated, "bootstrap", DEPLOY_RENDER_PATHS), SECRET_FILE_MODE);
	writeFileMaybe(STACK_FILE, renderHelpers.renderStack(config, runtimeEnv, generated, "full", DEPLOY_RENDER_PATHS), SECRET_FILE_MODE);
	writeFileMaybe(NGINX_WEB_CONF, renderHelpers.renderNginxConf("web", config.domain.root_domain));
	// Landing nginx config omitted on self-host (Phase 2).
	writeFileMaybe(NGINX_API_MAINTENANCE_CONF, renderHelpers.renderApiMaintenanceConf());
	const clickstackIngestKey = (runtimeEnv.CLICKSTACK_INGEST_KEY ?? "").trim();
	writeFileMaybe(
		OTEL_AGENT_CONF,
		renderHelpers.renderOtelAgentConfig(config, {
			otlpEndpoint: runtimeEnv.CLICKSTACK_OTLP_ENDPOINT,
			ingestKey: clickstackIngestKey,
		}),
		clickstackIngestKey ? SECRET_FILE_MODE : undefined,
	);
	writeFileMaybe(CLICKSTACK_CLICKHOUSE_CONF, renderHelpers.renderClickstackClickHouseConfig());
	if (config.vpn?.provider && config.vpn.provider !== "none") {
		writeFileMaybe(NGINX_VPN_CONF, renderHelpers.renderNginxVpnConf(config));
	}
	ensureProtectedSwarmSecrets(config);
	logSuccess(currentOptions.dryRun ? "Deploy artifacts previewed" : "Deploy artifacts written");
}

function saveDesiredConfig(config: DeployConfig) {
	const internal = readInternalState();
	const generated = hydrateProtectedSecrets(mergeGeneratedState(loadGeneratedEnv(), internal?.generated));
	syncProtectedSecretFiles(generated, { generate: false });
	logStep(`Saving desired config to ${DEPLOY_YAML}`);
	writeFileMaybe(DEPLOY_YAML, toYaml(config) + "\n", SECRET_FILE_MODE);
	writeInternalConfig(config, generated);
	logSuccess(currentOptions.dryRun ? "Desired config previewed" : "Desired config saved");
}

function ensureRepoCheckout(config: DeployConfig) {
	logStep(`Ensuring pinned repo checkout at ${config.source.ref}`);
	if (currentOptions.dryRun) {
		logDryRun(`Would ensure repo checkout at ${REPO_ROOT}`);
		return;
	}
	if (hasExplicitRepoOverride()) {
		if (!exists(path.join(REPO_ROOT, ".git"))) {
			throw new Error(`ENVSYNC_REPO_ROOT is set but no git repo was found at ${REPO_ROOT}`);
		}
		logInfo(`Using local repo override at ${REPO_ROOT}`);
		logSuccess("Local repo override is ready");
		return;
	}
	ensureDir(REPO_ROOT);
	if (!exists(path.join(REPO_ROOT, ".git"))) {
		logCommand("git", ["clone", config.source.repo_url, REPO_ROOT]);
		run("git", ["clone", config.source.repo_url, REPO_ROOT]);
	}
	logCommand("git", ["remote", "set-url", "origin", config.source.repo_url]);
	run("git", ["remote", "set-url", "origin", config.source.repo_url], { cwd: REPO_ROOT });
	logCommand("git", ["fetch", "--tags", "--force", "origin"]);
	run("git", ["fetch", "--tags", "--force", "origin"], { cwd: REPO_ROOT });
	logCommand("git", ["checkout", "--force", config.source.ref]);
	run("git", ["checkout", "--force", config.source.ref], { cwd: REPO_ROOT });
	logSuccess(`Pinned repo checkout ready at ${config.source.ref}`);
}

function extractStaticBundle(kind: "web" | "landing", image: string, targetDir: string) {
	logStep(`Extracting ${kind} static bundle from ${image}`);
	if (currentOptions.dryRun) {
		logDryRun(`Would extract ${kind} bundle from ${image} into ${targetDir}`);
		return;
	}
	fs.rmSync(targetDir, { recursive: true, force: true });
	ensureDir(targetDir);
	const containerId = run("docker", ["create", image], { quiet: true }).trim();
	try {
		run("docker", ["cp", `${containerId}:/app/dist/.`, targetDir]);
	} finally {
		run("docker", ["rm", "-f", containerId], { quiet: true });
	}
	staticBundleHelpers.normalizeExtractedStaticBundle(kind, targetDir);
	staticBundleHelpers.validateStaticBundle(kind, targetDir);
	logSuccess(`${kind} static bundle extracted to ${targetDir}`);
}

function releaseAssetDir(kind: "web" | "landing", version: string) {
	return path.join(RELEASES_ROOT, kind, version);
}

function currentReleaseDir(kind: "web" | "landing") {
	return path.join(RELEASES_ROOT, kind, "current");
}

function stageFrontendRelease(kind: "web" | "landing", image: string, version: string) {
	const targetDir = releaseAssetDir(kind, version);
	extractStaticBundle(kind, image, targetDir);
}

function writeFrontendRuntimeConfig(targetDir: string, runtimeConfig: string) {
	writeFile(path.join(targetDir, "runtime-config.js"), runtimeConfig);
}

function syncFrontendReleaseContents(sourceDir: string, targetDir: string) {
	ensureDir(targetDir);
	const deferredEntries = new Set(["index.html", "runtime-config.js"]);
	const entries = fs.readdirSync(sourceDir, { withFileTypes: true });

	for (const entry of entries) {
		if (deferredEntries.has(entry.name)) {
			continue;
		}
		fs.cpSync(path.join(sourceDir, entry.name), path.join(targetDir, entry.name), {
			recursive: true,
			force: true,
		});
	}

	const stagedRuntimeConfig = path.join(sourceDir, "runtime-config.js");
	if (exists(stagedRuntimeConfig)) {
		fs.cpSync(stagedRuntimeConfig, path.join(targetDir, "runtime-config.js"), { force: true });
	}

	const stagedIndex = path.join(sourceDir, "index.html");
	if (exists(stagedIndex)) {
		fs.cpSync(stagedIndex, path.join(targetDir, "index.html"), { force: true });
	}
}

function activateFrontendRelease(kind: "web" | "landing", version: string, runtimeConfig: string) {
	const stagedDir = releaseAssetDir(kind, version);
	const currentDir = currentReleaseDir(kind);
	if (currentOptions.dryRun) {
		logDryRun(`Would activate ${kind} release ${version} into ${currentDir}`);
		logDryRun(`Would write ${kind} runtime-config.js for release ${version}`);
		return;
	}
	if (!exists(stagedDir)) {
		throw new Error(`Missing staged ${kind} release at ${stagedDir}`);
	}
	staticBundleHelpers.validateStaticBundle(kind, stagedDir);
	writeFrontendRuntimeConfig(stagedDir, runtimeConfig);
	ensureDir(currentDir);
	syncFrontendReleaseContents(stagedDir, currentDir);
	staticBundleHelpers.validateStaticBundle(kind, currentDir);
}

function normalizeExtractedStaticBundle(kind: "web" | "landing", targetDir: string) {
	const directIndex = path.join(targetDir, "index.html");
	if (exists(directIndex)) {
		return;
	}

	const childDirs = fs
		.readdirSync(targetDir, { withFileTypes: true })
		.filter(entry => entry.isDirectory())
		.map(entry => path.join(targetDir, entry.name));

	const candidateRoots = childDirs.filter(dir => exists(path.join(dir, "index.html")));
	if (candidateRoots.length !== 1) {
		return;
	}

	const nestedRoot = candidateRoots[0];
	logWarn(`Detected nested ${kind} static bundle root at ${nestedRoot}; flattening into ${targetDir}.`);
	for (const entry of fs.readdirSync(nestedRoot)) {
		fs.cpSync(path.join(nestedRoot, entry), path.join(targetDir, entry), { recursive: true });
	}
	fs.rmSync(nestedRoot, { recursive: true, force: true });
}

function validateStaticBundle(kind: "web" | "landing", targetDir: string) {
	if (exists(path.join(targetDir, "index.html"))) {
		return;
	}

	const entries = exists(targetDir) ? fs.readdirSync(targetDir).slice(0, 20).join(", ") : "";
	throw new Error(
		`Invalid ${kind} static bundle at ${targetDir}: missing index.html${entries ? `. Found: ${entries}` : ""}`,
	);
}

async function maintainUpgradeSnapshots(config: DeployConfig) {
	const days = config.upgrade.snapshot_retention_days;
	if (currentOptions.dryRun) {
		logDryRun(`Would seal unencrypted ${UPGRADE_BACKUPS_ROOT}/envsync-db-preupgrade-*.dump files and prune snapshots older than ${days} days`);
		return;
	}
	ensurePrivateDir(UPGRADE_BACKUPS_ROOT);
	const sealed = await sealPlaintextUpgradeDumps(UPGRADE_BACKUPS_ROOT, config.backup.recipients ?? []);
	if (sealed.length > 0) {
		logInfo(`Sealed ${sealed.length} preupgrade dump(s)`);
		for (const item of sealed) logInfo(item.archivePath);
	}
	const pruned = pruneUpgradeSnapshots(UPGRADE_BACKUPS_ROOT, days);
	if (pruned.removed.length > 0) {
		logInfo(`Pruned ${pruned.removed.length} upgrade snapshot file(s) older than ${days} days`);
		for (const file of pruned.removed) logInfo(file);
	}
}

async function createApiDbUpgradeBackup(config: DeployConfig, fromVersion: string, toVersion: string) {
	const timestamp = new Date().toISOString().replace(/[:]/g, "-");
	const fileName = `envsync-db-preupgrade-${fromVersion || "unknown"}-to-${toVersion}-${timestamp}.dump`;
	const hostPath = path.join(UPGRADE_BACKUPS_ROOT, fileName);
	const sealedPath = `${hostPath}.age`;
	logStep(`Creating API DB upgrade snapshot ${path.basename(sealedPath)}`);
	await maintainUpgradeSnapshots(config);
	if (currentOptions.dryRun) {
		logDryRun(`Would create an age-encrypted upgrade DB snapshot at ${sealedPath} (mode 0600)`);
		return sealedPath;
	}
	ensurePrivateDir(UPGRADE_BACKUPS_ROOT);
	run("docker", [
		"run",
		"--rm",
		"--hostname",
		"envsync-upgrade-dump",
		"--network",
		stackNetworkName(config),
		"-e",
		"PGPASSWORD=envsync-postgres",
		"-v",
		`${UPGRADE_BACKUPS_ROOT}:/backup`,
		renderHelpers.POSTGRES_IMAGE,
		"sh",
		"-lc",
		`pg_dump -h ${serviceStackName(config, "postgres")} -U postgres -d envsync -Fc -f /backup/${fileName}`,
	]);
	const sealed = await sealPlaintextFile(hostPath, sealedPath, config.backup.recipients ?? []);
	logSuccess(`API DB upgrade snapshot created at ${sealed.archivePath}`);
	return sealed.archivePath;
}

async function restoreApiDbUpgradeBackup(config: DeployConfig, backupPath: string) {
	const fileName = path.basename(backupPath);
	logWarn(`Restoring API DB upgrade snapshot ${fileName}`);
	if (currentOptions.dryRun) {
		logDryRun(`Would decrypt and restore upgrade DB snapshot from ${backupPath}`);
		return;
	}
	let restoreName = fileName;
	let tempPlain: string | null = null;
	const bytes = fs.readFileSync(backupPath);
	if (isAgeCiphertext(bytes)) {
		const identityPath = identityPathForArchive(backupPath);
		if (!exists(identityPath)) throw new Error(`Upgrade snapshot identity not found at ${identityPath}`);
		tempPlain = path.join(UPGRADE_BACKUPS_ROOT, `.restore-${Date.now()}.dump`);
		const plain = await decryptBackup(bytes, fs.readFileSync(identityPath, "utf8"));
		fs.writeFileSync(tempPlain, plain, { mode: SECRET_FILE_MODE });
		fs.chmodSync(tempPlain, SECRET_FILE_MODE);
		restoreName = path.basename(tempPlain);
	}
	try {
		run("docker", [
			"run",
			"--rm",
			"--hostname",
			"envsync-upgrade-restore",
			"--network",
			stackNetworkName(config),
			"-e",
			"PGPASSWORD=envsync-postgres",
			"-v",
			`${UPGRADE_BACKUPS_ROOT}:/backup:ro`,
			renderHelpers.POSTGRES_IMAGE,
			"sh",
			"-lc",
			`pg_restore --clean --if-exists --no-owner --no-privileges -h ${serviceStackName(config, "postgres")} -U postgres -d envsync /backup/${restoreName}`,
		]);
	} finally {
		if (tempPlain) fs.rmSync(tempPlain, { force: true });
	}
	logSuccess(`API DB upgrade snapshot restored from ${backupPath}`);
}

function activateFrontendReleaseForState(config: DeployConfig, state: DeployGeneratedState, fallbackVersion = config.release.version) {
	const version = state.deployment.slots[state.deployment.active_slot].release_version || fallbackVersion;
	activateFrontendRelease("web", version, renderHelpers.renderFrontendRuntimeConfig(config, state));
	// Landing activation omitted on self-host (Phase 2).
}

function copyAtriumBranding(repoRoot = REPO_ROOT) {
	const source = path.join(repoRoot, "docker", "atrium", "branding");
	const target = path.join(DEPLOY_ROOT, "atrium-branding");
	if (!exists(source)) {
		logWarn(`Sign-in branding was not found at ${source}. The stock sign-in pages will be used.`);
		return;
	}
	if (currentOptions.dryRun) {
		logDryRun(`Would copy sign-in branding from ${source} to ${target}`);
		return;
	}
	fs.cpSync(source, target, { recursive: true, force: true });
}

function stackNetworkName(config: DeployConfig) {
	return `${config.services.stack_name}_envsync`;
}

function assertSwarmManager() {
	if (currentOptions.dryRun) {
		logDryRun("Skipping Docker Swarm manager validation");
		return;
	}
	logStep("Validating Docker Swarm manager state");
	const state = tryRun("docker", ["info", "--format", "{{.Swarm.LocalNodeState}}|{{.Swarm.ControlAvailable}}"], { quiet: true }).trim();
	if (state !== "active|true") {
		throw new Error("Docker Swarm is not initialized on this node. Run 'docker swarm init' or 'envsync-deploy preinstall' first.");
	}
	logSuccess("Docker Swarm manager is ready");
}

function waitForCommand(
	config: DeployConfig,
	label: string,
	image: string,
	command: string,
	timeoutSeconds = 120,
	env: Record<string, string> = {},
	volumes: string[] = [],
) {
	if (currentOptions.dryRun) {
		logDryRun(`Would wait for ${label}`);
		return;
	}
	logStep(`Waiting for ${label}`);
	const result = waitForLabeledProbes({
		labels: [label],
		timeoutSeconds,
		sleep: sleepSeconds,
		probe: () => {
			const args = ["run", "--rm", "--network", stackNetworkName(config)];
			for (const volume of volumes) {
				args.push("-v", volume);
			}
			for (const [key, value] of Object.entries(env)) {
				args.push("-e", `${key}=${value}`);
			}
			args.push(image, "sh", "-lc", command);
			return commandSucceeds("docker", args);
		},
		onPending: (pendingLabel, elapsedSeconds) => {
			logInfo(`${pendingLabel} not ready after ${Math.floor(elapsedSeconds)}s`);
		},
	});
	if (result.status !== "ready") {
		throw new Error(`Timed out waiting for ${label}`);
	}
	logSuccess(`${label} is ready`);
}

function waitForPostgresService(
	config: DeployConfig,
	label: string,
	host: string,
	user: string,
	password: string,
	timeoutSeconds = 120,
) {
	waitForCommand(config, `${label} database readiness`, renderHelpers.POSTGRES_IMAGE, pgIsReadyCommand(host, user), timeoutSeconds, {
		PGPASSWORD: password,
	});
}

function waitForRedisService(config: DeployConfig, timeoutSeconds = 120) {
	waitForCommand(config, "redis readiness", renderHelpers.REDIS_IMAGE, REDIS_PING_COMMAND, timeoutSeconds);
}

function waitForTcpService(config: DeployConfig, label: string, host: string, port: number, timeoutSeconds = 120) {
	if (currentOptions.dryRun) {
		logDryRun(`Would wait for ${label} at ${host}:${port}`);
		return;
	}
	const deadline = Date.now() + timeoutSeconds * 1000;
	while (Date.now() < deadline) {
		if (commandSucceeds(
			"docker",
			["run", "--rm", "--network", stackNetworkName(config), "alpine:3.20", "sh", "-lc", `nc -z -w 2 ${host} ${port}`],
		)) {
			return;
		}
		sleepSeconds(2);
	}
	throw new Error(`Timed out waiting for ${label} at ${host}:${port}`);
}

function waitForHttpService(config: DeployConfig, label: string, url: string, timeoutSeconds = 120) {
	if (currentOptions.dryRun) {
		logDryRun(`Would wait for ${label} at ${url}`);
		return;
	}
	logStep(`Waiting for ${label} on ${url}`);
	const deadline = Date.now() + timeoutSeconds * 1000;
	while (Date.now() < deadline) {
		if (
			commandSucceeds("docker", [
				"run",
				"--rm",
				"--network",
				stackNetworkName(config),
				"alpine:3.20",
				"sh",
				"-lc",
				`wget -q -O /dev/null ${JSON.stringify(url)}`,
			])
		) {
			logSuccess(`${label} is ready`);
			return;
		}
		sleepSeconds(2);
	}
	throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function serviceContainerId(config: DeployConfig, serviceName: string) {
	const output = tryRun(
		"docker",
		[
			"ps",
			"--filter",
			`label=com.docker.swarm.service.name=${config.services.stack_name}_${serviceName}`,
			"--format",
			"{{.ID}}",
		],
		{ quiet: true },
	);
	return output
		.split(/\r?\n/)
		.map(line => line.trim())
		.find(Boolean) ?? "";
}

function runOpenFgaMigrate(config: DeployConfig, runtimeEnv: RuntimeEnv) {
	logStep("Running OpenFGA datastore migrations");
	if (currentOptions.dryRun) {
		logDryRun("Would run OpenFGA datastore migrations");
		logCommand("docker", [
			"run",
			"--rm",
			"--network",
			stackNetworkName(config),
			"-e",
			"OPENFGA_DATASTORE_ENGINE=postgres",
			"-e",
			`OPENFGA_DATASTORE_URI=postgres://openfga:${runtimeEnv.OPENFGA_DB_PASSWORD}@openfga_db:5432/openfga?sslmode=disable`,
			"openfga/openfga:v1.12.0",
			"migrate",
		]);
		return;
	}
	run("docker", [
		"run",
		"--rm",
		"--network",
		stackNetworkName(config),
		"-e",
		"OPENFGA_DATASTORE_ENGINE=postgres",
		"-e",
		`OPENFGA_DATASTORE_URI=postgres://openfga:${runtimeEnv.OPENFGA_DB_PASSWORD}@openfga_db:5432/openfga?sslmode=disable`,
		"openfga/openfga:v1.12.0",
		"migrate",
	]);
	logSuccess("OpenFGA datastore migrations completed");
}

const MINIKMS_MIGRATE_SQL = [
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/001_initial_schema.sql",
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/002_vault_storage.sql",
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/003_escrow_recovery.sql",
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/004_multi_replica_ha.sql",
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/005_leaf_cert_type.sql",
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/006_env_ca.sql",
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/007_pending_org_ca.sql",
	"psql -v ON_ERROR_STOP=1 -h minikms_db -U postgres -d minikms -f /migrations/008_org_bootstrap_grants.sql",
].join(" && ");

function runMiniKmsMigrate(config: DeployConfig, runtimeEnv: RuntimeEnv) {
	logStep("Running miniKMS datastore migrations");
	if (currentOptions.dryRun) {
		logDryRun("Would run miniKMS datastore migrations");
		logCommand("docker", [
			"run",
			"--rm",
			"--network",
			stackNetworkName(config),
			"-e",
			`PGPASSWORD=${runtimeEnv.MINIKMS_DB_PASSWORD}`,
			"-v",
			`${path.join(REPO_ROOT, "docker/minikms/migrations")}:/migrations:ro`,
			renderHelpers.POSTGRES_IMAGE,
			"sh",
			"-lc",
			MINIKMS_MIGRATE_SQL,
		]);
		return;
	}
	run("docker", [
		"run",
		"--rm",
		"--network",
		stackNetworkName(config),
		"-e",
		`PGPASSWORD=${runtimeEnv.MINIKMS_DB_PASSWORD}`,
		"-v",
		`${path.join(REPO_ROOT, "docker/minikms/migrations")}:/migrations:ro`,
		renderHelpers.POSTGRES_IMAGE,
		"sh",
		"-lc",
		MINIKMS_MIGRATE_SQL,
	]);
	logSuccess("miniKMS datastore migrations completed");
}

function runBootstrapInit(config: DeployConfig) {
	logStep("Running API bootstrap init");
	if (currentOptions.dryRun) {
		logDryRun("Would run API bootstrap init and persist generated OpenFGA IDs");
		logCommand("docker", [
			"run",
			"--rm",
			"--network",
			stackNetworkName(config),
			"--env-file",
			DEPLOY_ENV,
			"-e",
			"SKIP_ROOT_ENV=1",
			"-e",
			"SKIP_ROOT_ENV_WRITE=1",
			config.images.api,
			"bun",
			"run",
			"scripts/prod-init.ts",
			"--json",
			"--skip-migrations",
			"--no-write-root-env",
		]);
		return {
			openfgaStoreId: "",
			openfgaModelId: "",
		};
	}
	const output = run(
		"docker",
		[
			"run",
			"--rm",
			"--network",
			stackNetworkName(config),
			"--env-file",
			DEPLOY_ENV,
			"-e",
			"SKIP_ROOT_ENV=1",
			"-e",
			"SKIP_ROOT_ENV_WRITE=1",
			config.images.api,
			"bun",
			"run",
			"scripts/prod-init.ts",
			"--json",
			"--skip-migrations",
			"--no-write-root-env",
		],
		{ quiet: true },
	).trim();
	const result = parseBootstrapInitJson(output);
	if (!result.openfgaStoreId || !result.openfgaModelId) {
		throw new Error("Bootstrap init did not return OpenFGA IDs");
	}
	logSuccess("API bootstrap init completed");
	return {
		openfgaStoreId: result.openfgaStoreId,
		openfgaModelId: result.openfgaModelId,
	};
}

function parseClickstackBootstrapJson(output: string) {
	const trimmed = output.trim();
	if (!trimmed) {
		throw new Error("ClickStack bootstrap returned no JSON output");
	}

	const lines = trimmed
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(Boolean);

	for (let index = lines.length - 1; index >= 0; index -= 1) {
		const candidate = lines[index]!;
		if (!candidate.startsWith("{") || !candidate.endsWith("}")) continue;
		try {
			return JSON.parse(candidate) as {
				operatorEmail?: string;
				accessKey?: string;
				browserApiKey?: string;
			};
		} catch {
			continue;
		}
	}

	throw new Error(`ClickStack bootstrap returned non-JSON output.\nCaptured stdout:\n${trimmed}`);
}

function runClickstackBootstrap(config: DeployConfig) {
	logStep("Running ClickStack self-host bootstrap");
	const { generated } = loadState();
	if (currentOptions.dryRun) {
		logDryRun("Would bootstrap ClickStack sources and dashboards");
		logCommand("node", [path.join(REPO_ROOT, "scripts/bootstrap-clickstack-selfhost.mjs")]);
		return {
			browserApiKey: generated.clickstack.browser_api_key,
		};
	}
	const deadline = Date.now() + 180 * 1000;
	let lastError = "unknown error";
	while (Date.now() < deadline) {
		try {
			const output = run("node", [path.join(REPO_ROOT, "scripts/bootstrap-clickstack-selfhost.mjs")], {
				env: {
					ENVSYNC_STACK_NAME: config.services.stack_name,
					ENVSYNC_ROOT_DOMAIN: config.domain.root_domain,
					ENVSYNC_CLICKSTACK_OPERATOR_EMAIL: generated.clickstack.operator_email,
					ENVSYNC_CLICKSTACK_OPERATOR_PASSWORD: generated.clickstack.operator_password,
					ENVSYNC_CLICKSTACK_ACCESS_KEY: generated.clickstack.access_key,
					ENVSYNC_CLICKSTACK_BROWSER_API_KEY: generated.clickstack.browser_api_key,
					ENVSYNC_CLICKSTACK_ALERT_WEBHOOK_URL: config.observability.alert_webhook_url ?? "",
					ENVSYNC_CLICKSTACK_ALERT_WEBHOOK_HEADERS: JSON.stringify(config.observability.alert_webhook_headers ?? {}),
				},
				quiet: true,
			});
			const result = parseClickstackBootstrapJson(output);
			logSuccess("ClickStack self-host bootstrap completed");
			return result;
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error);
			sleepSeconds(3);
		}
	}
	throw new Error(`Timed out bootstrapping ClickStack: ${lastError}`);
}

function logClickstackCredentials(generated: DeployGeneratedState) {
	logInfo(`ClickStack operator email: ${generated.clickstack.operator_email}`);
	logInfo(`ClickStack operator password: ${generated.clickstack.operator_password}`);
	logInfo(`ClickStack access key: ${generated.clickstack.access_key}`);
	if (generated.clickstack.browser_api_key) {
		logInfo(`ClickStack browser API key: ${generated.clickstack.browser_api_key}`);
	}
}

function parseBootstrapInitJson(output: string) {
	const trimmed = output.trim();
	if (!trimmed) {
		throw new Error("Bootstrap init returned no JSON output");
	}

	try {
		return JSON.parse(trimmed) as { openfgaStoreId?: string; openfgaModelId?: string };
	} catch {
		const lines = trimmed
			.split(/\r?\n/)
			.map(line => line.trim())
			.filter(Boolean);

		for (let index = lines.length - 1; index >= 0; index -= 1) {
			const candidate = lines[index]!;
			if (!candidate.startsWith("{") || !candidate.endsWith("}")) continue;
			try {
				return JSON.parse(candidate) as { openfgaStoreId?: string; openfgaModelId?: string };
			} catch {
				continue;
			}
		}

		throw new Error(
			`Bootstrap init returned non-JSON output.\nCaptured stdout:\n${trimmed}`,
		);
	}
}

function readRenderedRuntimeConfig(filePath: string) {
	if (!exists(filePath)) return null;
	const raw = fs.readFileSync(filePath, "utf8").trim();
	const prefix = "window.__ENVSYNC_RUNTIME_CONFIG__ = ";
	if (!raw.startsWith(prefix) || !raw.endsWith(";")) return null;
	try {
		return JSON.parse(raw.slice(prefix.length, -1)) as {
			apiBaseUrl?: string;
			appBaseUrl?: string;
			authBaseUrl?: string;
			apiDocsUrl?: string;
			otelEndpoint?: string;
			hyperdxApiKey?: string;
			hyperdxUrl?: string;
			hyperdxDisabled?: boolean;
			releaseVersion?: string;
			activeApiSlot?: ApiSlot;
		};
	} catch {
		return null;
	}
}

function activeApiImage(config: DeployConfig, generated: DeployGeneratedState) {
	const slot = generated.deployment.active_slot;
	return generated.deployment.slots[slot].api_image || config.images.api;
}

function parseMigrationCommandJson(output: string): ApiMigrationCommandResult {
	const trimmed = output.trim();
	if (!trimmed) {
		throw new Error("Migration command returned no JSON output");
	}

	const lines = trimmed
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(Boolean);

	for (let index = lines.length - 1; index >= 0; index -= 1) {
		const candidate = lines[index]!;
		if (!candidate.startsWith("{") || !candidate.endsWith("}")) continue;
		try {
			return JSON.parse(candidate) as ApiMigrationCommandResult;
		} catch {
			continue;
		}
	}

	throw new Error(`Migration command returned non-JSON output.\nCaptured stdout:\n${trimmed}`);
}

function runApiMigrationJsonCommand(config: DeployConfig, image: string, args: string[]) {
	if (currentOptions.dryRun) {
		logDryRun(`Would run API migration command in ${image}: ${args.join(" ")}`);
		return {
			ok: true,
			currentHead: null,
			executedMigrations: [],
		};
	}

	const migrateCli = args.map(arg => JSON.stringify(arg)).join(" ");
	const result = spawnSync(
		"docker",
		[
			"run",
			"--rm",
			"--network",
			stackNetworkName(config),
			"--env-file",
			DEPLOY_ENV,
			"-e",
			"SKIP_ROOT_ENV=1",
			image,
			"sh",
			"-lc",
			[
				"if [ -d /app/packages/envsync-api ]; then cd /app/packages/envsync-api; fi",
				`if [ -f scripts/migrate.enterprise.ts ]; then exec bun run scripts/migrate.enterprise.ts ${migrateCli} --json`,
				`elif [ -f scripts/migrate.ts ]; then exec bun run scripts/migrate.ts ${migrateCli} --json`,
				"else echo 'Migration CLI missing from API image (expected scripts/migrate.ts)' >&2; exit 1; fi",
			].join("; "),
		],
		{ stdio: "pipe", encoding: "utf8" },
	);
	const stdout = typeof result.stdout === "string" ? result.stdout : "";
	const stderr = typeof result.stderr === "string" ? result.stderr : "";
	if (result.error) {
		throw new Error(`API migration ${args.join(" ")} failed: ${result.error.message}`);
	}
	let parsed: ApiMigrationCommandResult | null = null;
	let parseError: string | null = null;
	try {
		parsed = parseMigrationCommandJson(stdout);
	} catch (error) {
		parseError = error instanceof Error ? error.message : String(error);
	}
	const processFailure = migrationProcessFailure({
		status: result.status,
		stdout,
		stderr,
		parsed,
		parseError,
		args,
	});
	if (processFailure) {
		throw new Error(processFailure);
	}
	if (!parsed) {
		throw new Error(parseError ?? "Migration command returned no JSON output");
	}
	return parsed;
}

function getApiMigrationHealth(config: DeployConfig, generated: DeployGeneratedState) {
	try {
		const response = runApiMigrationJsonCommand(config, activeApiImage(config, generated), ["head"]);
		return {
			migration_head: response.currentHead,
			auto_migrate_enabled: false,
		};
	} catch (error) {
		return {
			migration_head: null,
			auto_migrate_enabled: false,
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

function resolveClickstackContainerId(config: DeployConfig) {
	const output = tryRun(
		"docker",
		[
			"ps",
			"--filter",
			`label=com.docker.swarm.service.name=${config.services.stack_name}_clickstack`,
			"--format",
			"{{.ID}}",
		],
		{ quiet: true },
	).trim();
	return output.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? "";
}

function runClickstackMongoJson<T>(config: DeployConfig, script: string): T | null {
	const containerId = resolveClickstackContainerId(config);
	if (!containerId) return null;
	try {
		const payload = Buffer.from(script, "utf8").toString("base64");
		const output = run(
			"docker",
			[
				"exec",
				"-e",
				`HDX_SCRIPT=${payload}`,
				containerId,
				"sh",
				"-lc",
				"printf '%s' \"$HDX_SCRIPT\" | base64 -d >/tmp/envsync-clickstack-health.js && mongo hyperdx --quiet /tmp/envsync-clickstack-health.js",
			],
			{ quiet: true },
		).trim();
		const parsed = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean).at(-1);
		if (!parsed) return null;
		return JSON.parse(parsed) as T;
	} catch {
		return null;
	}
}

function getClickstackSearchState(config: DeployConfig) {
	return runClickstackMongoJson<{
		sourceNames: string[];
		savedSearches: Array<{ name: string; tags?: string[] }>;
		dashboardTags: string[];
	}>(config, `
var team = db.teams.findOne({ name: ${JSON.stringify(CLICKSTACK_SELFHOST_TEAM_NAME)} });
if (!team) {
  print(JSON.stringify({ sourceNames: [], savedSearches: [], dashboardTags: [] }));
  quit();
}

var sourceNames = db.sources.find({ team: team._id }, { name: 1 }).toArray().map(function(source) {
  return source.name;
}).filter(Boolean);

var savedSearches = db.savedsearches.find({ team: team._id }, { name: 1, tags: 1 }).toArray().map(function(search) {
  return {
    name: search.name,
    tags: Array.isArray(search.tags) ? search.tags : []
  };
}).filter(function(search) {
  return Boolean(search.name);
});

var dashboardTags = [];
db.dashboards.find({ team: team._id }, { tags: 1 }).toArray().forEach(function(dashboard) {
  if (Array.isArray(dashboard.tags)) {
    dashboard.tags.forEach(function(tag) {
      dashboardTags.push(tag);
    });
  }
});

print(JSON.stringify({
  sourceNames: sourceNames,
  savedSearches: savedSearches,
  dashboardTags: dashboardTags
}));
`);
}

function hasCompleteBootstrapState(generated: DeployGeneratedState) {
	return REQUIRED_BOOTSTRAP_ENV_KEYS.every(key => {
		switch (key) {
			case "S3_SECRET_KEY":
				return generated.secrets.s3_secret_key.length > 0;
			case "ATRIUM_MANAGEMENT_CLIENT_SECRET":
				return generated.secrets.atrium_management_client_secret.length > 0;
			case "ATRIUM_WEB_CLIENT_SECRET":
				return generated.secrets.atrium_web_client_secret.length > 0;
			case "ATRIUM_API_CLIENT_SECRET":
				return generated.secrets.atrium_api_client_secret.length > 0;
			case "OPENFGA_DB_PASSWORD":
				return generated.secrets.openfga_db_password.length > 0;
			case "MINIKMS_ROOT_KEY":
				return generated.secrets.minikms_root_key.length > 0;
			case "MINIKMS_DB_PASSWORD":
				return generated.secrets.minikms_db_password.length > 0;
			case "OPENFGA_STORE_ID":
				return generated.openfga.store_id.length > 0;
			case "OPENFGA_MODEL_ID":
				return generated.openfga.model_id.length > 0;
			default:
				return false;
		}
	});
}

function assertBootstrapState(generated: DeployGeneratedState) {
	if (!hasCompleteBootstrapState(generated)) {
		throw new Error("Missing bootstrap state. Run 'envsync-deploy bootstrap' first.");
	}
}

function listStackServices(config: DeployConfig) {
	const output = tryRun(
		"docker",
		["stack", "services", config.services.stack_name, "--format", "{{.Name}}|{{.Replicas}}"],
		{ quiet: true },
	);
	const services = new Map<string, ServiceHealth>();
	for (const line of output.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const [name, replicas] = line.split("|");
		services.set(name, parseReplicaHealth(replicas ?? ""));
	}
	return services;
}

function listManagedContainers(config: DeployConfig) {
	const output = tryRun("docker", ["ps", "-aq", "--filter", `name=^/${config.services.stack_name}_`], { quiet: true });
	return output
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(Boolean);
}

function stackExists(config: DeployConfig) {
	const output = tryRun("docker", ["stack", "ls", "--format", "{{.Name}}"], { quiet: true });
	return output
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(Boolean)
		.includes(config.services.stack_name);
}

function waitForStackRemoval(config: DeployConfig, timeoutSeconds = 60) {
	if (currentOptions.dryRun) {
		logDryRun(`Would wait for stack ${config.services.stack_name} to be removed`);
		return;
	}
	const deadline = Date.now() + timeoutSeconds * 1000;
	while (Date.now() < deadline) {
		if (!stackExists(config)) {
			return;
		}
		sleepSeconds(2);
	}
	throw new Error(`Timed out waiting for stack ${config.services.stack_name} to be removed`);
}

async function confirmBootstrapReset(config: DeployConfig) {
	const volumeNames = STACK_VOLUMES.map(volume => stackVolumeName(config, volume));
	const containerIds = listManagedContainers(config);
	const networkName = stackNetworkName(config);
	logWarn("Bootstrap will delete existing EnvSync Docker resources before rebuilding infra.");
	logWarn(`Stack: ${config.services.stack_name}`);
	logWarn(`Network: ${networkName}`);
	logWarn(`Volumes: ${volumeNames.join(", ")}`);
	if (containerIds.length > 0) {
		logWarn(`Containers: ${containerIds.join(", ")}`);
	} else {
		logWarn("Containers: none currently matched");
	}
	logWarn("This removes existing deployment data for the managed EnvSync services.");
	if (currentOptions.force) {
		logWarn("Skipping confirmation because --force was provided.");
		logSuccess("Destructive bootstrap reset confirmed");
		return;
	}
	const response = await askRequired(chalk.bold.red('Type "yes" to continue:'), "Bootstrap");
	if (response !== "yes") {
		throw new Error("Bootstrap aborted. Confirmation did not match 'yes'.");
	}
	logSuccess("Destructive bootstrap reset confirmed");
}

function loadConfigForCleanup() {
	if (!exists(DEPLOY_YAML)) {
		logWarn(`No deploy config found at ${DEPLOY_YAML}; managed runtime cleanup will be skipped.`);
		return null;
	}
	try {
		return loadConfig();
	} catch (error) {
		logWarn(`Deploy config at ${DEPLOY_YAML} is unreadable and managed runtime cleanup will be skipped: ${error instanceof Error ? error.message : String(error)}`);
		return null;
	}
}

async function confirmRemove(config: DeployConfig | null) {
	logWarn("Remove will delete local EnvSync deployment artifacts and managed Docker resources.");
	logWarn(`Targets: ${REMOVE_TARGETS.join(", ")}`);
	if (config) {
		const stackName = config.services.stack_name;
		const networkName = stackNetworkName(config);
		const volumeNames = STACK_VOLUMES.map(volume => stackVolumeName(config, volume));
		logWarn(`Stack: ${stackName}`);
		logWarn(`Network: ${networkName}`);
		logWarn(`Volumes: ${volumeNames.join(", ")}`);
	}
	if (currentOptions.force) {
		logWarn("Skipping confirmation because --force was provided.");
		logSuccess("Destructive remove confirmed");
		return;
	}
	const response = await askRequired(chalk.bold.red(`Type "${REMOVE_CONFIRMATION_TOKEN}" to continue:`), "Remove");
	if (response !== REMOVE_CONFIRMATION_TOKEN) {
		throw new Error(`Remove aborted. Confirmation did not match '${REMOVE_CONFIRMATION_TOKEN}'.`);
	}
	logSuccess("Destructive remove confirmed");
}

function removeTarget(target: string) {
	if (!exists(target)) return;
	if (currentOptions.dryRun) {
		logDryRun(`Would remove ${target}`);
		return;
	}
	fs.rmSync(target, { recursive: true, force: true });
	logInfo(`Removed ${target}`);
}

async function cmdRemove() {
	logSection("Remove");
	const config = loadConfigForCleanup();
	await confirmRemove(config);
	if (config) {
		cleanupBootstrapState(config);
	}
	for (const target of REMOVE_TARGETS) {
		removeTarget(target);
	}
	logSuccess("Remove completed");
}

function cleanupBootstrapState(config: DeployConfig) {
	const volumeNames = STACK_VOLUMES.map(volume => stackVolumeName(config, volume));
	const containerIds = listManagedContainers(config);
	const networkName = stackNetworkName(config);

	logStep("Removing existing EnvSync deployment resources");
	if (currentOptions.dryRun) {
		if (stackExists(config)) {
			logDryRun(`Would remove stack ${config.services.stack_name}`);
			logCommand("docker", ["stack", "rm", config.services.stack_name]);
		} else {
			logDryRun(`No existing stack named ${config.services.stack_name} found`);
		}
		if (containerIds.length > 0) {
			logDryRun(`Would remove containers: ${containerIds.join(", ")}`);
			logCommand("docker", ["rm", "-f", ...containerIds]);
		}
		logDryRun(`Would remove network ${networkName} if present`);
		logCommand("docker", ["network", "rm", networkName]);
		for (const volumeName of volumeNames) {
			logDryRun(`Would remove volume ${volumeName}`);
			logCommand("docker", ["volume", "rm", "-f", volumeName]);
		}
		removeProtectedSwarmSecrets(config);
		logSuccess("Bootstrap cleanup preview completed");
		return;
	}

	if (stackExists(config)) {
		logCommand("docker", ["stack", "rm", config.services.stack_name]);
		run("docker", ["stack", "rm", config.services.stack_name]);
		waitForStackRemoval(config);
	}

	const refreshedContainers = listManagedContainers(config);
	if (refreshedContainers.length > 0) {
		logCommand("docker", ["rm", "-f", ...refreshedContainers]);
		const removed = runIgnoringAbsent("docker", ["rm", "-f", ...refreshedContainers], {
			absentPatterns: ["no such container", "not found"],
		});
		if (!removed) {
			logInfo("Managed containers were already absent");
		}
	}

	if (commandSucceeds("docker", ["network", "inspect", networkName])) {
		logCommand("docker", ["network", "rm", networkName]);
		const removed = runIgnoringAbsent("docker", ["network", "rm", networkName], {
			absentPatterns: ["network", "not found", "no such network"],
		});
		if (!removed) {
			logInfo(`Network ${networkName} was already absent`);
		}
	}

	for (const volumeName of volumeNames) {
		if (commandSucceeds("docker", ["volume", "inspect", volumeName])) {
			logCommand("docker", ["volume", "rm", "-f", volumeName]);
			const removed = runIgnoringAbsent("docker", ["volume", "rm", "-f", volumeName], {
				absentPatterns: ["no such volume", "not found"],
			});
			if (!removed) {
				logInfo(`Volume ${volumeName} was already absent`);
			}
		}
	}

	removeProtectedSwarmSecrets(config);
	logSuccess("Existing EnvSync deployment resources removed");
}

function serviceHealth(services: Map<string, ServiceHealth>, name: string) {
	return services.get(`${name}`) ?? "missing";
}

function apiHealth(services: Map<string, ServiceHealth>, stackName: string): ServiceHealth {
	const blue = serviceHealth(services, `${stackName}_envsync_api_blue`);
	const green = serviceHealth(services, `${stackName}_envsync_api_green`);
	if (blue === "missing" && green === "missing") return "missing";
	if (blue === "healthy" || green === "healthy") return "healthy";
	return "degraded";
}

function probeApiSlotHttp(config: DeployConfig, slot: ApiSlot): boolean {
	const host = `envsync_api_${slot}`;
	const output = tryRun(
		"docker",
		[
			"run",
			"--rm",
			"--network",
			stackNetworkName(config),
			"--entrypoint",
			"bun",
			config.images.api,
			"-e",
			`const r=await fetch("http://${host}:4000/health"); if(!r.ok) process.exit(1); console.log(await r.text());`,
		],
		{ quiet: true },
	);
	return output.includes("ok");
}

function waitForApiSlotHealthy(config: DeployConfig, slot: ApiSlot, timeoutSeconds = 300) {
	if (currentOptions.dryRun) {
		logDryRun(`Would wait for API ${slot} slot readiness`);
		return;
	}
	const deadline = Date.now() + timeoutSeconds * 1000;
	const serviceName = slotStackServiceName(config, slot);
	while (Date.now() < deadline) {
		const services = listStackServices(config);
		if (serviceHealth(services, serviceName) === "healthy" && probeApiSlotHttp(config, slot)) {
			logSuccess(`API ${slot} slot is healthy`);
			return;
		}
		sleepSeconds(3);
	}
	const services = listStackServices(config);
	const ps = tryRun("docker", ["service", "ps", serviceName, "--no-trunc", "--format", "{{.CurrentState}} {{.Error}}"], {
		quiet: true,
	});
	const logs = tryRun("docker", ["service", "logs", "--tail", "80", serviceName], { quiet: true });
	throw new Error(
		`Timed out waiting for API ${slot} slot to become healthy: ${serviceHealth(services, serviceName)}\n${ps}\n${logs}`,
	);
}

function waitForHealthyServices(
	config: DeployConfig,
	checks: Array<{ label: string; getHealth: (services: Map<string, ServiceHealth>) => ServiceHealth }>,
	timeoutSeconds = 180,
) {
	if (currentOptions.dryRun) {
		logDryRun(`Would wait for ${checks.map(check => check.label).join(", ")} service readiness`);
		return;
	}
	const deadline = Date.now() + timeoutSeconds * 1000;
	while (Date.now() < deadline) {
		const services = listStackServices(config);
		const pending = checks.filter(check => check.getHealth(services) !== "healthy");
		if (pending.length === 0) {
			return;
		}
		sleepSeconds(3);
	}
	const services = listStackServices(config);
	const pending = checks
		.map(check => `${check.label}=${check.getHealth(services)}`)
		.join(", ");
	throw new Error(`Timed out waiting for deployed services to become healthy: ${pending}`);
}

function dataPlanePassword(
	kind: "main" | "atrium" | "openfga" | "minikms",
	runtimeEnv: { ATRIUM_DB_PASSWORD: string; OPENFGA_DB_PASSWORD: string; MINIKMS_DB_PASSWORD: string },
) {
	switch (kind) {
		case "main":
			return "envsync-postgres";
		case "atrium":
			return runtimeEnv.ATRIUM_DB_PASSWORD;
		case "openfga":
			return runtimeEnv.OPENFGA_DB_PASSWORD;
		case "minikms":
			return runtimeEnv.MINIKMS_DB_PASSWORD;
	}
}

const DATA_PLANE_SERVICE_SUFFIXES = ["postgres", "redis", "atrium_db", "openfga_db", "minikms_db"] as const;

function expectedDataPlaneImage(stackName: string, serviceName: string): string | null {
	const prefix = `${stackName}_`;
	const suffix = serviceName.startsWith(prefix) ? serviceName.slice(prefix.length) : serviceName;
	if (suffix === "redis") return renderHelpers.REDIS_IMAGE;
	if (suffix === "postgres" || suffix === "atrium_db" || suffix === "openfga_db" || suffix === "minikms_db") {
		return renderHelpers.POSTGRES_IMAGE;
	}
	return null;
}

function waitForDataPlaneServiceUpdates(config: DeployConfig, timeoutSeconds = DEPLOY_DATA_PLANE_TIMEOUT_SECONDS) {
	if (currentOptions.dryRun) {
		logDryRun("Would wait for database and Redis service updates to complete before probing readiness");
		return;
	}
	logStep("Waiting for database and Redis service updates to complete");
	const deployStartedAtMs = lastRenderedStackDeployAtMs ?? Date.now();
	const names = DATA_PLANE_SERVICE_SUFFIXES.map(suffix => `${config.services.stack_name}_${suffix}`);
	const settle = new Map<string, number>(names.map(name => [name, 0]));
	const deadline = Date.now() + timeoutSeconds * 1000;
	while (Date.now() < deadline) {
		const pending: string[] = [];
		let ready = 0;
		for (const name of names) {
			const observed = inspectRollingService(name);
			const expectedImage = expectedDataPlaneImage(config.services.stack_name, name);
			const decision = evaluateDataPlaneUpdate({
				observed,
				deployStartedAtMs,
				settleObservations: settle.get(name) ?? 0,
				imageMatches: expectedImage === null || imageReferenceMatches(observed.image, expectedImage),
			});
			if (decision.action === "fail") {
				throw new Error(`${name} service update ${observed.updateState || "absent"} did not stay with this deploy`);
			}
			if (decision.action === "ready") {
				ready += 1;
				continue;
			}
			settle.set(name, decision.kind === "settling" ? (settle.get(name) ?? 0) + 1 : 0);
			pending.push(`${name}=${observed.updateState || "absent"}:${decision.kind}`);
		}
		if (ready === names.length) {
			return;
		}
		logInfo(`Waiting for data-plane service updates: ${pending.join(", ")}`);
		sleepSeconds(3);
	}
	const pending = names.map(name => `${name}=${inspectRollingService(name).updateState || "absent"}`).join(", ");
	throw new Error(`Timed out waiting for database and Redis service updates to complete: ${pending}`);
}

function waitForDeployDataPlane(
	config: DeployConfig,
	runtimeEnv: { ATRIUM_DB_PASSWORD: string; OPENFGA_DB_PASSWORD: string; MINIKMS_DB_PASSWORD: string },
) {
	waitForDataPlaneServiceUpdates(config);
	for (const wait of deployDataPlaneWaits()) {
		if (wait.kind === "redis") {
			waitForRedisService(config, wait.timeoutSeconds);
			continue;
		}
		waitForPostgresService(
			config,
			wait.label,
			wait.host,
			wait.user,
			dataPlanePassword(wait.password, runtimeEnv),
			wait.timeoutSeconds,
		);
	}
}

function waitForDeployRuntime(config: DeployConfig) {
	for (const wait of deployRuntimeWaits()) {
		if (wait.kind === "http") {
			waitForHttpService(config, wait.label, wait.target, wait.timeoutSeconds);
			continue;
		}
		waitForTcpService(config, wait.label, wait.host, wait.port, wait.timeoutSeconds);
	}
}

function stageColdStartInfra(
	config: DeployConfig,
	runtimeEnv: { ATRIUM_DB_PASSWORD: string; OPENFGA_DB_PASSWORD: string; MINIKMS_DB_PASSWORD: string },
) {
	if (currentOptions.dryRun) {
		logDryRun("Would deploy the infra stack before runtime when Postgres or Redis services are absent");
		logCommand("docker", ["stack", "deploy", "-c", BOOTSTRAP_BASE_STACK_FILE, config.services.stack_name]);
		waitForDeployDataPlane(config, runtimeEnv);
		return;
	}
	const services = listStackServices(config);
	if (!shouldStageInfraFirst(services, config.services.stack_name)) {
		logInfo("Data-plane services are already present; keeping a single stack deploy");
		return;
	}
	logStep("Cold start or restore: deploying infra before runtime");
	deployStackFile(config, "infra", BOOTSTRAP_BASE_STACK_FILE);
	waitForDeployDataPlane(config, runtimeEnv);
}

/** Set when a detached stack deploy is accepted. Convergence is checked later. */
let lastRenderedStackDeployAtMs: number | null = null;

function deployRenderedStack(config: DeployConfig, label: string) {
	deployStackFile(config, label, STACK_FILE);
}

function activeMcpImage(config: DeployConfig, deployment: DeployGeneratedState["deployment"]) {
	return deployment.slots[deployment.active_slot].api_image || config.images.api;
}

/**
 * The rendered MCP service uses the active slot image. Promotion and rollback
 * rewrite that file, then this deploy makes the running service match it.
 */
function deployActiveMcpImage(
	config: DeployConfig,
	deployment: DeployGeneratedState["deployment"],
	label: string,
) {
	const image = activeMcpImage(config, deployment);
	deployRenderedStack(config, label);
	waitForMcpServiceImage(config, image);
}

function waitForMcpServiceImage(config: DeployConfig, image: string) {
	const serviceName = `${config.services.stack_name}_envsync_mcp`;
	if (currentOptions.dryRun) {
		logDryRun(`Would wait until ${serviceName} is running ${image}`);
		return;
	}
	const deadline = Date.now() + ROLLING_UPDATE_WAIT_SECONDS * 1000;
	let last = `${serviceName} has not reported an image`;
	while (Date.now() < deadline) {
		const observed = inspectRollingService(serviceName);
		const progress = classifyUpdateState(observed.updateState);
		const imageOk = imageReferenceMatches(observed.image, image);
		last = `${serviceName} image ${observed.image || "unset"} update ${observed.updateState || "absent"}`;
		if (progress === "failed") {
			throw new Error(`${serviceName} update failed before reaching ${image}`);
		}
		if (imageOk && progress !== "in_progress") {
			logSuccess(`MCP service is running ${image}`);
			return;
		}
		logInfo(last);
		sleepSeconds(3);
	}
	throw new Error(`Timed out waiting for MCP service to run ${image}: ${last}`);
}

function deployStackFile(config: DeployConfig, label: string, stackFile: string) {
	if (currentOptions.dryRun) {
		logDryRun(`Would deploy ${label} stack for ${config.services.stack_name}`);
		logCommand("docker", ["stack", "deploy", "-c", stackFile, config.services.stack_name]);
		logDryRun("Would wait until miniKMS and sign-in updates complete and their specs match");
		return;
	}
	logStep(`Deploying ${label} stack`);
	logCommand("docker", ["stack", "deploy", "-c", stackFile, config.services.stack_name]);
	// Stay detached. --detach=false would block inside this out-of-sequence retry loop.
	const startedAtMs = Date.now();
	for (let attempt = 1; attempt <= 5; attempt += 1) {
		const result = spawnSync("docker", ["stack", "deploy", "-c", stackFile, config.services.stack_name], {
			env: process.env,
			stdio: "pipe",
			encoding: "utf8",
		});
		const stdout = typeof result.stdout === "string" ? result.stdout.trim() : "";
		const stderr = typeof result.stderr === "string" ? result.stderr.trim() : "";
		if (stdout) console.log(stdout);
		if (stderr) console.error(stderr);
		if (result.status === 0) {
			lastRenderedStackDeployAtMs = startedAtMs;
			logInfo(`${label} stack deploy accepted`);
			return;
		}
		const combined = `${stdout}\n${stderr}`.toLowerCase();
		if (attempt < 5 && combined.includes("update out of sequence")) {
			logWarn(`Swarm reported an out-of-sequence service update while deploying ${label}; retrying (${attempt}/5)`);
			sleepSeconds(3);
			continue;
		}
		throw new Error(`Command failed: docker stack deploy -c ${stackFile} ${config.services.stack_name}${stderr ? `\n${stderr}` : ""}`);
	}
}

function inspectRollingService(serviceName: string) {
	const output = tryRun(
		"docker",
		["service", "inspect", serviceName, "--format", ROLLING_INSPECT_FORMAT],
		{ quiet: true },
	);
	return parseRollingInspect(output);
}

function rollingServiceImage(config: DeployConfig, service: RollingServiceName): string {
	return service === "atrium" ? config.images.atrium : renderHelpers.MINIKMS_IMAGE;
}

function describeRollingDecision(
	serviceName: string,
	service: RollingServiceName,
	observed: ObservedRollingService,
	decision: RollingDecision,
	replicaHealth: ServiceHealth,
	expectedImage: string,
) {
	const mismatches = rollingSpecMismatches(service, observed, expectedImage);
	const state = observed.updateState || "absent";
	if (decision.action === "fail" && decision.kind === "rolled_back") {
		const spec = mismatches.length > 0 ? `; spec ${mismatches.join(", ")}` : "";
		return `${serviceName} update ${state} did not keep the requested spec${spec}`;
	}
	if (decision.action === "fail") {
		return `${serviceName} update completed with a different spec (${mismatches.join(", ") || state})`;
	}
	if (decision.action === "wait" && decision.kind === "settling") {
		return `${serviceName} no new update yet; confirming the running spec (${state})`;
	}
	if (decision.action === "wait" && decision.kind === "unhealthy") {
		return `${serviceName} update ${state}; replicas ${replicaHealth}`;
	}
	if (decision.action === "wait" && decision.kind === "spec") {
		return `${serviceName} requested spec is not running yet (${mismatches.join(", ") || state})`;
	}
	return `${serviceName} update ${state}`;
}

function waitForRequestedRollingServices(config: DeployConfig) {
	if (currentOptions.dryRun) {
		logDryRun("Would wait for miniKMS and sign-in update completion, health, and the requested spec");
		return;
	}
	const deployStartedAtMs = lastRenderedStackDeployAtMs ?? Date.now();
	const deadline = Date.now() + ROLLING_UPDATE_WAIT_SECONDS * 1000;
	const services: RollingServiceName[] = ["minikms", "atrium"];
	const settle = new Map<RollingServiceName, number>(services.map(service => [service, 0]));
	let pending: string[] = [];
	while (Date.now() < deadline) {
		const replicaHealth = listStackServices(config);
		pending = [];
		let ready = 0;
		for (const service of services) {
			const serviceName = `${config.services.stack_name}_${service}`;
			const observed = inspectRollingService(serviceName);
			const health = replicaHealth.get(serviceName) ?? "missing";
			const expectedImage = rollingServiceImage(config, service);
			const decision = evaluateRollingService({
				service,
				observed,
				replicaHealth: health,
				deployStartedAtMs,
				settleObservations: settle.get(service) ?? 0,
				expectedImage,
			});
			const detail = describeRollingDecision(serviceName, service, observed, decision, health, expectedImage);
			if (decision.action === "fail") {
				throw new Error(detail);
			}
			if (decision.action === "ready") {
				ready += 1;
				continue;
			}
			settle.set(service, decision.kind === "settling" ? (settle.get(service) ?? 0) + 1 : 0);
			pending.push(detail);
		}
		if (ready === services.length) {
			logSuccess("miniKMS and sign-in updates completed with the requested spec");
			return;
		}
		logInfo(pending.join("; "));
		sleepSeconds(3);
	}
	throw new Error(`Timed out waiting for miniKMS and sign-in updates to complete: ${pending.join("; ")}`);
}

function persistGeneratedState(config: DeployConfig, generated: DeployGeneratedState) {
	if (currentOptions.dryRun) {
		logDryRun("Would persist generated deployment state");
		return;
	}
	writeDeployArtifacts(config, generated);
}

function formatHealthStatus(status: ServiceHealth | boolean) {
	if (status === true || status === "healthy") {
		return `${chalk.green("●")} ${chalk.green(typeof status === "boolean" ? "yes" : status)}`;
	}
	if (status === false || status === "missing") {
		return `${chalk.red("●")} ${chalk.red(typeof status === "boolean" ? "no" : status)}`;
	}
	return `${chalk.yellow("●")} ${chalk.yellow(status)}`;
}

function printHealthLine(label: string, value: string) {
	console.log(`  ${chalk.dim(label.padEnd(22))} ${value}`);
}

function printHealthSection(title: string) {
	console.log(`\n${chalk.bold.blue(title)}`);
}

function printHealthSummary(checks: {
	edition: "oss" | "enterprise";
	deployment_mode?: string;
	first_org?: { ready: boolean; org_count: number | null; error: string | null };
	bootstrap: {
		completed: boolean;
		completed_at: string | null;
		services: Record<string, ServiceHealth>;
	};
	deploy: {
		active_slot: ApiSlot;
		previous_slot: string | null;
		maintenance_mode: boolean;
		api: ServiceHealth;
		api_slots: Record<ApiSlot, {
			service: ServiceHealth;
			image: string | null;
			release_version: string | null;
			deployed_at: string | null;
			active: boolean;
		}>;
		web: ServiceHealth;
		landing: ServiceHealth;
	};
	database: {
		api: {
			migration_head: string | null;
			auto_migrate_enabled: boolean;
			error?: string;
		};
	};
	observability: {
		service: ServiceHealth;
		obs_ui: { url: string; configured: boolean };
		obs_api: { url: string; configured: boolean };
		obs_otlp: { url: string; configured: boolean };
		frontend_otel_endpoint: { web: string; landing: string };
		browser_replay_runtime: {
			web: { configured: boolean; hyperdx_url: string | null };
			landing: { configured: boolean; hyperdx_url: string | null };
		};
		sessions_source: { configured: boolean };
		saved_searches: { configured: boolean; missing: string[] };
		tags: { configured: boolean; missing: string[] };
	};
	public: Record<string, string>;
	frontend_runtime: {
		web: {
			api_base_url: string | null;
			app_base_url: string | null;
			auth_base_url: string | null;
			api_docs_url: string | null;
			release_version: string | null;
			active_api_slot: string | null;
		};
		landing: {
			api_base_url: string | null;
			app_base_url: string | null;
			auth_base_url: string | null;
			api_docs_url: string | null;
			release_version: string | null;
			active_api_slot: string | null;
		};
	};
}) {
	printHealthSection("EnvSync Health");
	printHealthLine("Bootstrap", formatHealthStatus(checks.bootstrap.completed));
	printHealthLine("Deploy API", formatHealthStatus(checks.deploy.api));
	printHealthLine("Web", formatHealthStatus(checks.deploy.web));
	printHealthLine("Landing", formatHealthStatus(checks.deploy.landing));
	printHealthLine("ClickStack", formatHealthStatus(checks.observability.service));
	printHealthLine("Active slot", chalk.cyan(checks.deploy.active_slot));
	printHealthLine("Maintenance mode", checks.deploy.maintenance_mode ? chalk.yellow("enabled") : chalk.green("disabled"));
	if (checks.deployment_mode) {
		printHealthLine("Deployment mode", chalk.cyan(checks.deployment_mode));
	}
	if (checks.first_org) {
		if (checks.first_org.ready) {
			printHealthLine("First org", chalk.green(`ready (count=${checks.first_org.org_count ?? "?"})`));
		} else if (checks.first_org.error) {
			printHealthLine("First org", chalk.yellow(`not ready (${checks.first_org.error})`));
		} else {
			printHealthLine("First org", chalk.yellow("missing — run: envsync-deploy org create"));
		}
	}
	if (checks.deploy.previous_slot) {
		printHealthLine("Rollback slot", chalk.yellow(checks.deploy.previous_slot));
	}

	printHealthSection("Bootstrap");
	printHealthLine("Completed", formatHealthStatus(checks.bootstrap.completed));
	printHealthLine("Completed at", checks.bootstrap.completed_at ?? chalk.dim("not completed"));
	for (const [service, health] of Object.entries(checks.bootstrap.services)) {
		printHealthLine(service, formatHealthStatus(health));
	}

	printHealthSection("Deployment");
	for (const [slot, data] of Object.entries(checks.deploy.api_slots)) {
		const heading = `${slot}${data.active ? " (active)" : ""}`;
		printHealthLine(heading, formatHealthStatus(data.service));
		if (data.release_version) printHealthLine(`${slot} release`, `v${data.release_version}`);
		if (data.image) printHealthLine(`${slot} image`, chalk.dim(data.image));
		if (data.deployed_at) printHealthLine(`${slot} deployed`, data.deployed_at);
	}

	printHealthSection("Database");
	printHealthLine("API migration head", checks.database.api.migration_head ?? chalk.dim("none"));
	printHealthLine("DB auto migrate", checks.database.api.auto_migrate_enabled ? chalk.red("enabled") : chalk.green("disabled"));
	if (checks.database.api.error) {
		printHealthLine("Migration probe", chalk.yellow(checks.database.api.error));
	}

	printHealthSection("Observability");
	printHealthLine("Sessions source", formatHealthStatus(checks.observability.sessions_source.configured));
	printHealthLine("Saved searches", formatHealthStatus(checks.observability.saved_searches.configured));
	if (checks.observability.saved_searches.missing.length > 0) {
		printHealthLine("Missing searches", chalk.yellow(checks.observability.saved_searches.missing.join(", ")));
	}
	printHealthLine("Tags", formatHealthStatus(checks.observability.tags.configured));
	if (checks.observability.tags.missing.length > 0) {
		printHealthLine("Missing tags", chalk.yellow(checks.observability.tags.missing.join(", ")));
	}
	printHealthLine("Replay web", formatHealthStatus(checks.observability.browser_replay_runtime.web.configured));
	printHealthLine("Replay landing", formatHealthStatus(checks.observability.browser_replay_runtime.landing.configured));
	printHealthLine("Obs UI", checks.observability.obs_ui.url);
	printHealthLine("Obs API", checks.observability.obs_api.url);
	printHealthLine("Obs OTLP", checks.observability.obs_otlp.url);

	printHealthSection("Frontend Runtime");
	printHealthLine("Web API", checks.frontend_runtime.web.api_base_url ?? chalk.dim("missing"));
	printHealthLine("Web App", checks.frontend_runtime.web.app_base_url ?? chalk.dim("missing"));
	printHealthLine("Web Auth", checks.frontend_runtime.web.auth_base_url ?? chalk.dim("missing"));
	printHealthLine("Web Docs", checks.frontend_runtime.web.api_docs_url ?? chalk.dim("missing"));
	if (checks.frontend_runtime.web.release_version) {
		printHealthLine("Web Release", `v${checks.frontend_runtime.web.release_version}`);
	}
	if (checks.frontend_runtime.web.active_api_slot) {
		printHealthLine("Web Slot", checks.frontend_runtime.web.active_api_slot);
	}
	printHealthLine("Landing API", checks.frontend_runtime.landing.api_base_url ?? chalk.dim("missing"));
	printHealthLine("Landing App", checks.frontend_runtime.landing.app_base_url ?? chalk.dim("missing"));
	printHealthLine("Landing Auth", checks.frontend_runtime.landing.auth_base_url ?? chalk.dim("missing"));
	printHealthLine("Landing Docs", checks.frontend_runtime.landing.api_docs_url ?? chalk.dim("missing"));
	if (checks.frontend_runtime.landing.release_version) {
		printHealthLine("Landing Release", `v${checks.frontend_runtime.landing.release_version}`);
	}
	if (checks.frontend_runtime.landing.active_api_slot) {
		printHealthLine("Landing Slot", checks.frontend_runtime.landing.active_api_slot);
	}

	printHealthSection("Public URLs");
	for (const [label, url] of Object.entries(checks.public)) {
		printHealthLine(label, url);
	}

	printHealthSection("Next Steps");
	const bin = getForcedDeployEdition() === "enterprise" ? "envsync-deploy-enterprise" : "envsync-deploy";
	if (!checks.bootstrap.completed) {
		printHealthLine("Recommended", chalk.cyan(`${bin} bootstrap`));
		return;
	}
	// Landing is not required on self-host (Phase 2).
	if (checks.deploy.api !== "healthy" || checks.deploy.web !== "healthy") {
		printHealthLine("Recommended", chalk.cyan(`${bin} deploy`));
		return;
	}
	if (checks.first_org && !checks.first_org.ready) {
		printHealthLine("Recommended", chalk.cyan(`${bin} org create --interactive`));
		return;
	}
	printHealthLine("Inspect JSON", chalk.cyan(`${bin} health --json`));
	printHealthLine("Upgrade", chalk.cyan(`${bin} upgrade`));
	printHealthLine("Backup", chalk.cyan(`${bin} backup`));
}

async function cmdPreinstall() {
	ensureDir(HOST_ROOT);
	ensureDir(DEPLOY_ROOT);
	ensureDir(RELEASES_ROOT);
	ensureDir(BACKUPS_ROOT);
	ensureDir(ETC_ROOT);
	ensureDir(LICENSE_ROOT);
	ensureDir(TRAEFIK_STATE_ROOT);
	run("bash", ["-lc", "command -v apt-get >/dev/null"]);
	run("sudo", ["apt-get", "update"]);
	run("sudo", [
		"apt-get",
		"install",
		"-y",
		"docker.io",
		"docker-compose-v2",
		"git",
		"curl",
		"jq",
		"openssl",
		"tar",
		"wireguard-tools",
	]);
	run("sudo", ["systemctl", "enable", "--now", "docker"]);
	try {
		run("docker", ["swarm", "init"]);
	} catch {
	}
	run("docker", ["buildx", "version"]);
	run("bash", ["-lc", "curl -fsSL https://ghcr.io >/dev/null"]);
	run("bash", ["-lc", "curl -fsSL https://acme-v02.api.letsencrypt.org/directory >/dev/null"]);
}

async function cmdSetup() {
	logSection("Setup");
	const rootDomain = await ask("Root domain", "example.com");
	const acmeEmail = await ask("ACME email", `admin@${rootDomain}`);
	const releaseVersion = await ask("Release version", getDeployCliVersion());
	assertSemverVersion(releaseVersion, "release version");
	const releaseImages = versionedImages(releaseVersion, getForcedDeployEdition() ?? "enterprise");
	const smtpHost = await ask("SMTP host", "smtp.example.com");
	const smtpPort = Number(await ask("SMTP port", "587"));
	const smtpSecure = (await ask("SMTP secure (true/false)", "true")) === "true";
	const smtpUser = await ask("SMTP user", "");
	const smtpPass = await ask("SMTP pass", "");
	const smtpFrom = await ask("SMTP from", `noreply@${rootDomain}`);
	const retentionDays = Number(await ask("ClickStack retention days", "30"));
	const publicAuth = (await ask("Expose auth.<domain> publicly (true/false)", "true")) === "true";
	const publicObs = (await ask("Expose obs.<domain> publicly (true/false)", "true")) === "true";
	const mailpitEnabled = (await ask("Enable mailpit (true/false)", "false")) === "true";
	const netutilsEnabled = (await ask("Enable WireGuard jump host access (true/false)", "false")) === "true";
	const netutilsExposeAll = netutilsEnabled
		? (await ask("Expose all EnvSync service ports over WireGuard (true/false)", "false")) === "true"
		: false;
	let netutilsForwards = [] as Array<{ service: string; service_port: number; host_port: number; protocol: "tcp" | "udp" }>;
	if (netutilsEnabled) {
		if (netutilsExposeAll) {
			netutilsForwards = buildNetutilsExposeAllForwards("envsync");
			logInfo("Netutils exposes all preset (auto-generated):");
			for (const forward of netutilsForwards) {
				console.log(`  ${forward.service}:${forward.service_port} -> ${forward.host_port} (${forward.protocol})`);
			}
		} else {
			netutilsForwards = parseNetutilsForwardsFromInput(
				await ask(
					"Netutils forwards (format service:service_port:host_port[:protocol], comma-separated)",
					"postgres:5432:15432:tcp,atrium:8080:18080:tcp",
				),
				"envsync",
			);
		}
	}
	const licenseServerUrl = await ask("Enterprise license server URL", DEFAULT_ENTERPRISE_LICENSE_SERVER_URL);
	const vpnProvider = (await ask("VPN provider for internal service access (netbird/none)", "none")).toLowerCase() as "netbird" | "none";
	let vpnInternalDomain = "envsync.local";
	let vpnNbSetupKey = "";
	if (vpnProvider !== "none") {
		vpnInternalDomain = await ask("Internal root domain", "envsync.local");
		vpnNbSetupKey = await ask("Netbird setup key", "");
	}
	const licenseKey = licenseServerUrl ? await ask("Enterprise license key", "") : "";
	const certificateBundleFile = licenseServerUrl ? "" : await ask("Enterprise certificate bundle file (optional)", "");
	const installFingerprint = deterministicInstallFingerprint(rootDomain, "envsync");

	const config: DeployConfig = {
		edition: "enterprise",
		source: defaultSourceConfig(releaseVersion),
		release: {
			version: releaseVersion,
		},
		domain: { root_domain: rootDomain, acme_email: acmeEmail },
		images: {
			api: releaseImages.api,
			atrium: releaseImages.atrium,
			web: releaseImages.web,
			landing: releaseImages.landing,
			clickstack: renderHelpers.CLICKSTACK_IMAGE,
			traefik: "traefik:v3.6.6",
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
			admin_user: "",
			admin_password: "",
			web_client_id: "envsync-web",
			api_client_id: "envsync-api",
			cli_client_id: "envsync-cli",
			management_client_id: "management",
		},
		observability: {
			retention_days: retentionDays,
			public_obs: publicObs,
		},
		backup: {
			output_dir: BACKUPS_ROOT,
			encrypted: true,
		},
		smtp: {
			host: smtpHost,
			port: smtpPort,
			secure: smtpSecure,
			user: smtpUser,
			pass: smtpPass,
			from: smtpFrom,
		},
		exposure: {
			public_auth: publicAuth,
			public_obs: publicObs,
			mailpit_enabled: mailpitEnabled,
			s3_public: true,
			s3_console_public: true,
		},
		upgrade: {
			maintenance_mode_enabled: true,
			db_snapshot_on_api_upgrade: true,
			keep_failed_upgrade_db_snapshot: true,
			snapshot_retention_days: DEFAULT_SNAPSHOT_RETENTION_DAYS,
		},
		license: {
			server_url: licenseServerUrl || undefined,
			key: licenseKey || undefined,
			install_fingerprint: installFingerprint,
			certificate_bundle_file: certificateBundleFile || undefined,
			certificate_validity_days: 1095,
		},
		netutils: {
			enabled: netutilsEnabled,
			forwards: netutilsForwards,
		},
		vpn: {
			provider: vpnProvider,
			internal_domain: vpnInternalDomain,
			nb_setup_key: vpnNbSetupKey,
		},
	};

	saveDesiredConfig(config);
	logSuccess(`Config written to ${DEPLOY_YAML}`);
	logInfo(`Pinned source checkout: ${config.source.repo_url} @ ${config.source.ref}`);
	logInfo("Create these DNS records:");
	console.log(JSON.stringify(domainMap(rootDomain), null, 2));
}

async function cmdBootstrap() {
	logSection("Bootstrap");
	const { config, generated } = loadState();
	const nextGenerated = ensureGeneratedRuntimeState(config, resetBootstrapGeneratedState(generated));
	const runtimeEnv = renderHelpers.buildRuntimeEnv(config, nextGenerated);
	logReleaseContext(config);
	assertSwarmManager();
	await ensureEnterpriseCertificateBundle(config);
	if (currentOptions.dryRun) {
		logWarn("Dry-run mode: bootstrap reset will be previewed but not executed.");
	}
	await confirmBootstrapReset(config);
	cleanupBootstrapState(config);
	ensureRepoCheckout(config);
	writeDeployArtifacts(config, nextGenerated);
	if (currentOptions.dryRun) {
		logDryRun(`Would deploy base bootstrap stack for ${config.services.stack_name}`);
		logCommand("docker", ["stack", "deploy", "-c", BOOTSTRAP_BASE_STACK_FILE, config.services.stack_name]);
	} else {
		logStep("Deploying base bootstrap stack");
		logCommand("docker", ["stack", "deploy", "-c", BOOTSTRAP_BASE_STACK_FILE, config.services.stack_name]);
		run("docker", ["stack", "deploy", "-c", BOOTSTRAP_BASE_STACK_FILE, config.services.stack_name]);
		logSuccess("Base bootstrap stack deployed");
	}
	waitForPostgresService(config, "postgres", "postgres", "postgres", "envsync-postgres");
	waitForRedisService(config);
	waitForTcpService(config, "rustfs", "rustfs", 9000);
	waitForPostgresService(config, "atrium", "atrium_db", "atrium", runtimeEnv.ATRIUM_DB_PASSWORD);
	waitForPostgresService(config, "openfga", "openfga_db", "openfga", runtimeEnv.OPENFGA_DB_PASSWORD);
	waitForPostgresService(config, "minikms", "minikms_db", "postgres", runtimeEnv.MINIKMS_DB_PASSWORD);
	runOpenFgaMigrate(config, runtimeEnv);
	runMiniKmsMigrate(config, runtimeEnv);
	if (currentOptions.dryRun) {
		logDryRun(`Would deploy runtime bootstrap stack for ${config.services.stack_name}`);
		logCommand("docker", ["stack", "deploy", "-c", BOOTSTRAP_STACK_FILE, config.services.stack_name]);
	} else {
		logStep("Deploying runtime bootstrap stack");
		logCommand("docker", ["stack", "deploy", "-c", BOOTSTRAP_STACK_FILE, config.services.stack_name]);
		run("docker", ["stack", "deploy", "-c", BOOTSTRAP_STACK_FILE, config.services.stack_name]);
		logSuccess("Runtime bootstrap stack deployed");
	}
	waitForHttpService(config, "atrium", "http://atrium:8080/health", 180);
	waitForHttpService(config, "openfga", "http://openfga:8090/stores");
	waitForTcpService(config, "minikms", "minikms", 50051);
	logStep("Running API database migrations");
	runApiMigrationJsonCommand(config, config.images.api, ["latest"]);
	logSuccess("API database migrations completed");
	const initResult = runBootstrapInit(config);
	const clickstackBootstrapResult = runClickstackBootstrap(config);
	const persistedGenerated = normalizeGeneratedState({
		openfga: {
			store_id: initResult.openfgaStoreId,
			model_id: initResult.openfgaModelId,
		},
		deployment: nextGenerated.deployment,
		clickstack: {
			...nextGenerated.clickstack,
			browser_api_key: clickstackBootstrapResult.browserApiKey ?? nextGenerated.clickstack.browser_api_key,
		},
		secrets: nextGenerated.secrets,
		bootstrap: nextGenerated.bootstrap,
	});
	if (!currentOptions.dryRun) {
		writeDeployArtifacts(config, persistedGenerated);
	}
	if (currentOptions.dryRun) {
		logDryRun("Skipping generated OpenFGA ID persistence in preview mode");
		logSuccess("Bootstrap dry-run completed");
		return;
	}
	const bootstrappedGenerated = normalizeGeneratedState({
		openfga: {
			store_id: initResult.openfgaStoreId,
			model_id: initResult.openfgaModelId,
		},
		deployment: nextGenerated.deployment,
		clickstack: persistedGenerated.clickstack,
		secrets: nextGenerated.secrets,
		bootstrap: {
			completed_at: new Date().toISOString(),
		},
	});
	writeDeployArtifacts(config, bootstrappedGenerated);
	logClickstackCredentials(bootstrappedGenerated);
	logSuccess("Bootstrap completed");
	// First org is operator-created (not landing/web). EE requires first org; OSS prompts when TTY.
	await maybeEnsureFirstOrg(config, { required: !isOssConfig(config) });
}

async function resolveApiBaseUrl(config: DeployConfig) {
	const hosts = domainMap(config.domain.root_domain);
	return publicHttpsUrl(config, hosts.api);
}

async function maybeEnsureFirstOrg(config: DeployConfig, options: { required: boolean }) {
	const token = orgSetup.readSetupTokenFile(SETUP_TOKEN_FILE);
	if (!token) {
		logWarn(`No setup token at ${SETUP_TOKEN_FILE}. Run deploy to generate one, then: envsync-deploy org create`);
		return;
	}
	const apiBaseUrl = await resolveApiBaseUrl(config);
	let status: orgSetup.SetupStatus;
	try {
		status = await orgSetup.fetchSetupStatus(apiBaseUrl, token);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		logWarn(`Setup API not reachable yet (${message}). When API is healthy: envsync-deploy org create --interactive`);
		return;
	}
	if (status.first_org_ready) {
		logInfo(`First organization ready (org_count=${status.org_count}).`);
		return;
	}
	if (!status.can_create_organization) {
		logWarn("Cannot create organization (limit reached or setup channel denied).");
		return;
	}
	const interactive = Boolean(process.stdin.isTTY);
	if (!interactive) {
		const msg = "No organization yet. Create one with: envsync-deploy org create --name ... --email ... --password ...";
		if (options.required) {
			logWarn(`Enterprise self-host is not fully ready until first org exists. ${msg}`);
		} else {
			logWarn(msg);
		}
		return;
	}
	logSection("Create first organization");
	logInfo("Self-host does not use public signup. Create the first organization now.");
	try {
		const input = await orgSetup.promptCreateOrgInteractive();
		const result = await orgSetup.createOrgViaSetup(apiBaseUrl, token, input);
		logSuccess(`Organization created (${result.org_id}). Admin user: ${result.admin_user_id}`);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (options.required) {
			logWarn(`First org not created: ${message}. Stack is up; finish with: envsync-deploy org create --interactive`);
		} else {
			logWarn(`Skipped first org: ${message}. You can run: envsync-deploy org create --interactive`);
		}
	}
}

async function cmdOrg(args: string[]) {
	const sub = args[0] ?? "status";
	const rest = args.slice(1);
	const { config } = loadState();
	const token = orgSetup.readSetupTokenFile(SETUP_TOKEN_FILE);
	if (!token) {
		throw new Error(`Setup token missing at ${SETUP_TOKEN_FILE}. Run bootstrap/deploy first.`);
	}
	const apiBaseUrl = await resolveApiBaseUrl(config);

	if (sub === "status") {
		const status = await orgSetup.fetchSetupStatus(apiBaseUrl, token);
		if (rest.includes("--json") || args.includes("--json")) {
			console.log(JSON.stringify(status, null, 2));
		} else {
			logSection("Organization setup status");
			console.log(`deployment_mode: ${status.deployment_mode}`);
			console.log(`edition: ${status.edition}`);
			console.log(`org_count: ${status.org_count}`);
			console.log(`max_orgs: ${status.max_orgs ?? "unlimited"}`);
			console.log(`first_org_ready: ${status.first_org_ready}`);
			console.log(`can_create: ${status.can_create_organization}`);
			console.log(`channel: ${status.channel}`);
		}
		return;
	}

	if (sub === "create") {
		logSection("Create organization (operator setup token)");
		const parsed = orgSetup.parseOrgCreateArgs(rest);
		let input: orgSetup.CreateOrgInput;
		if (parsed.interactive || !parsed.org_name || !parsed.admin_email || !parsed.admin_password) {
			if (!process.stdin.isTTY && (!parsed.org_name || !parsed.admin_email || !parsed.admin_password)) {
				throw new Error("Non-interactive org create requires --name, --email, and --password");
			}
			if (parsed.org_name && parsed.admin_email && parsed.admin_password) {
				input = {
					org_name: parsed.org_name,
					org_slug: parsed.org_slug,
					admin_email: parsed.admin_email,
					admin_full_name: parsed.admin_full_name,
					admin_password: parsed.admin_password,
				};
			} else {
				input = await orgSetup.promptCreateOrgInteractive();
			}
		} else {
			input = {
				org_name: parsed.org_name,
				org_slug: parsed.org_slug,
				admin_email: parsed.admin_email,
				admin_full_name: parsed.admin_full_name,
				admin_password: parsed.admin_password,
			};
		}
		const result = await orgSetup.createOrgViaSetup(apiBaseUrl, token, input);
		if (parsed.json) {
			console.log(JSON.stringify(result, null, 2));
		} else {
			logSuccess(`Organization created: ${result.org_id}`);
			logInfo(`Admin user id: ${result.admin_user_id}`);
			logInfo(`Source channel: ${result.source}${result.first_org ? " (first org)" : ""}`);
		}
		return;
	}

	throw new Error(`Unknown org subcommand: ${sub}. Use: org status | org create`);
}

async function cmdDeploy() {
	logSection("Deploy");
	const { config, generated } = loadState();
	logReleaseContext(config);
	if (!isOssConfig(config) && !currentOptions.dryRun) {
		await ensureEnterpriseCertificateBundle(config);
	}
	assertSwarmManager();
	assertBootstrapState(generated);
	if (!currentOptions.dryRun) {
		const services = listStackServices(config);
		if (
			serviceHealth(services, `${config.services.stack_name}_atrium`) === "missing" ||
			serviceHealth(services, `${config.services.stack_name}_openfga`) === "missing" ||
			serviceHealth(services, `${config.services.stack_name}_minikms`) === "missing"
		) {
			logWarn("Bootstrap services are not running. Recreating from persisted bootstrap state.");
		}
	} else {
		logDryRun("Skipping runtime bootstrap service validation");
	}
	ensureRepoCheckout(config);
	if (!currentOptions.dryRun) {
		ensureDir(currentReleaseDir("web"));
	}
	stageFrontendRelease("web", config.images.web, config.release.version);
	// Landing static release omitted on self-host (Phase 2).

	const originalState = normalizeGeneratedState(generated);
	let currentState = originalState;
	let promoted = false;
	const readinessEnv = renderHelpers.buildRuntimeEnv(config, originalState);
	writeDeployArtifacts(config, originalState);
	stageColdStartInfra(config, readinessEnv);
	const candidateDeployment = createPromotionCandidateState(config, currentState);
	if (candidateDeployment) {
		const targetSlot = otherApiSlot(candidateDeployment.active_slot);
		const candidateState = normalizeGeneratedState({
			...currentState,
			deployment: {
				...candidateDeployment,
				maintenance_mode: config.upgrade.maintenance_mode_enabled,
			},
		});
		const activeImageBeforeUpgrade = currentState.deployment.slots[currentState.deployment.active_slot].api_image || config.images.api;
		const activeReleaseBeforeUpgrade = currentState.deployment.slots[currentState.deployment.active_slot].release_version || config.release.version;
		waitForDeployDataPlane(config, readinessEnv);
		const preUpgradeHead = runApiMigrationJsonCommand(config, activeImageBeforeUpgrade, ["head"]).currentHead;
		let snapshotPath: string | null = null;
		let usedSnapshotRestore = false;
		writeDeployArtifacts(config, candidateState);
		try {
			logInfo(`Deploying release ${config.release.version} into inactive API slot ${targetSlot}`);
			deployRenderedStack(config, `candidate ${targetSlot}`);
			waitForDeployDataPlane(config, readinessEnv);
			logInfo(`API migration head before upgrade: ${preUpgradeHead ?? "none"}`);
			if (config.upgrade.db_snapshot_on_api_upgrade) {
				snapshotPath = await createApiDbUpgradeBackup(config, activeReleaseBeforeUpgrade, config.release.version);
			}
			const latestResult = runApiMigrationJsonCommand(config, config.images.api, ["latest"]);
			const latestFailure = apiMigrationCommandFailure(latestResult);
			if (latestFailure) {
				throw new Error(`API migration latest failed: ${latestFailure}`);
			}
			const postUpgrade = runApiMigrationJsonCommand(config, config.images.api, ["head"]);
			const postUpgradeHead = postUpgrade.currentHead;
			logInfo(`API migration head after upgrade: ${postUpgradeHead ?? "none"}`);
			const stalled = pendingMigrationWhileHeadUnchanged({
				beforeHead: preUpgradeHead,
				afterHead: postUpgradeHead,
				executedMigrations: postUpgrade.executedMigrations ?? latestResult.executedMigrations,
			});
			if (stalled) {
				throw new Error(stalled);
			}
			waitForDeployRuntime(config);
			waitForApiSlotHealthy(config, targetSlot);
			// Migrations first, then convergence, both before promotion. A rollback
			// here still has the API snapshot and has not switched the active slot.
			runMiniKmsMigrate(config, renderHelpers.buildRuntimeEnv(config, candidateState));
			waitForRequestedRollingServices(config);
			currentState = normalizeGeneratedState({
				...candidateState,
				deployment: {
					...createPromotedApiDeploymentState(config, candidateState),
					maintenance_mode: false,
				},
			});
			writeDeployArtifacts(config, currentState);
			deployActiveMcpImage(config, currentState.deployment, "promoted");
			activateFrontendReleaseForState(config, currentState, config.release.version);
			sleepSeconds(3);
			promoted = true;
			if (snapshotPath && !currentOptions.dryRun) {
				removeSealedSnapshot(snapshotPath);
			}
		} catch (error) {
			const rollbackTarget = preUpgradeHead ?? "zero";
			try {
				logWarn(`Candidate deploy failed after migration. Rolling schema back to ${rollbackTarget}.`);
				try {
					runApiMigrationJsonCommand(config, config.images.api, ["rollback_to", rollbackTarget]);
				} catch {
					logWarn(`Rollback with ${config.images.api} failed; retrying with ${activeImageBeforeUpgrade}.`);
					runApiMigrationJsonCommand(config, activeImageBeforeUpgrade, ["rollback_to", rollbackTarget]);
				}
			} catch (rollbackError) {
				if (!snapshotPath) {
					throw new Error(
						`Deploy failed and migration rollback failed: ${error instanceof Error ? error.message : String(error)}\n${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`,
					);
				}
				logWarn(`Migration rollback failed. Restoring DB snapshot ${snapshotPath}.`);
				await restoreApiDbUpgradeBackup(config, snapshotPath);
				usedSnapshotRestore = true;
			}
			const recoveredState = normalizeGeneratedState({
				...originalState,
				deployment: {
					...originalState.deployment,
					maintenance_mode: false,
				},
			});
			writeDeployArtifacts(config, recoveredState);
			deployRenderedStack(config, "rollback recovery");
			// The recovery deploy resubmits the rendered miniKMS and Atrium spec.
			// Report restoration only after data-plane probes and that update have converged.
			waitForDeployDataPlane(config, readinessEnv);
			try {
				waitForRequestedRollingServices(config);
			} catch (rollingError) {
				throw new Error(
					`Deploy failed and rollback recovery did not converge miniKMS and sign-in. ${error instanceof Error ? error.message : String(error)}\n${rollingError instanceof Error ? rollingError.message : String(rollingError)}`,
				);
			}
			waitForDeployRuntime(config);
			waitForApiSlotHealthy(config, recoveredState.deployment.active_slot);
			if (snapshotPath && !config.upgrade.keep_failed_upgrade_db_snapshot && !currentOptions.dryRun) {
				removeSealedSnapshot(snapshotPath);
			}
			throw new Error(
				usedSnapshotRestore
					? `Deploy failed after DB migration. Previous release was restored using DB snapshot recovery. ${error instanceof Error ? error.message : String(error)}`
					: `Deploy failed after DB migration. Previous release was restored. ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	currentState = normalizeGeneratedState({
		...currentState,
		deployment: {
			...createSteadyApiDeploymentState(config, currentState),
			maintenance_mode: false,
		},
	});
	writeDeployArtifacts(config, currentState);
	if (!promoted) {
		activateFrontendReleaseForState(config, currentState, config.release.version);
		deployRenderedStack(config, "steady");
		waitForDeployDataPlane(config, readinessEnv);
		runMiniKmsMigrate(config, renderHelpers.buildRuntimeEnv(config, currentState));
		waitForRequestedRollingServices(config);
		waitForDeployRuntime(config);
	}
	waitForHealthyServices(config, [
		{ label: "traefik", getHealth: services => serviceHealth(services, `${config.services.stack_name}_traefik`) },
		{ label: "atrium", getHealth: services => serviceHealth(services, `${config.services.stack_name}_atrium`) },
		{ label: "openfga", getHealth: services => serviceHealth(services, `${config.services.stack_name}_openfga`) },
		{ label: "minikms", getHealth: services => serviceHealth(services, `${config.services.stack_name}_minikms`) },
		{ label: "clickstack", getHealth: services => serviceHealth(services, `${config.services.stack_name}_clickstack`) },
		{ label: "web", getHealth: services => serviceHealth(services, `${config.services.stack_name}_web_nginx`) },
		{ label: "api", getHealth: services => apiHealth(services, config.services.stack_name) },
	]);
	waitForApiSlotHealthy(config, currentState.deployment.active_slot);
	currentState = normalizeGeneratedState({
		...currentState,
		deployment: markActiveApiSlotDeployed(config, currentState.deployment),
	});
	persistGeneratedState(config, currentState);
	logInfo(`Active API slot: ${currentState.deployment.active_slot}`);
	if (currentState.deployment.previous_slot) {
		logInfo(`Rollback slot: ${currentState.deployment.previous_slot}`);
	}
	logSuccess("Deploy completed");
	await maybeEnsureFirstOrg(config, { required: false });
}

async function cmdPromote(target?: string) {
	logSection("Promote");
	const { config, generated } = loadState();
	logReleaseContext(config);
	assertSwarmManager();
	assertBootstrapState(generated);
	const currentState = normalizeGeneratedState(generated);
	const activeSlot = currentState.deployment.active_slot;
	const targetSlot = target === "blue" || target === "green" ? target : otherApiSlot(activeSlot);
	if (targetSlot === activeSlot) {
		logInfo(`API slot ${targetSlot} is already active`);
		return;
	}
	if (!slotHasApiDeployment(currentState.deployment.slots[targetSlot])) {
		throw new Error(`Cannot promote API slot '${targetSlot}' because it has no deployed image recorded.`);
	}
	const promotedState = normalizeGeneratedState({
		...currentState,
		deployment: {
			active_slot: targetSlot,
			previous_slot: activeSlot,
			maintenance_mode: false,
			slots: currentState.deployment.slots,
		},
	});
	writeDeployArtifacts(config, promotedState);
	deployActiveMcpImage(config, promotedState.deployment, "promoted");
	if (exists(releaseAssetDir("web", promotedState.deployment.slots[targetSlot].release_version))) {
		activateFrontendReleaseForState(config, promotedState);
	} else {
		logWarn(`Missing staged frontend assets for release ${promotedState.deployment.slots[targetSlot].release_version}; leaving current frontend assets unchanged.`);
	}
	sleepSeconds(3);
	waitForApiSlotHealthy(config, targetSlot);
	const persistedState = normalizeGeneratedState({
		...promotedState,
		deployment: touchApiSlotDeployment(promotedState.deployment, targetSlot),
	});
	persistGeneratedState(config, persistedState);
	logInfo(`Active API slot: ${targetSlot}`);
	logInfo(`Rollback slot: ${activeSlot}`);
	logSuccess("Promotion completed");
}

async function cmdRollback() {
	logSection("Rollback");
	const { config, generated } = loadState();
	logReleaseContext(config);
	assertSwarmManager();
	assertBootstrapState(generated);
	const currentState = normalizeGeneratedState(generated);
	const rollbackState = normalizeGeneratedState({
		...currentState,
		deployment: {
			...createRolledBackApiDeploymentState(currentState),
			maintenance_mode: false,
		},
	});
	writeDeployArtifacts(config, rollbackState);
	deployActiveMcpImage(config, rollbackState.deployment, "rollback");
	if (exists(releaseAssetDir("web", rollbackState.deployment.slots[rollbackState.deployment.active_slot].release_version))) {
		activateFrontendReleaseForState(config, rollbackState);
	} else {
		logWarn(`Missing staged frontend assets for release ${rollbackState.deployment.slots[rollbackState.deployment.active_slot].release_version}; leaving current frontend assets unchanged.`);
	}
	sleepSeconds(3);
	waitForApiSlotHealthy(config, rollbackState.deployment.active_slot);
	persistGeneratedState(config, normalizeGeneratedState({
		...rollbackState,
		deployment: touchApiSlotDeployment(rollbackState.deployment, rollbackState.deployment.active_slot),
	}));
	logInfo(`Active API slot: ${rollbackState.deployment.active_slot}`);
	if (rollbackState.deployment.previous_slot) {
		logInfo(`Rollback slot: ${rollbackState.deployment.previous_slot}`);
	}
	logSuccess("Rollback completed");
}

async function cmdHealth(asJson: boolean) {
	const { config, generated } = loadState();
	const hosts = domainMap(config.domain.root_domain);
	const services = listStackServices(config);
	const stackName = config.services.stack_name;
	const traefikDynamic = exists(TRAEFIK_DYNAMIC_FILE) ? fs.readFileSync(TRAEFIK_DYNAMIC_FILE, "utf8") : "";
	const webRuntimeConfig = readRenderedRuntimeConfig(path.join(RELEASES_ROOT, "web", "current", "runtime-config.js"));
	const landingRuntimeConfig = readRenderedRuntimeConfig(path.join(RELEASES_ROOT, "landing", "current", "runtime-config.js"));
	const clickstackSearchState = getClickstackSearchState(config);
	const sourceNames = new Set(clickstackSearchState?.sourceNames ?? []);
	const savedSearchNames = new Set((clickstackSearchState?.savedSearches ?? []).map(search => search.name).filter(Boolean));
	const savedSearchTags = new Set((clickstackSearchState?.savedSearches ?? []).flatMap(search => search.tags ?? []));
	const dashboardTags = new Set(clickstackSearchState?.dashboardTags ?? []);
	const combinedTags = new Set([...savedSearchTags, ...dashboardTags]);
	const databaseHealth = getApiMigrationHealth(config, generated);
	const bootstrapServices = {
		postgres: serviceHealth(services, `${stackName}_postgres`),
		redis: serviceHealth(services, `${stackName}_redis`),
		rustfs: serviceHealth(services, `${stackName}_rustfs`),
		atrium: serviceHealth(services, `${stackName}_atrium`),
		openfga: serviceHealth(services, `${stackName}_openfga`),
		minikms: serviceHealth(services, `${stackName}_minikms`),
	};
	let firstOrg: { ready: boolean; org_count: number | null; error: string | null } = {
		ready: false,
		org_count: null,
		error: null,
	};
	const setupToken = orgSetup.readSetupTokenFile(SETUP_TOKEN_FILE);
	if (setupToken) {
		try {
			const apiBaseUrl = await resolveApiBaseUrl(config);
			const setupStatus = await orgSetup.fetchSetupStatus(apiBaseUrl, setupToken);
			firstOrg = {
				ready: setupStatus.first_org_ready,
				org_count: setupStatus.org_count,
				error: null,
			};
		} catch (error) {
			firstOrg = {
				ready: false,
				org_count: null,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	} else {
		firstOrg.error = `setup token missing at ${SETUP_TOKEN_FILE}`;
	}

	const checks = {
		edition: config.edition ?? "enterprise",
		deployment_mode: "selfhosted",
		first_org: firstOrg,
		bootstrap: {
			completed: hasCompleteBootstrapState(generated) && generated.bootstrap.completed_at.length > 0,
			completed_at: generated.bootstrap.completed_at || null,
			services: bootstrapServices,
		},
		deploy: {
			active_slot: generated.deployment.active_slot,
			previous_slot: generated.deployment.previous_slot || null,
			maintenance_mode: generated.deployment.maintenance_mode,
			api: apiHealth(services, stackName),
			api_slots: {
				blue: {
					service: serviceHealth(services, slotStackServiceName(config, "blue")),
					image: generated.deployment.slots.blue.api_image || null,
					release_version: generated.deployment.slots.blue.release_version || null,
					deployed_at: generated.deployment.slots.blue.deployed_at || null,
					active: generated.deployment.active_slot === "blue",
				},
				green: {
					service: serviceHealth(services, slotStackServiceName(config, "green")),
					image: generated.deployment.slots.green.api_image || null,
					release_version: generated.deployment.slots.green.release_version || null,
					deployed_at: generated.deployment.slots.green.deployed_at || null,
					active: generated.deployment.active_slot === "green",
				},
			},
			web: serviceHealth(services, `${stackName}_web_nginx`),
			landing: "omitted",
		},
		database: {
			api: databaseHealth,
		},
		observability: {
			service: serviceHealth(services, `${stackName}_clickstack`),
			obs_ui: {
				url: publicHttpsUrl(config, hosts.obs),
				configured: traefikDynamic.includes("obs-ui-router"),
			},
			obs_api: {
				url: publicHttpsUrl(config, hosts.obs, "/api"),
				configured: traefikDynamic.includes("obs-api-router"),
			},
			obs_otlp: {
				url: publicHttpsUrl(config, hosts.obs, "/v1/traces"),
				configured: traefikDynamic.includes("obs-otlp-router"),
			},
			frontend_otel_endpoint: {
				web: publicHttpsUrl(config, hosts.obs),
				landing: publicHttpsUrl(config, hosts.obs),
			},
			browser_replay_runtime: {
				web: {
					configured: Boolean(webRuntimeConfig?.hyperdxApiKey && webRuntimeConfig?.hyperdxUrl && !webRuntimeConfig?.hyperdxDisabled),
					hyperdx_url: webRuntimeConfig?.hyperdxUrl ?? null,
				},
				landing: {
					configured: Boolean(landingRuntimeConfig?.hyperdxApiKey && landingRuntimeConfig?.hyperdxUrl && !landingRuntimeConfig?.hyperdxDisabled),
					hyperdx_url: landingRuntimeConfig?.hyperdxUrl ?? null,
				},
			},
			sessions_source: {
				configured: sourceNames.has("Sessions"),
			},
			saved_searches: {
				configured: REQUIRED_CLICKSTACK_SAVED_SEARCHES.every(name => savedSearchNames.has(name)),
				required: [...REQUIRED_CLICKSTACK_SAVED_SEARCHES],
				missing: REQUIRED_CLICKSTACK_SAVED_SEARCHES.filter(name => !savedSearchNames.has(name)),
			},
			tags: {
				configured: REQUIRED_CLICKSTACK_TAGS.every(tag => combinedTags.has(tag)),
				required: [...REQUIRED_CLICKSTACK_TAGS],
				missing: REQUIRED_CLICKSTACK_TAGS.filter(tag => !combinedTags.has(tag)),
			},
		},
		public: {
			...(isOssConfig(config) ? {} : { landing: publicHttpsUrl(config, hosts.landing) }),
			app: publicHttpsUrl(config, hosts.app),
			api: publicHttpsUrl(config, hosts.api, "/health"),
			mcp: publicHttpsUrl(config, hosts.mcp, "/health"),
			auth: publicHttpsUrl(config, hosts.auth, "/.well-known/openid-configuration"),
			obs: publicHttpsUrl(config, hosts.obs),
			track: publicHttpsUrl(config, hosts.track),
		},
		frontend_runtime: {
			web: {
				api_base_url: webRuntimeConfig?.apiBaseUrl ?? null,
				app_base_url: webRuntimeConfig?.appBaseUrl ?? null,
				auth_base_url: webRuntimeConfig?.authBaseUrl ?? null,
				api_docs_url: webRuntimeConfig?.apiDocsUrl ?? null,
				release_version: webRuntimeConfig?.releaseVersion ?? null,
				active_api_slot: webRuntimeConfig?.activeApiSlot ?? null,
			},
			landing: {
				api_base_url: landingRuntimeConfig?.apiBaseUrl ?? null,
				app_base_url: landingRuntimeConfig?.appBaseUrl ?? null,
				auth_base_url: landingRuntimeConfig?.authBaseUrl ?? null,
				api_docs_url: landingRuntimeConfig?.apiDocsUrl ?? null,
				release_version: landingRuntimeConfig?.releaseVersion ?? null,
				active_api_slot: landingRuntimeConfig?.activeApiSlot ?? null,
			},
		},
	};
	if (asJson) {
		console.log(JSON.stringify(checks, null, 2));
		return;
	}
	printHealthSummary(checks);
}

function assertEnvName(name: string) {
	if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
		throw new Error("Environment variable name must match [A-Z_][A-Z0-9_]*.");
	}
}

function cmdGetEnv(name?: string) {
	if (!exists(DEPLOY_ENV)) {
		throw new Error(`Missing ${DEPLOY_ENV}. Run setup/bootstrap first.`);
	}
	const env = loadGeneratedEnv();
	if (!name) {
		for (const key of Object.keys(env).sort()) {
			console.log(key);
		}
		return;
	}
	assertEnvName(name);
	if (!(name in env)) {
		throw new Error(`${name} is not set in ${DEPLOY_ENV}`);
	}
	console.log(env[name]);
}

async function cmdSetEnv(name: string | undefined, value: string) {
	if (!name) {
		throw new Error(`Usage: ${cliBin()} set-env NAME VALUE`);
	}
	assertEnvName(name);
	if ((PROTECTED_ENV_KEYS as readonly string[]).includes(name)) {
		throw new Error(`${name} is not stored in the deploy environment. It is mounted from a Swarm secret.`);
	}
	if (!value) {
		throw new Error(`Usage: ${cliBin()} set-env ${name} VALUE`);
	}
	if (!exists(DEPLOY_ENV)) {
		throw new Error(`Missing ${DEPLOY_ENV}. Run setup/bootstrap first.`);
	}
	const env = loadGeneratedEnv();
	const previous = env[name];
	if (previous !== undefined && previous !== value) {
		logWarn(`${name} is already set in ${DEPLOY_ENV}. Local values are kept on deploy/upgrade.`);
		if (currentOptions.force) {
			logWarn("Replacing because --force was provided.");
		} else {
			const response = await askRequired(chalk.bold(`Overwrite ${name}? [y/N]`), "set-env");
			if (!asBool(response)) {
				logInfo(`Kept existing ${name}`);
				return;
			}
		}
	} else if (previous === undefined) {
		logInfo(`Adding ${name} to ${DEPLOY_ENV}`);
	}
	env[name] = value;
	if (currentOptions.dryRun) {
		logDryRun(`Would write ${name} to ${DEPLOY_ENV}`);
		return;
	}
	writeFileMaybe(DEPLOY_ENV, renderHelpers.renderEnvFile(env), 0o600);
	logSuccess(`Wrote ${name} to ${DEPLOY_ENV}`);
	logInfo(`Redeploy to apply: ${cliBin()} deploy`);
}

async function cmdUpgrade(targetVersion?: string) {
	logSection("Upgrade");
	const { config } = loadState();
	const desiredVersion = targetVersion ?? getDeployCliVersion();
	assertSemverVersion(desiredVersion, "target release version");
	config.release.version = desiredVersion;
	config.source = {
		...config.source,
		ref: `v${desiredVersion}`,
	};
	logReleaseContext(config);
	if (!isOssConfig(config) && !currentOptions.dryRun) {
		await ensureEnterpriseCertificateBundle(config);
	}
	config.images = {
		...config.images,
		...versionedImages(desiredVersion, getForcedDeployEdition() ?? (isOssConfig(config) ? "oss" : "enterprise")),
	};
	saveDesiredConfig(config);
	if (currentOptions.dryRun) {
		logDryRun(`Would upgrade stack to release ${desiredVersion}`);
	}
	await cmdDeploy();
}

async function cmdUpgradeDeps() {
	logSection("Upgrade Dependencies");
	const { config } = loadState();
	logReleaseContext(config);
	config.images.traefik = "traefik:v3.6.6";
	config.images.clickstack = renderHelpers.CLICKSTACK_IMAGE;
	config.images.otel_agent = "otel/opentelemetry-collector-contrib:0.111.0";
	saveDesiredConfig(config);
	if (currentOptions.dryRun) {
		logDryRun("Would refresh dependency image tags and redeploy");
	}
	await cmdDeploy();
}

function sha256File(filePath: string) {
	const hash = createHash("sha256");
	hash.update(fs.readFileSync(filePath));
	return hash.digest("hex");
}

function parseEnterpriseLicenseBundle(raw: unknown): EnterpriseLicenseCertificateBundle {
	if (!raw || typeof raw !== "object") {
		throw new Error("Invalid Enterprise license certificate bundle: expected an object.");
	}
	const candidate = raw as Partial<EnterpriseLicenseCertificateBundle>;
	const requiredStrings: Array<keyof EnterpriseLicenseCertificateBundle> = [
		"certificate_pem",
		"private_key_pem",
		"root_ca_pem",
		"serial_hex",
		"certificate_fingerprint_sha256",
		"root_ca_fingerprint_sha256",
		"issued_at",
		"expires_at",
	];
	for (const key of requiredStrings) {
		if (typeof candidate[key] !== "string" || candidate[key].length === 0) {
			throw new Error(`Invalid Enterprise license certificate bundle: missing ${String(key)}.`);
		}
	}
	if (!candidate.metadata || candidate.metadata.edition !== "enterprise") {
		throw new Error("Invalid Enterprise license certificate bundle: missing enterprise metadata.");
	}
	return candidate as EnterpriseLicenseCertificateBundle;
}

function readEnterpriseLicenseBundle(bundlePath: string): EnterpriseLicenseCertificateBundle {
	return parseEnterpriseLicenseBundle(JSON.parse(fs.readFileSync(bundlePath, "utf8")));
}

function normalizeLicenseServerUrl(serverUrl: string, route: "issue" | "renew") {
	const trimmed = serverUrl.replace(/\/+$/, "");
	return `${trimmed}/v1/certificates/${route}`;
}

async function requestEnterpriseLicenseCertificate(config: DeployConfig, route: "issue" | "renew") {
	const license = config.license;
	if (!license?.server_url) {
		throw new Error(`Missing license.server_url in ${DEPLOY_YAML}. Set it or use license.certificate_bundle_file.`);
	}
	if (!license.key) {
		throw new Error(`Missing license.key in ${DEPLOY_YAML}.`);
	}
	const installFingerprint = license.install_fingerprint || deterministicInstallFingerprint(config.domain.root_domain, config.services.stack_name);
	const response = await fetch(normalizeLicenseServerUrl(license.server_url, route), {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-license-server-access-key": license.key,
		},
		body: JSON.stringify({
			license_key: license.key,
			install_fingerprint: installFingerprint,
			root_domain: config.domain.root_domain,
			stack_name: config.services.stack_name,
			edition: "enterprise",
			requested_validity_days: license.certificate_validity_days ?? 1095,
		}),
	});
	const body = await response.json().catch(() => ({})) as { bundle?: unknown; message?: string; error?: string };
	if (!response.ok || !body.bundle) {
		throw new Error(body.error || body.message || `License certificate ${route} failed with HTTP ${response.status}`);
	}
	return parseEnterpriseLicenseBundle(body.bundle);
}

function writeEnterpriseLicenseBundle(bundle: EnterpriseLicenseCertificateBundle) {
	writeFileMaybe(LICENSE_BUNDLE_FILE, JSON.stringify(bundle, null, 2) + "\n", LICENSE_FILE_MODE);
	writeFileMaybe(
		LICENSE_CERT_FILE,
		bundle.certificate_pem.endsWith("\n") ? bundle.certificate_pem : `${bundle.certificate_pem}\n`,
		LICENSE_FILE_MODE,
	);
	writePrivateKeyMaybe(
		LICENSE_KEY_FILE,
		bundle.private_key_pem.endsWith("\n") ? bundle.private_key_pem : `${bundle.private_key_pem}\n`,
	);
	writeFileMaybe(LICENSE_ROOT_CA_FILE, bundle.root_ca_pem.endsWith("\n") ? bundle.root_ca_pem : `${bundle.root_ca_pem}\n`, LICENSE_FILE_MODE);
}

async function ensureEnterpriseCertificateBundle(config: DeployConfig) {
	if (isOssConfig(config)) return;
	ensureEnterpriseLicenseFilesReadable();
	if (exists(LICENSE_BUNDLE_FILE) && exists(LICENSE_CERT_FILE) && exists(LICENSE_KEY_FILE) && exists(LICENSE_ROOT_CA_FILE)) {
		validateEnterpriseLicenseBundleFiles(config, false);
		return;
	}
	if (currentOptions.dryRun) {
		logDryRun(`Would install or issue Enterprise certificate bundle under ${LICENSE_ROOT}`);
		return;
	}
	if (config.license?.certificate_bundle_file) {
		logStep("Installing Enterprise certificate bundle from configured file");
		const bundle = readEnterpriseLicenseBundle(config.license.certificate_bundle_file);
		writeEnterpriseLicenseBundle(bundle);
		validateEnterpriseLicenseBundleFiles(config, false);
		return;
	}
	if (config.license?.server_url && config.license.key) {
		logStep("Issuing Enterprise certificate bundle from license server");
		const bundle = await requestEnterpriseLicenseCertificate(config, "issue");
		writeEnterpriseLicenseBundle(bundle);
		validateEnterpriseLicenseBundleFiles(config, false);
		return;
	}
	throw new Error(
		`Enterprise deployments require a certificate bundle. Configure license.server_url and license.key, set license.certificate_bundle_file, or run 'envsync-deploy license issue-cert'.`,
	);
}

function validateEnterpriseLicenseBundleFiles(config: DeployConfig, verbose = true) {
	if (isOssConfig(config)) {
		if (verbose) logInfo("OSS deployments do not use Enterprise license certificates.");
		return null;
	}
	const bundle = readEnterpriseLicenseBundle(LICENSE_BUNDLE_FILE);
	if (bundle.metadata.install_fingerprint !== config.license?.install_fingerprint) {
		throw new Error("Installed Enterprise certificate bundle does not match deploy.yaml license.install_fingerprint.");
	}
	if (bundle.metadata.stack_name !== config.services.stack_name) {
		throw new Error("Installed Enterprise certificate bundle does not match deploy.yaml services.stack_name.");
	}
	if (bundle.metadata.root_domain !== config.domain.root_domain) {
		throw new Error("Installed Enterprise certificate bundle does not match deploy.yaml domain.root_domain.");
	}
	for (const filePath of [LICENSE_CERT_FILE, LICENSE_KEY_FILE, LICENSE_ROOT_CA_FILE]) {
		if (!exists(filePath)) throw new Error(`Missing Enterprise license file: ${filePath}`);
	}
	if (verbose) {
		logSuccess(`Enterprise certificate bundle is installed at ${LICENSE_ROOT}`);
		logInfo(`Certificate serial: ${bundle.serial_hex}`);
		logInfo(`Certificate expires: ${bundle.expires_at}`);
	}
	return bundle;
}

async function cmdLicense(action = "validate-cert") {
	logSection("Enterprise License");
	const config = loadConfig();
	if (isOssConfig(config)) {
		logInfo("OSS deployments do not require license verification.");
		return;
	}
	ensureEnterpriseLicenseFilesReadable();
	if (action === "issue-cert" || action === "renew-cert") {
		const route = action === "renew-cert" ? "renew" : "issue";
		if (currentOptions.dryRun) {
			logDryRun(`Would ${route} Enterprise certificate bundle and install it under ${LICENSE_ROOT}`);
			return;
		}
		const bundle = config.license?.certificate_bundle_file
			? readEnterpriseLicenseBundle(config.license.certificate_bundle_file)
			: await requestEnterpriseLicenseCertificate(config, route);
		writeEnterpriseLicenseBundle(bundle);
		validateEnterpriseLicenseBundleFiles(config);
		return;
	}
	if (action === "validate-cert") {
		validateEnterpriseLicenseBundleFiles(config);
		return;
	}
	throw new Error("Unknown license action. Expected issue-cert, renew-cert, or validate-cert.");
}

function stackVolumeName(config: DeployConfig, name: (typeof STACK_VOLUMES)[number]) {
	return `${config.services.stack_name}_${name}`;
}

function hasManagedRuntime(config: DeployConfig) {
	return stackExists(config) || listManagedContainers(config).length > 0;
}

function stopManagedRuntime(config: DeployConfig, label = "Stopping existing EnvSync services") {
	const containerIds = listManagedContainers(config);
	const networkName = stackNetworkName(config);

	logStep(label);
	if (currentOptions.dryRun) {
		if (stackExists(config)) {
			logDryRun(`Would remove stack ${config.services.stack_name}`);
			logCommand("docker", ["stack", "rm", config.services.stack_name]);
		}
		if (containerIds.length > 0) {
			logDryRun(`Would remove containers: ${containerIds.join(", ")}`);
			logCommand("docker", ["rm", "-f", ...containerIds]);
		}
		logDryRun(`Would remove network ${networkName} if present`);
		logCommand("docker", ["network", "rm", networkName]);
		logSuccess("Managed EnvSync runtime stop preview completed");
		return;
	}

	if (stackExists(config)) {
		logCommand("docker", ["stack", "rm", config.services.stack_name]);
		run("docker", ["stack", "rm", config.services.stack_name]);
		waitForStackRemoval(config);
	}

	const refreshedContainers = listManagedContainers(config);
	if (refreshedContainers.length > 0) {
		logCommand("docker", ["rm", "-f", ...refreshedContainers]);
		const removed = runIgnoringAbsent("docker", ["rm", "-f", ...refreshedContainers], {
			absentPatterns: ["no such container", "not found"],
		});
		if (!removed) {
			logInfo("Managed containers were already absent");
		}
	}

	if (commandSucceeds("docker", ["network", "inspect", networkName])) {
		logCommand("docker", ["network", "rm", networkName]);
		const removed = runIgnoringAbsent("docker", ["network", "rm", networkName], {
			absentPatterns: ["network", "not found", "no such network"],
		});
		if (!removed) {
			logInfo(`Network ${networkName} was already absent`);
		}
	}

	logSuccess("Existing EnvSync services stopped");
}

function backupDockerVolume(volumeName: string, targetDir: string) {
	logStep(`Backing up Docker volume ${volumeName}`);
	if (currentOptions.dryRun) {
		logDryRun(`Would back up ${volumeName} into ${targetDir}`);
		return;
	}
	ensureDir(targetDir);
	run("docker", [
		"run",
		"--rm",
		"-v",
		`${volumeName}:/from:ro`,
		"-v",
		`${targetDir}:/to`,
		"alpine:3.20",
		"sh",
		"-lc",
		"cd /from && tar -czf /to/volume.tar.gz .",
	]);
	logSuccess(`Backed up Docker volume ${volumeName}`);
}

function restoreDockerVolume(volumeName: string, sourceDir: string) {
	logStep(`Restoring Docker volume ${volumeName}`);
	if (currentOptions.dryRun) {
		logDryRun(`Would restore ${volumeName} from ${sourceDir}`);
		return;
	}
	run("docker", ["volume", "create", volumeName], { quiet: true });
	run("docker", [
		"run",
		"--rm",
		"-v",
		`${volumeName}:/to`,
		"-v",
		`${sourceDir}:/from:ro`,
		"alpine:3.20",
		"sh",
		"-lc",
		"cd /to && tar -xzf /from/volume.tar.gz",
	]);
	logSuccess(`Restored Docker volume ${volumeName}`);
}

async function cmdBackup() {
	logSection("Backup");
	const { config } = loadState();
	const backupMode = assertBackupMode(config.backup.encrypted, currentOptions.insecureUnencrypted);
	assertIncludeKeysAllowed(currentOptions.includeKeys, backupMode);
	const timestamp = new Date().toISOString().replace(/[:]/g, "-");
	const archiveBase = path.join(config.backup.output_dir, `envsync-backup-${timestamp}`);
	const manifestPath = `${archiveBase}.manifest.json`;
	let tarPath = `${archiveBase}.tar.gz`;
	let identityPath = "";
	let recipient = "";
	const staged = path.join(BACKUPS_ROOT, `staging-${timestamp}`);
	logInfo(`Backup archive target: ${tarPath}`);
	if (currentOptions.dryRun) {
		logDryRun(`Would stage backup files in ${staged}`);
		if (hasManagedRuntime(config)) {
			logWarn("Backup would temporarily stop the EnvSync stack to capture consistent volume data.");
			stopManagedRuntime(config, "Stopping existing EnvSync services for consistent backup");
			logDryRun("Would redeploy the EnvSync stack after the backup archive is created");
		}
		for (const volume of volumesForBackup()) {
			backupDockerVolume(stackVolumeName(config, volume), path.join(staged, "volumes", volume));
		}
		logInfo("Skipping ClickHouse volumes clickstack_ch_data and clickstack_ch_logs");
		if (!isOssConfig(config)) {
			logDryRun(`Would include Enterprise license material from ${LICENSE_ROOT}`);
		}
		if (currentOptions.includeKeys) {
			logDryRun("Would include miniKMS private keys in this age-encrypted data backup");
		} else {
			logDryRun("Would exclude the miniKMS root key, session-signing key, and private PEMs. Restore needs an export-keys bundle");
		}
		logDryRun(`Would seal unencrypted upgrade snapshots in ${UPGRADE_BACKUPS_ROOT} and prune snapshots older than ${config.upgrade.snapshot_retention_days} days`);
		logDryRun(`Would write manifest ${manifestPath}`);
		if (backupMode === "age") {
			logDryRun(`Would encrypt the archive with age and write the identity to ${identityPathForArchive(`${tarPath}.age`)}`);
			logDryRun("Would encrypt any existing plaintext envsync-backup-*.tar.gz files in the output directory and remove them");
		} else {
			logDryRun("Would write a plaintext archive because --insecure-unencrypted was set and backup.encrypted is false");
		}
		logSuccess("Backup dry-run completed");
		console.log(backupMode === "age" ? `${tarPath}.age` : tarPath);
		return;
	}
	ensureDir(config.backup.output_dir);
	ensurePrivateDir(staged);
	await maintainUpgradeSnapshots(config);
	const resumeRuntimeAfterBackup = hasManagedRuntime(config);
	let backupCompleted = false;
	let backupError: unknown = null;
	try {
		if (resumeRuntimeAfterBackup) {
			logWarn("Backup will temporarily stop the EnvSync stack to capture consistent volume data.");
			stopManagedRuntime(config, "Stopping existing EnvSync services for consistent backup");
		}
		const stagedBackup = collectBackupStage(currentOptions.includeKeys);
		for (const file of stagedBackup.files) {
			writeFile(path.join(staged, file.relativePath), file.content, file.mode);
		}
		if (!isOssConfig(config) && exists(LICENSE_ROOT)) {
			fs.cpSync(LICENSE_ROOT, path.join(staged, "license"), { recursive: true });
		}
		const volumesDir = path.join(staged, "volumes");
		for (const volume of volumesForBackup()) {
			backupDockerVolume(stackVolumeName(config, volume), path.join(volumesDir, volume));
		}
		logInfo("Skipping ClickHouse volumes clickstack_ch_data and clickstack_ch_logs");
		run("bash", ["-lc", `tar -czf ${JSON.stringify(tarPath)} -C ${JSON.stringify(staged)} .`]);
		fs.rmSync(staged, { recursive: true, force: true });
		if (backupMode === "age") {
			const sealed = await sealPlaintextArchiveFile(tarPath, config.backup.recipients ?? []);
			tarPath = sealed.archivePath;
			identityPath = sealed.identityPath;
			recipient = sealed.recipient;
			const leftovers = await sealPlaintextBackupArchives(config.backup.output_dir, config.backup.recipients ?? []);
			if (leftovers.length > 0) {
				logInfo(`Encrypted ${leftovers.length} existing plaintext backup archive(s) and removed the plaintext files`);
			}
		}
		const manifest = {
			archive: path.basename(tarPath),
			format: backupMode,
			sha256: sha256File(tarPath),
			created_at: new Date().toISOString(),
			stack_name: config.services.stack_name,
			volumes: volumesForBackup().map(volume => stackVolumeName(config, volume)),
			keys_included: stagedBackup.keys.included,
			keys_excluded: stagedBackup.keys.excluded,
			keys_note: stagedBackup.keys.note,
			...(recipient ? { recipient } : {}),
		};
		writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
		backupCompleted = true;
	} catch (error) {
		backupError = error;
	} finally {
		if (resumeRuntimeAfterBackup) {
			try {
				logStep("Restarting EnvSync services after backup");
				await cmdDeploy();
			} catch (restartError) {
				if (backupError) {
					throw new Error(
						`Backup failed and automatic service restart also failed: ${backupError instanceof Error ? backupError.message : String(backupError)}\n${restartError instanceof Error ? restartError.message : String(restartError)}`,
					);
				}
				throw new Error(
					`Backup archive was created, but automatic service restart failed: ${restartError instanceof Error ? restartError.message : String(restartError)}`,
				);
			}
		}
	}
	if (backupError) {
		throw backupError instanceof Error ? backupError : new Error(String(backupError));
	}
	if (!backupCompleted) {
		throw new Error("Backup did not complete");
	}
	logSuccess("Backup completed");
	console.log(tarPath);
	if (identityPath) {
		logInfo(`Age identity (stored outside the archive): ${identityPath}`);
	}
}

function collectBackupStage(includeKeys: boolean) {
	const textSources = [
		["deploy.env", DEPLOY_ENV],
		["deploy.yaml", DEPLOY_YAML],
		["config.json", INTERNAL_CONFIG_JSON],
		["versions.lock.json", VERSIONS_LOCK],
		["docker-stack.bootstrap.base.yaml", BOOTSTRAP_BASE_STACK_FILE],
		["docker-stack.bootstrap.yaml", BOOTSTRAP_STACK_FILE],
		["docker-stack.yaml", STACK_FILE],
		["traefik-dynamic.yaml", TRAEFIK_DYNAMIC_FILE],
		["atrium-config.yaml", ATRIUM_CONFIG_FILE],
		["atrium-clients.json", ATRIUM_CLIENTS_FILE],
		["otel-agent.yaml", OTEL_AGENT_CONF],
		["clickhouse-listen.xml", CLICKSTACK_CLICKHOUSE_CONF],
	] as const;
	const files = textSources.map(([relativePath, source]) => ({
		relativePath,
		content: fs.readFileSync(source, "utf8"),
		mode: SECRET_FILE_MODE,
	}));
	const protectedFiles = [];
	const secretValues: string[] = [];
	for (const item of PROTECTED_MATERIAL) {
		const source = item.location === "secret"
			? path.join(MINIKMS_SECRET_DIR, item.fileName)
			: path.join(DEPLOY_ROOT, item.fileName);
		if (!exists(source)) {
			logWarn(`Protected material ${item.fileName} is missing and will not be archived`);
			continue;
		}
		const content = fs.readFileSync(source, "utf8");
		if (item.location === "secret") secretValues.push(content.trim(), content);
		protectedFiles.push({ fileName: item.fileName, content, mode: item.mode, privateKey: item.location === "secret" });
	}
	const env = parseEnvFile(files.find(file => file.relativePath === "deploy.env")?.content ?? "");
	if (env.MINIKMS_ROOT_KEY) secretValues.push(env.MINIKMS_ROOT_KEY);
	if (env.MINIKMS_SESSION_SIGNING_KEY) secretValues.push(env.MINIKMS_SESSION_SIGNING_KEY);
	return stageDataBackup({ files, protectedFiles, includeKeys, secretValues });
}

function archiveKeyPolicy(restoreRoot: string) {
	const manifestPath = path.join(restoreRoot, "backup-manifest.json");
	const names = privateKeyMaterials().map(item => item.fileName);
	const archiveKeyFiles = names.filter(name => exists(path.join(restoreRoot, PROTECTED_MATERIAL_ARCHIVE_DIR, name)));
	let keysIncluded = archiveKeyFiles.length === names.length;
	if (exists(manifestPath)) {
		const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { keys_included?: boolean };
		keysIncluded = parsed.keys_included === true;
	}
	return { keysIncluded, archiveKeyFiles };
}

async function openKeyBundle(restoreRoot: string): Promise<KeyBundleFile[] | undefined> {
	if (!currentOptions.keysBundlePath) return undefined;
	const bundlePath = currentOptions.keysBundlePath;
	const identityPath = currentOptions.keysIdentityPath ?? identityPathForArchive(bundlePath);
	if (!exists(identityPath)) {
		throw new Error(`Key bundle identity not found at ${identityPath}. Pass --keys-identity <file>.`);
	}
	const staging = path.join(restoreRoot, "key-bundle");
	const extract = path.join(staging, "files");
	ensurePrivateDir(extract);
	const tarPath = path.join(staging, "bundle.tar.gz");
	const plain = await decryptBackup(fs.readFileSync(bundlePath), fs.readFileSync(identityPath, "utf8"));
	fs.writeFileSync(tarPath, plain, { mode: SECRET_FILE_MODE });
	fs.chmodSync(tarPath, SECRET_FILE_MODE);
	run("bash", ["-lc", `tar -xzf ${JSON.stringify(tarPath)} -C ${JSON.stringify(extract)}`]);
	fs.rmSync(tarPath, { force: true });
	return readKeyBundleEntries(extract);
}

async function cmdExportKeys() {
	logSection("Export keys");
	if (currentOptions.insecureUnencrypted) {
		throw new Error("export-keys always writes an age-encrypted bundle. Remove --insecure-unencrypted.");
	}
	const { config } = loadState();
	const timestamp = new Date().toISOString().replace(/[:]/g, "-");
	const outputPath = currentOptions.outputPath ?? path.join(config.backup.output_dir, `envsync-keys-${timestamp}.tar.gz.age`);
	const identityPath = currentOptions.identityPath ?? identityPathForArchive(outputPath);
	assertDistinctExportKeysPaths(outputPath, currentOptions.identityPath);
	if (currentOptions.dryRun) {
		logDryRun(`Would read private key files from ${MINIKMS_SECRET_DIR}`);
		for (const item of privateKeyMaterials()) logDryRun(`Would include ${item.fileName}`);
		logDryRun(`Would write age bundle ${outputPath} (mode 0600)`);
		logDryRun(`Would write identity ${identityPath} (mode 0600)`);
		if (config.backup.recipients?.length) {
			logDryRun(`Would also encrypt to ${config.backup.recipients.length} configured recipient(s)`);
		}
		logSuccess("Export-keys dry-run completed");
		console.log(outputPath);
		return;
	}
	const entries: KeyBundleFile[] = [];
	for (const item of privateKeyMaterials()) {
		const source = path.join(MINIKMS_SECRET_DIR, item.fileName);
		if (!exists(source)) throw new Error(`Missing key file ${source}. Run bootstrap before export-keys.`);
		entries.push({ fileName: item.fileName, content: fs.readFileSync(source, "utf8") });
	}
	const stagingDir = path.join(BACKUPS_ROOT, `keys-staging-${timestamp}`);
	const sealed = await sealKeyBundle({
		entries,
		outputPath,
		stagingDir,
		recipients: config.backup.recipients,
	});
	if (currentOptions.identityPath && sealed.identityPath !== currentOptions.identityPath) {
		fs.renameSync(sealed.identityPath, currentOptions.identityPath);
		fs.chmodSync(currentOptions.identityPath, SECRET_FILE_MODE);
	}
	logSuccess("Key bundle written");
	console.log(outputPath);
	logInfo(`Age identity (stored outside the bundle): ${currentOptions.identityPath ?? sealed.identityPath}`);
}

function logProtectedRestorePlan(stackName: string, archiveRoot: string) {
	const filePlan = planProtectedFileRestore({
		archiveRoot,
		secretDir: MINIKMS_SECRET_DIR,
		deployRoot: DEPLOY_ROOT,
	});
	for (const line of filePlan.dryRunLines) logDryRun(line);
	const swarmPlan = planSwarmSecretSync({
		secretDir: MINIKMS_SECRET_DIR,
		stackName,
		recreate: true,
	});
	for (const line of swarmPlan.dryRunLines) logDryRun(line);
	logDryRun(`Would rewrite ${INTERNAL_CONFIG_JSON} without raw miniKMS root or session-signing keys`);
	logDryRun(`Would strip protected miniKMS keys from ${DEPLOY_ENV}`);
}

function restoreProtectedMaterial(archiveRoot: string) {
	const filePlan = planProtectedFileRestore({
		archiveRoot,
		secretDir: MINIKMS_SECRET_DIR,
		deployRoot: DEPLOY_ROOT,
	});
	const applied = applyProtectedFileRestore(filePlan.files);
	for (const missing of applied.missing) {
		logWarn(`Backup archive has no ${path.basename(missing)}; that protected file was not recreated from the archive`);
	}
	const loaded = loadState();
	syncProtectedSecretFiles(loaded.generated, { generate: false });
	if (exists(DEPLOY_ENV)) {
		const stripped = omitProtectedEnv(parseEnvFile(fs.readFileSync(DEPLOY_ENV, "utf8")));
		writeFile(DEPLOY_ENV, renderHelpers.renderEnvFile(stripped), SECRET_FILE_MODE);
	}
	writeFile(
		INTERNAL_CONFIG_JSON,
		JSON.stringify({ config: loaded.config, generated: persistedGeneratedState(loaded.config, loaded.generated) }, null, 2) + "\n",
		SECRET_FILE_MODE,
	);
}

async function cmdRestore(archivePath: string, autoDeploy = false) {
	if (!archivePath) throw new Error("restore requires a .tar.gz or .tar.gz.age path");
	logSection("Restore");
	const restoreRoot = path.join(BACKUPS_ROOT, `restore-${Date.now()}`);
	logInfo(`Restore archive: ${archivePath}`);
	if (currentOptions.dryRun) {
		if (archivePath.endsWith(".age")) {
			logDryRun(`Would decrypt ${archivePath} with ${currentOptions.identityPath ?? identityPathForArchive(archivePath)}`);
		}
		logDryRun(`Would extract ${archivePath} into ${restoreRoot}`);
		logDryRun(`Would restore deploy files into ${DEPLOY_ROOT} and ${ETC_ROOT}`);
		if (exists(DEPLOY_YAML)) {
			const existing = loadState();
			if (hasManagedRuntime(existing.config)) {
				stopManagedRuntime(existing.config, "Stopping existing EnvSync services before restore");
			}
			logProtectedRestorePlan(existing.config.services.stack_name, restoreRoot);
		} else {
			logDryRun("No deploy config on this host yet. Existing runtime stop will be skipped.");
		}
		if (currentOptions.keysBundlePath) {
			logDryRun(`Would decrypt key bundle ${currentOptions.keysBundlePath} with ${currentOptions.keysIdentityPath ?? identityPathForArchive(currentOptions.keysBundlePath)}`);
		} else {
			logDryRun("Would fail if the archive excludes key material and --keys is omitted");
		}
		logDryRun("Would restore all managed Docker volumes from the archive");
		logSuccess("Restore dry-run completed");
		return;
	}
	// A wiped host has no deploy.yaml. Restore still has to read the archive.
	const currentConfig = exists(DEPLOY_YAML) ? loadState().config : undefined;
	ensurePrivateDir(restoreRoot);
	let extractPath = archivePath;
	const archiveBytes = fs.readFileSync(archivePath);
	if (isAgeCiphertext(archiveBytes)) {
		const identityPath = currentOptions.identityPath ?? identityPathForArchive(archivePath);
		if (!exists(identityPath)) {
			throw new Error(`Age identity not found at ${identityPath}. Pass --identity <file>.`);
		}
		const plaintext = await decryptBackup(archiveBytes, fs.readFileSync(identityPath, "utf8"));
		extractPath = path.join(restoreRoot, "archive.tar.gz");
		fs.writeFileSync(extractPath, plaintext, { mode: 0o600 });
		fs.chmodSync(extractPath, 0o600);
	}
	run("bash", ["-lc", `tar -xzf ${JSON.stringify(extractPath)} -C ${JSON.stringify(restoreRoot)}`]);
	const keyPolicy = archiveKeyPolicy(restoreRoot);
	const bundleEntries = await openKeyBundle(restoreRoot);
	const keySource = resolveRestoreKeys({
		archiveKeyFiles: keyPolicy.archiveKeyFiles,
		bundleKeyFiles: bundleEntries?.map(entry => entry.fileName),
		keysIncludedInArchive: keyPolicy.keysIncluded,
	});
	if (currentConfig && hasManagedRuntime(currentConfig)) {
		logWarn("Restore will stop the existing EnvSync stack before replacing managed data volumes.");
		stopManagedRuntime(currentConfig, "Stopping existing EnvSync services before restore");
	}
	writeFile(DEPLOY_ENV, fs.readFileSync(path.join(restoreRoot, "deploy.env"), "utf8"), SECRET_FILE_MODE);
	writeFile(DEPLOY_YAML, fs.readFileSync(path.join(restoreRoot, "deploy.yaml"), "utf8"), SECRET_FILE_MODE);
	writeFile(INTERNAL_CONFIG_JSON, fs.readFileSync(path.join(restoreRoot, "config.json"), "utf8"), SECRET_FILE_MODE);
	writeFile(VERSIONS_LOCK, fs.readFileSync(path.join(restoreRoot, "versions.lock.json"), "utf8"));
	writeFile(BOOTSTRAP_BASE_STACK_FILE, fs.readFileSync(path.join(restoreRoot, "docker-stack.bootstrap.base.yaml"), "utf8"), SECRET_FILE_MODE);
	writeFile(BOOTSTRAP_STACK_FILE, fs.readFileSync(path.join(restoreRoot, "docker-stack.bootstrap.yaml"), "utf8"), SECRET_FILE_MODE);
	writeFile(STACK_FILE, fs.readFileSync(path.join(restoreRoot, "docker-stack.yaml"), "utf8"), SECRET_FILE_MODE);
	writeFile(TRAEFIK_DYNAMIC_FILE, fs.readFileSync(path.join(restoreRoot, "traefik-dynamic.yaml"), "utf8"));
	writeFile(ATRIUM_CONFIG_FILE, fs.readFileSync(path.join(restoreRoot, "atrium-config.yaml"), "utf8"), SECRET_FILE_MODE);
	writeFile(ATRIUM_CLIENTS_FILE, fs.readFileSync(path.join(restoreRoot, "atrium-clients.json"), "utf8"), SECRET_FILE_MODE);
	restoreProtectedMaterial(restoreRoot);
	if (keySource.source === "bundle" && bundleEntries) {
		restoreKeyFiles({ files: bundleEntries, secretDir: MINIKMS_SECRET_DIR });
		fs.rmSync(path.join(restoreRoot, "key-bundle"), { recursive: true, force: true });
	}
	writeFile(OTEL_AGENT_CONF, fs.readFileSync(path.join(restoreRoot, "otel-agent.yaml"), "utf8"));
	writeFile(CLICKSTACK_CLICKHOUSE_CONF, fs.readFileSync(path.join(restoreRoot, "clickhouse-listen.xml"), "utf8"));
	const restoredLicenseRoot = path.join(restoreRoot, "license");
	if (exists(restoredLicenseRoot)) {
		fs.rmSync(LICENSE_ROOT, { recursive: true, force: true });
		fs.cpSync(restoredLicenseRoot, LICENSE_ROOT, { recursive: true });
		ensureEnterpriseLicenseFilesReadable();
	}
	const config = loadConfig();
	for (const volume of STACK_VOLUMES) {
		const sourceDir = path.join(restoreRoot, "volumes", volume);
		if (!exists(path.join(sourceDir, "volume.tar.gz"))) {
			if (BACKUP_EXCLUDED_VOLUMES.has(volume)) {
				logInfo(`Skipping ${volume}; ClickHouse telemetry is not part of the backup`);
				continue;
			}
			throw new Error(`Backup archive is missing volume ${volume}`);
		}
		restoreDockerVolume(stackVolumeName(config, volume), sourceDir);
	}
	recreateProtectedSwarmSecrets(config);
	logSuccess("Restore completed");
	logInfo(`Restored archive: ${archivePath}`);
	logInfo(`Restored stack name: ${config.services.stack_name}`);
	if (autoDeploy) {
		logInfo("Starting services after restore because --deploy was provided");
		await cmdDeploy();
		return;
	}
	logInfo("Next: envsync-deploy deploy");
}

async function cmdVpn(args: string[]) {
	const action = args[0];
	switch (action) {
		case "pubkey":
			await cmdVpnPubkey();
			break;
		case "whitelist":
			await cmdVpnWhitelist(args[1]);
			break;
		case "status":
			await cmdVpnStatus();
			break;
		default:
			throw new Error("Usage: envsync-deploy vpn <pubkey|whitelist|status>");
	}
}

async function cmdVpnPubkey() {
	logSection("WireGuard VPN");
	const state = ensureWireguardState();
	writeWireguardConfig(state);
	logInfo(`WireGuard interface: envsync-wg`);
	logInfo(`Server config: ${WIREGUARD_CONFIG_FILE}`);
	logInfo(`Private key: ${WIREGUARD_PRIVATE_KEY_FILE}`);
	logInfo(`Public key: ${WIREGUARD_PUBLIC_KEY_FILE}`);
	logInfo(`Server listen port: ${state.listen_port}`);
	logInfo(`Network: ${state.network}`);
	console.log("");
	logSuccess(`Server public key: ${state.public_key}`);
}

async function cmdVpnWhitelist(clientPublicKeyArg?: string) {
	if (!clientPublicKeyArg) {
		throw new Error("usage: envsync-deploy vpn whitelist <client_public_key>");
	}
	const clientPublicKey = clientPublicKeyArg.trim();
	if (!clientPublicKey) {
		throw new Error("client public key cannot be empty");
	}
	const state = ensureWireguardState();
	const existing = state.peers.find(peer => peer.public_key === clientPublicKey);
	if (existing) {
		logWarn(`Client key already whitelisted for ${existing.allowed_ip}`);
		return;
	}
	const allowedIp = wireguardPeerAllowedIp(state);
	state.peers.push({
		public_key: clientPublicKey,
		allowed_ip: allowedIp,
		added_at: new Date().toISOString(),
	});
	state.peers.sort((a, b) => a.public_key.localeCompare(b.public_key));
	saveWireguardState(state);
	writeWireguardConfig(state);
	logSuccess(`Whitelisted client ${clientPublicKey}`);
	console.log(`AllowedIP: ${allowedIp}`);
	console.log(`Append to client config:`);
	console.log(`[Peer]`);
	console.log(`PublicKey = ${clientPublicKey}`);
	console.log(`AllowedIPs = ${allowedIp}`);
}

function getVpnStackName() {
	try {
		return loadConfig().services.stack_name;
	} catch {
		return "envsync";
	}
}

function listStackServiceNames(stackName: string) {
	const raw = tryRun("docker", ["service", "ls", "--filter", `label=com.docker.stack.namespace=${stackName}`, "--format", "{{.Name}}"], {
		quiet: true,
	});
	if (!raw.trim()) return [];
	return raw
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(Boolean);
}

function listServicePublishedPorts(serviceName: string) {
	const raw = tryRun("docker", ["service", "inspect", "--format", "{{json .Endpoint.Ports}}", serviceName], { quiet: true });
	const ports = parseJsonOrDefault(raw, [] as unknown) as unknown;
	const list = Array.isArray(ports) ? (ports as Array<unknown>) : [];
	if (list.length === 0) return [];
	return list
		.map(port => {
			const typed = port as DockerServicePort;
			if (!typed || typeof typed !== "object") return "";
			if (!typed.PublishedPort || !typed.TargetPort || !typed.Protocol) return "";
			const mode = typed.PublishMode || "ingress";
			return `${typed.PublishedPort}/${typed.Protocol} -> ${typed.TargetPort}/${typed.Protocol} (${mode})`;
		})
		.filter(Boolean);
}

function listRunningContainerEndpoints(serviceName: string) {
	const raw = tryRun(
		"docker",
		["service", "ps", serviceName, "--filter", "desired-state=running", "--no-trunc", "--format", "{{.ID}}"],
		{ quiet: true },
	);
	const taskIds = raw
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(Boolean);
	if (taskIds.length === 0) return [];

	const results: string[] = [];
	for (const taskId of taskIds) {
		const taskRaw = tryRun("docker", ["inspect", taskId, "--format", "{{json .}}"], { quiet: true });
		if (!taskRaw) continue;
		const parsedTaskInspect = parseJsonOrDefault(taskRaw, null as unknown);
		const inspect = (Array.isArray(parsedTaskInspect) ? parsedTaskInspect[0] : parsedTaskInspect) as DockerTaskInspect;
		if (!inspect || typeof inspect !== "object") continue;
		const containerId = inspect.Status?.ContainerStatus?.ContainerID ?? "";
		const addresses = Array.isArray(inspect.NetworksAttachments)
			? inspect.NetworksAttachments.flatMap(attachment => {
					const networkName = attachment.Network?.Spec?.Name ?? "overlay";
					const ips = Array.isArray(attachment.Addresses) ? attachment.Addresses : [];
					return ips
						.map(ip => {
							const trimmed = typeof ip === "string" ? ip.trim() : "";
							return trimmed ? `${networkName}:${trimmed}` : "";
						})
						.filter(Boolean);
			  })
			: [];
		const line = `task ${taskId.slice(0, 12)} container=${containerId.slice(0, 12) || "unknown"} ${
			addresses.length ? `ips=${addresses.join(", ")}` : "ips=none"
		}`;
		results.push(line);
	}
	return results;
}

async function cmdVpnStatus() {
	logSection("WireGuard VPN");
	const state = loadWireguardState();
	if (!state) {
		logWarn("WireGuard state not initialized.");
		logInfo("Run: envsync-deploy vpn pubkey");
		return;
	}
	logInfo(`Config file: ${WIREGUARD_CONFIG_FILE}`);
	logInfo(`State file: ${WIREGUARD_STATE_FILE}`);
	logInfo(`Server endpoint: 0.0.0.0:${state.listen_port}`);
	logInfo(`Network: ${state.network}`);
	logInfo(`Server IP: ${state.server_ip}`);
	if (state.peers.length === 0) {
		logInfo("Peers: none");
	} else {
		logInfo("Peers:");
		for (const peer of state.peers) {
			console.log(`  ${peer.public_key} -> ${peer.allowed_ip}`);
		}
	}
	console.log("");
	logInfo("Container endpoints:");
	const stackName = getVpnStackName();
	const services = listStackServiceNames(stackName);
	if (services.length === 0) {
		logWarn(`No running services found for stack ${stackName}`);
	} else {
		for (const service of services) {
			const ports = listServicePublishedPorts(service);
			const endpoints = listRunningContainerEndpoints(service);
			console.log(`  ${service}`);
			console.log(`    Published ports: ${ports.length ? ports.join(", ") : "none"}`);
			if (endpoints.length === 0) {
				console.log("    Containers: none running");
			} else {
				for (const endpoint of endpoints) {
					console.log(`    ${endpoint}`);
				}
			}
		}
	}
	try {
		const ifaceStatus = runCapture("wg", ["show", "envsync-wg"]);
		console.log("Runtime:");
		console.log(ifaceStatus);
	} catch {
		logWarn("WireGuard interface is not running in kernel yet. Run wg-quick up on the generated config to activate.");
	}
}

async function main() {
	const argv = process.argv.slice(2);
	const command = argv[0];
	const args = argv.slice(1);
	let identityPath: string | undefined;
	let keysBundlePath: string | undefined;
	let keysIdentityPath: string | undefined;
	let outputPath: string | undefined;
	const positionals: string[] = [];
	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		if (arg === "--dry-run" || arg === "--force" || arg === "--deploy" || arg === "--insecure-unencrypted" || arg === "--include-keys") {
			continue;
		}
		if (arg === "--identity" || arg === "--keys" || arg === "--keys-identity" || arg === "--output") {
			const value = args[index + 1];
			if (!value || value.startsWith("--")) throw new Error(`${arg} requires a file path`);
			if (arg === "--identity") identityPath = value;
			if (arg === "--keys") keysBundlePath = value;
			if (arg === "--keys-identity") keysIdentityPath = value;
			if (arg === "--output") outputPath = value;
			index += 1;
			continue;
		}
		positionals.push(arg);
	}
	currentOptions = {
		dryRun: args.includes("--dry-run"),
		force: args.includes("--force"),
		insecureUnencrypted: args.includes("--insecure-unencrypted"),
		includeKeys: args.includes("--include-keys"),
		identityPath,
		keysBundlePath,
		keysIdentityPath,
		outputPath,
	};
	if (!command) {
		printOperatorOverview();
		process.exit(0);
	}
	switch (command) {
		case "preinstall":
			await cmdPreinstall();
			break;
		case "setup":
			await cmdSetup();
			break;
		case "bootstrap":
			await cmdBootstrap();
			break;
		case "deploy":
			await cmdDeploy();
			break;
		case "promote":
			await cmdPromote(positionals[0]);
			break;
		case "rollback":
			await cmdRollback();
			break;
		case "health":
			await cmdHealth(positionals[0] === "--json");
			break;
		case "plan-topology":
			cmdEnterpriseTopologyPlan(positionals[0], positionals.includes("--json"));
			break;
		case "validate-topology":
			cmdEnterpriseTopologyValidate(positionals[0], positionals.includes("--json"));
			break;
		case "upgrade":
			await cmdUpgrade(positionals[0]);
			break;
		case "upgrade-deps":
			await cmdUpgradeDeps();
			break;
		case "get-env":
			cmdGetEnv(positionals[0]);
			break;
		case "set-env":
			await cmdSetEnv(positionals[0], positionals.slice(1).join(" "));
			break;
		case "vpn":
			await cmdVpn(positionals);
			break;
		case "license":
			if (getForcedDeployEdition() === "oss") {
				throw new Error("License commands are not available in the OSS deploy CLI. Use @envsync-cloud/deploy-enterprise.");
			}
			await cmdLicense(positionals[0]);
			break;
		case "org":
			await cmdOrg(positionals);
			break;
		case "backup":
			await cmdBackup();
			break;
		case "export-keys":
			await cmdExportKeys();
			break;
		case "remove":
			await cmdRemove();
			break;
		case "restore":
			await cmdRestore(positionals[0] ?? "", args.includes("--deploy"));
			break;
		default:
			console.error(chalk.red(`Unknown command: ${command}`));
			console.log(renderHelpBlock());
			process.exit(1);
	}
}

main().catch(err => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
