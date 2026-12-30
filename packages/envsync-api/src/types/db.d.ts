import type { ColumnType, JsonValue } from "kysely";

export interface BaseTable {
	id: ColumnType<string>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface InviteOrg extends BaseTable {
	email: ColumnType<string>;
	invite_token: ColumnType<string>;
	is_accepted: ColumnType<boolean>;
}

export interface InviteUser extends BaseTable {
	email: ColumnType<string>;
	role_id: ColumnType<string>;
	invite_token: ColumnType<string>;
	is_accepted: ColumnType<boolean>;
	org_id: ColumnType<string>;
}

export interface OrgRole extends BaseTable {
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	is_admin: ColumnType<boolean>;
	can_view: ColumnType<boolean>;
	can_edit: ColumnType<boolean>;
	have_billing_options: ColumnType<boolean>;
	have_api_access: ColumnType<boolean>;
	have_webhook_access: ColumnType<boolean>;
	have_gpg_access: ColumnType<boolean>;
	have_cert_access: ColumnType<boolean>;
	have_audit_access: ColumnType<boolean>;
	can_manage_agent_dcr: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	color: ColumnType<string>;
	is_master?: ColumnType<boolean>;
	toggle_token_vault: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	configure_token_vault: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	use_ai_gateway: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	manage_ai_gateway: ColumnType<boolean, boolean | undefined, boolean | undefined>;
}

export interface EnvStore extends BaseTable {
	org_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	app_id: ColumnType<string>;
	key: ColumnType<string>;
	value: ColumnType<string>;
}

export interface EnvStorePiT extends BaseTable {
	change_request_message: ColumnType<string>;
	org_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	user_id: ColumnType<string>;
	app_id: ColumnType<string>;
}

export interface EnvStorePiTChangeRequest extends BaseTable {
	env_store_pit_id: ColumnType<string>;
	key: ColumnType<string>;
	value: ColumnType<string>;
	operation: ColumnType<"CREATE" | "UPDATE" | "DELETE">;
}

export interface SecretStore extends BaseTable {
	org_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	app_id: ColumnType<string>;
	key: ColumnType<string>;
	value: ColumnType<string>;
}

export interface SecretStorePiT extends BaseTable {
	change_request_message: ColumnType<string>;
	org_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	user_id: ColumnType<string>;
	app_id: ColumnType<string>;
}

export interface SecretStorePiTChangeRequest extends BaseTable {
	secret_store_pit_id: ColumnType<string>;
	key: ColumnType<string>;
	value: ColumnType<string>;
	operation: ColumnType<"CREATE" | "UPDATE" | "DELETE">;
}

export interface AuditLog extends BaseTable {
	org_id: ColumnType<string>;
	user_id: ColumnType<string>;
	action: ColumnType<AuditActions | string>;
	details: ColumnType<string>;
	message: ColumnType<string>;
	previous_hash?: ColumnType<string | null>;
	entry_hash?: ColumnType<string | null>;
}

export interface AuditOutbox {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	payload: ColumnType<Record<string, unknown>>;
	status: ColumnType<string, string | undefined, string>;
	attempts: ColumnType<number, number | undefined, number>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface App extends BaseTable {
	name: ColumnType<string>;
	org_id: ColumnType<string>;
	description: ColumnType<string>;
	enable_secrets: ColumnType<boolean>;
	is_managed_secret: ColumnType<boolean>;
	public_key?: ColumnType<string | null>;
	private_key?: ColumnType<string | null>;
	metadata: ColumnType<Record<string, any>>;
	kms_key_version_id?: ColumnType<string | null>;
	encryption_migrated?: ColumnType<boolean>;
}

export interface EnvType extends BaseTable {
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	app_id: ColumnType<string>;
	is_default: ColumnType<boolean>;
	is_protected: ColumnType<boolean>;
	color: ColumnType<string>;
}

export interface Users extends BaseTable {
	email: ColumnType<string>;
	org_id: ColumnType<string>;
	role_id: ColumnType<string>;
	auth_service_id?: ColumnType<string | null>;
	full_name?: ColumnType<string | null>;
	profile_picture_url?: ColumnType<string | null>;
	last_login?: ColumnType<Date | null>;
	is_active: ColumnType<boolean>;
}

export interface Orgs extends BaseTable {
	name: ColumnType<string>;
	logo_url?: ColumnType<string | null>;
	slug: ColumnType<string>;
	size?: ColumnType<string | null>;
	website?: ColumnType<string | null>;
	metadata: ColumnType<Record<string, any>>;
}

export interface Settings extends BaseTable {
	user_id: ColumnType<string>;
	email_notifications: ColumnType<boolean>;
	theme?: ColumnType<string | null>;
}

export interface ApiKeys extends BaseTable {
	org_id: ColumnType<string>;
	user_id: ColumnType<string>;
	/** SHA-256 hex of the secret. Legacy rows may still hold the raw eVs key until first successful auth. */
	key: ColumnType<string>;
	/** Non-secret prefix for display. Never the full key or the hash. */
	key_hint?: ColumnType<string | null>;
	description?: ColumnType<string | null>;
	is_active: ColumnType<boolean>;
	last_used_at?: ColumnType<Date | null>;
}

export interface WebhookStore extends BaseTable {
	name: ColumnType<string>;
	org_id: ColumnType<string>;
	user_id: ColumnType<string>;
	url: ColumnType<string>;
	event_types: ColumnType<string[]>;
	is_active: ColumnType<boolean>;
	webhook_type: ColumnType<"CUSTOM" | "DISCORD" | "SLACK" | "GITHUB_ACTIONS" | "GITLAB_PIPELINE" | "AWS_CODEPIPELINE" | "GCP_CLOUD_BUILD" | "CIRCLECI" | "TRAVIS_CI" | "JENKINS">
	app_id?: ColumnType<string | null>;
	linked_to: ColumnType<"org" | "app">;
	last_triggered_at?: ColumnType<Date | null>;
}

export interface Team extends BaseTable {
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	description?: ColumnType<string | null>;
	color: ColumnType<string>;
	role_id?: ColumnType<string | null>;
}

export interface TeamMember {
	id: ColumnType<string>;
	team_id: ColumnType<string>;
	user_id: ColumnType<string>;
	created_at: ColumnType<Date>;
}

export interface GpgKey extends BaseTable {
	org_id: ColumnType<string>;
	user_id: ColumnType<string>;
	name: ColumnType<string>;
	email: ColumnType<string>;
	fingerprint: ColumnType<string>;
	key_id: ColumnType<string>;
	algorithm: ColumnType<string>;
	key_size?: ColumnType<number | null>;
	public_key: ColumnType<string>;
	private_key_ref: ColumnType<string>;
	usage_flags: ColumnType<string[]>;
	trust_level: ColumnType<string>;
	expires_at?: ColumnType<Date | null>;
	revoked_at?: ColumnType<Date | null>;
	revocation_reason?: ColumnType<string | null>;
	is_default: ColumnType<boolean>;
	status: ColumnType<string>;
	supersedes_gpg_key_id?: ColumnType<string | null>;
}

export interface OrgCertificate extends BaseTable {
	org_id: ColumnType<string>;
	user_id: ColumnType<string>;
	serial_hex: ColumnType<string>;
	cert_type: ColumnType<string>;
	subject_cn: ColumnType<string>;
	subject_email?: ColumnType<string | null>;
	status: ColumnType<string>;
	cert_pem?: ColumnType<string | null>;
	not_before?: ColumnType<Date | null>;
	not_after?: ColumnType<Date | null>;
	description?: ColumnType<string | null>;
	metadata?: ColumnType<Record<string, string> | null>;
	revoked_at?: ColumnType<Date | null>;
	revocation_reason?: ColumnType<number | null>;
	supersedes_certificate_id?: ColumnType<string | null>;
	is_system_generated: ColumnType<boolean>;
	encrypted_key_pem?: ColumnType<string | null>;
	app_id?: ColumnType<string | null>;
	env_type_id?: ColumnType<string | null>;
	sans: ColumnType<string[]>;
	auto_renew: ColumnType<boolean>;
	renew_days_before: ColumnType<number>;
}

export interface ChangeRequest extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string>;
	request_kind: ColumnType<"direct" | "promotion" | "certificate">;
	source_env_type_id?: ColumnType<string | null>;
	target_env_type_id: ColumnType<string>;
	status: ColumnType<"pending" | "applying" | "approved" | "rejected" | "cancelled" | "failed">;
	title: ColumnType<string>;
	message: ColumnType<string>;
	requested_by_user_id: ColumnType<string>;
	reviewed_by_user_id?: ColumnType<string | null>;
	reviewed_at?: ColumnType<Date | null>;
	applied_at?: ColumnType<Date | null>;
	rejection_reason?: ColumnType<string | null>;
}

export interface ChangeRequestEnvItem extends BaseTable {
	change_request_id: ColumnType<string>;
	key: ColumnType<string>;
	previous_value?: ColumnType<string | null>;
	proposed_value?: ColumnType<string | null>;
	operation: ColumnType<"CREATE" | "UPDATE" | "DELETE">;
}

export interface ChangeRequestSecretItem extends BaseTable {
	change_request_id: ColumnType<string>;
	key: ColumnType<string>;
	previous_value?: ColumnType<string | null>;
	proposed_value?: ColumnType<string | null>;
	operation: ColumnType<"CREATE" | "UPDATE" | "DELETE">;
}

export interface InstallState extends BaseTable {
	edition: ColumnType<"oss" | "enterprise">;
	first_bootstrap_completed_at?: ColumnType<Date | null>;
	single_org_mode: ColumnType<boolean>;
	management_enabled: ColumnType<boolean>;
	observability_enabled: ColumnType<boolean>;
	management_web_enabled: ColumnType<boolean>;
	landing_enabled: ColumnType<boolean>;
}

export interface LicenseState extends BaseTable {
	status: ColumnType<"unknown" | "active" | "inactive" | "expired" | "error" | "locked">;
	signed_lease?: ColumnType<string | null>;
	lease_expires_at?: ColumnType<Date | null>;
	fingerprint?: ColumnType<string | null>;
	last_verified_at?: ColumnType<Date | null>;
	last_error_code?: ColumnType<string | null>;
	last_error_message?: ColumnType<string | null>;
	validation_mode?: ColumnType<"none" | "lease" | "certificate" | null>;
	certificate_serial_hex?: ColumnType<string | null>;
	certificate_fingerprint_sha256?: ColumnType<string | null>;
	certificate_subject?: ColumnType<string | null>;
	certificate_issuer?: ColumnType<string | null>;
	certificate_expires_at?: ColumnType<Date | null>;
	root_ca_fingerprint_sha256?: ColumnType<string | null>;
	validated_at?: ColumnType<Date | null>;
}

export type EnterpriseSyncProviderType =
	| "github"
	| "gitlab"
	| "aws-ssm"
	| "vercel"
	| "google-secret-manager"
	| "azure-key-vault"
	| "aws-secrets-manager"
	| "cloudflare-workers"
	| "circleci"
	| "jenkins"
	| "azure-devops"
	| "bitbucket"
	| "travisci"
	| "netlify"
	| "railway"
	| "fly-io"
	| "render"
	| "supabase"
	| "digitalocean-app-platform"
	| "azure-app-service"
	| "codefresh"
	| "deno-deploy"
	| "harness"
	| "hasura-cloud"
	| "heroku"
	| "laravel-forge"
	| "qovery"
	| "terraform-cloud";

export interface ProviderConnection extends BaseTable {
	org_id: ColumnType<string>;
	provider_type: ColumnType<EnterpriseSyncProviderType>;
	name: ColumnType<string>;
	status: ColumnType<"active" | "inactive" | "error">;
	auth_config: ColumnType<Record<string, unknown>>;
	metadata: ColumnType<Record<string, unknown>>;
}

export interface OrgSecret extends BaseTable {
	org_id: ColumnType<string>;
	key: ColumnType<string>;
	value: ColumnType<string>;
	description?: ColumnType<string | null>;
	metadata: ColumnType<Record<string, unknown>>;
	revision: ColumnType<number, number | undefined, number | undefined>;
}

export interface IntegrationBinding extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string>;
	provider_connection_id: ColumnType<string>;
	provider_type: ColumnType<EnterpriseSyncProviderType>;
	is_enabled: ColumnType<boolean>;
	metadata: ColumnType<Record<string, unknown>>;
}

export interface EnvTypeMapping extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	integration_binding_id: ColumnType<string>;
	target_identifier: ColumnType<string>;
	branch_ref?: ColumnType<string | null>;
	path_prefix?: ColumnType<string | null>;
	metadata: ColumnType<Record<string, unknown>>;
}

export interface SyncRun extends BaseTable {
	org_id: ColumnType<string>;
	app_id?: ColumnType<string | null>;
	provider_type: ColumnType<EnterpriseSyncProviderType>;
	status: ColumnType<"pending" | "running" | "succeeded" | "failed">;
	actor_user_id?: ColumnType<string | null>;
	started_at: ColumnType<Date>;
	completed_at?: ColumnType<Date | null>;
	error_message?: ColumnType<string | null>;
	metadata: ColumnType<Record<string, unknown>>;
}

export interface SyncAuditEvent extends BaseTable {
	org_id: ColumnType<string>;
	sync_run_id?: ColumnType<string | null>;
	app_id?: ColumnType<string | null>;
	env_type_id?: ColumnType<string | null>;
	provider_type: ColumnType<EnterpriseSyncProviderType>;
	action: ColumnType<string>;
	result: ColumnType<"info" | "success" | "error">;
	actor_user_id?: ColumnType<string | null>;
	details: ColumnType<Record<string, unknown>>;
}

export interface ServiceTokenScope {
	env_type_id?: string | null;
	path: string;
}

export interface ServiceToken extends BaseTable {
	org_id: ColumnType<string>;
	created_by_user_id: ColumnType<string>;
	name: ColumnType<string>;
	token_hash: ColumnType<string>;
	app_id?: ColumnType<string | null>;
	env_type_id?: ColumnType<string | null>;
	permissions: ColumnType<Record<string, boolean>>;
	scopes: ColumnType<ServiceTokenScope[]>;
	rotated_from_id?: ColumnType<string | null>;
	grace_until?: ColumnType<Date | null>;
	expires_at: ColumnType<Date>;
	last_used_at?: ColumnType<Date | null>;
}

export interface OidcProvider extends BaseTable {
	org_id: ColumnType<string>;
	provider_type: ColumnType<"github_actions" | "gitlab_ci" | "kubernetes" | "generic">;
	issuer_url: ColumnType<string>;
	audience: ColumnType<string>;
	enabled: ColumnType<boolean>;
	allowed_subjects: ColumnType<JsonValue>;
	machine_user_id?: ColumnType<string | null>;
}

export interface SamlProvider extends BaseTable {
	org_id: ColumnType<string>;
	provider_type: ColumnType<"okta" | "onelogin" | "azure-ad" | "google-workspace" | "duo" | "rippling" | "oracle" | "ping-identity">;
	name: ColumnType<string>;
	entity_id: ColumnType<string>;
	sso_url: ColumnType<string>;
	certificate: ColumnType<string>;
	enabled: ColumnType<boolean>;
	is_default: ColumnType<boolean>;
	last_sso_at?: ColumnType<Date | null>;
}

export interface RotationPolicy extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	variable_key: ColumnType<string>;
	engine_type: ColumnType<"postgres" | "mysql" | "mongodb" | "aws-iam" | "azure-sp" | "gcp-service-account" | "cloudflare-pages" | "sendgrid" | "twilio">;
	schedule_cron: ColumnType<string>;
	dual_window_minutes: ColumnType<number>;
	enabled: ColumnType<boolean>;
	last_rotated_at?: ColumnType<Date | null>;
	next_rotation_at?: ColumnType<Date | null>;
	connection_config_encrypted?: ColumnType<string | null>;
}

export interface SecretRotationVersion extends BaseTable {
	org_id: ColumnType<string>;
	rotation_policy_id: ColumnType<string>;
	version: ColumnType<number>;
	actor: ColumnType<string>;
	status: ColumnType<"active" | "revoked" | "expired">;
	revoked_at?: ColumnType<Date | null>;
}

export interface VaultAccessPolicy extends BaseTable {
	org_id: ColumnType<string>;
	subject: ColumnType<string>;
	action: ColumnType<"issue" | "use" | "revoke" | "rotate" | "inject">;
	resource: ColumnType<string>;
	effect: ColumnType<"allow" | "deny">;
	created_by?: ColumnType<string | null>;
}

export interface RotationState extends BaseTable {
	rotation_policy_id: ColumnType<string>;
	old_credential_encrypted?: ColumnType<string | null>;
	new_credential_encrypted: ColumnType<string>;
	rotated_at: ColumnType<Date>;
	old_credential_expires_at: ColumnType<Date>;
	old_credential_revoked: ColumnType<boolean>;
	revoked_at?: ColumnType<Date | null>;
	old_version_id?: ColumnType<string | null>;
}

export interface DynamicSecretEngine extends BaseTable {
	org_id: ColumnType<string>;
	engine_type: ColumnType<"postgres" | "mysql" | "aws-iam" | "azure-sp">;
	name: ColumnType<string>;
	config: ColumnType<Record<string, unknown>>;
	enabled: ColumnType<boolean>;
}

export interface OrgEgressAllowlist extends BaseTable {
	org_id: ColumnType<string>;
	host: ColumnType<string>;
	created_by?: ColumnType<string | null>;
}

export interface DynamicSecretLease extends BaseTable {
	engine_id: ColumnType<string>;
	app_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	variable_key: ColumnType<string>;
	credential_data: ColumnType<Record<string, unknown>>;
	expires_at: ColumnType<Date>;
	revoked_at?: ColumnType<Date | null>;
	created_by?: ColumnType<string | null>;
}

export interface LogForwardingConfig extends BaseTable {
	org_id: ColumnType<string>;
	provider_type: ColumnType<"datadog" | "splunk" | "sumo-logic">;
	name: ColumnType<string>;
	config: ColumnType<Record<string, unknown>>;
	enabled: ColumnType<boolean>;
}

export interface OrgFeatureGrant {
	org_id: ColumnType<string>;
	features: ColumnType<string[]>;
	plan: ColumnType<string>;
	limits?: ColumnType<JsonValue | null>;
	overlay_features: ColumnType<string[]>;
	source: ColumnType<string>;
	updated_by?: ColumnType<string | null>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface OrgKmsConfig {
	org_id: ColumnType<string>;
	source: ColumnType<"managed" | "aws-kms" | "gcp-kms" | "azure-kv">;
	status: ColumnType<"active" | "pending" | "rotating" | "unavailable" | "disabled">;
	key_ref?: ColumnType<string | null>;
	region?: ColumnType<string | null>;
	credential_secret_id?: ColumnType<string | null>;
	wrapped_kek?: ColumnType<Buffer | null>;
	kek_version: ColumnType<number>;
	last_verified_at?: ColumnType<Date | null>;
	last_error?: ColumnType<string | null>;
	revision: ColumnType<number, number | undefined, number | undefined>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface KmsEditRevision {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	resource_type: ColumnType<string>;
	resource_id: ColumnType<string>;
	revision: ColumnType<number>;
	actor_id: ColumnType<string | null>;
	field_changes: ColumnType<JsonValue>;
	sealed_envelope: ColumnType<Buffer | null>;
	created_at: ColumnType<Date, Date | undefined, never>;
}

export interface OrgKmsRewrapJob {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	app_id?: ColumnType<string | null>;
	kind: ColumnType<"kek_rewrap" | "dek_rewrap" | "detach_managed">;
	status: ColumnType<"pending" | "running" | "succeeded" | "failed">;
	progress: ColumnType<Record<string, unknown>>;
	error_message?: ColumnType<string | null>;
	created_by?: ColumnType<string | null>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface OrgAcmeEab extends BaseTable {
	org_id: ColumnType<string>;
	kid: ColumnType<string>;
	hmac_key: ColumnType<string>;
	created_by: ColumnType<string>;
}

export interface AcmeAccount extends BaseTable {
	org_id: ColumnType<string>;
	eab_id: ColumnType<string>;
	jwk_thumbprint: ColumnType<string>;
	jwk?: ColumnType<Record<string, unknown> | null>;
	contacts: ColumnType<string[]>;
}

export interface AcmeOrder extends BaseTable {
	org_id: ColumnType<string>;
	account_id: ColumnType<string>;
	status: ColumnType<string>;
	identifiers: ColumnType<Array<{ type: string; value: string }>>;
	csr_pem?: ColumnType<string | null>;
	cert_id?: ColumnType<string | null>;
	expires_at: ColumnType<Date>;
	revoked_at?: ColumnType<Date | null>;
	revocation_reason?: ColumnType<number | null>;
	revoked_by?: ColumnType<string | null>;
}

export interface SessionDevice {
	id: ColumnType<string>;
	directory_user_id: ColumnType<string>;
	user_id: ColumnType<string | null>;
	client_id: ColumnType<string>;
	jkt: ColumnType<string>;
	label: ColumnType<string>;
	created_at: ColumnType<Date>;
	last_used_at: ColumnType<Date>;
	revoked_at: ColumnType<Date | null>;
	approval_status: ColumnType<string, string | undefined, string>;
}

export interface TokenVaultAttachment extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string>;
	env_type_id: ColumnType<string | null>;
	path_prefix: ColumnType<string | null>;
	created_by: ColumnType<string>;
}

export type TokenVaultIntegrationKind = "api_key" | "header" | "oauth" | "mcp";
export type TokenVaultAuthStatus = "pending_auth" | "active" | "needs_reauth";
export type TokenVaultMcpTransport = "streamable-http" | "sse";

export interface TokenVaultAccess extends BaseTable {
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	step_up_required: ColumnType<boolean>;
	created_by: ColumnType<string>;
	/** Application this tree is allowed to serve to machine identities. Null fails closed. */
	app_id: ColumnType<string | null>;
	/** Environment of app_id, or null for every environment of that application. */
	env_type_id: ColumnType<string | null>;
}

export interface TokenVaultIntegration {
	id: ColumnType<string>;
	access_id: ColumnType<string>;
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	kind: ColumnType<TokenVaultIntegrationKind>;
	host: ColumnType<string>;
	header_name: ColumnType<string | null>;
	header_prefix: ColumnType<string | null>;
	query_param: ColumnType<string | null>;
	env_name: ColumnType<string | null>;
	path_prefix: ColumnType<string | null>;
	oauth_authorize_url: ColumnType<string | null>;
	oauth_token_url: ColumnType<string | null>;
	oauth_scopes: ColumnType<string>;
	oauth_client_id: ColumnType<string | null>;
	vault_key: ColumnType<string | null>;
	credential_hint: ColumnType<string | null>;
	status: ColumnType<TokenVaultAuthStatus>;
	mcp_url: ColumnType<string | null>;
	mcp_transport: ColumnType<TokenVaultMcpTransport | null>;
	static_headers: ColumnType<Record<string, string> | null>;
	secret_headers: ColumnType<Array<{ name: string; prefix: string }> | null>;
	catalog_id: ColumnType<string | null>;
	catalog_version: ColumnType<string | null>;
	logo_url: ColumnType<string | null>;
	oauth_config: ColumnType<
		Record<string, unknown> | null,
		Record<string, unknown> | null | undefined,
		Record<string, unknown> | null | undefined
	>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface TokenVaultUserCredential {
	id: ColumnType<string>;
	integration_id: ColumnType<string>;
	user_id: ColumnType<string>;
	vault_key: ColumnType<string>;
	status: ColumnType<TokenVaultAuthStatus>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export type ProductTourStatus = "none" | "started" | "completed" | "skipped" | "dismissed";

/** Per-user product tour progress. Terminal states are never downgraded, so the tour is not re-shown by accident. */
export interface ProductTourState {
	user_id: ColumnType<string>;
	org_id: ColumnType<string>;
	status: ColumnType<ProductTourStatus, ProductTourStatus | undefined, ProductTourStatus>;
	started_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	completed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	skipped_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	dismissed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	created_at: ColumnType<Date, Date | undefined, Date>;
	updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Single-use browser step-up authorize state, bound to the user and session that started it. */
export interface StepUpOAuthState {
	state: ColumnType<string>;
	user_id: ColumnType<string>;
	org_id: ColumnType<string>;
	directory_user_id: ColumnType<string>;
	session_key: ColumnType<string, string | undefined, string>;
	return_path: ColumnType<string, string | undefined, string>;
	/** SHA-256 of the Atrium device code for a CLI challenge. Null for browser step-up. */
	device_code_hash: ColumnType<string | null, string | null | undefined, string | null>;
	created_at: ColumnType<Date, Date | undefined, Date>;
	expires_at: ColumnType<Date>;
	consumed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** Short-lived EnvSync elevation for a browser session whose JWT has no elevated_until. */
export interface StepUpElevation {
	id: ColumnType<string>;
	user_id: ColumnType<string>;
	org_id: ColumnType<string>;
	directory_user_id: ColumnType<string>;
	session_key: ColumnType<string, string | undefined, string>;
	elevated_until: ColumnType<Date>;
	created_at: ColumnType<Date, Date | undefined, Date>;
}

/** Server-side OAuth transaction for an access tree: single use, bound to user and tree, expiring. */
export interface AccessTreeOAuthState {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	access_id: ColumnType<string>;
	integration_id: ColumnType<string>;
	user_id: ColumnType<string>;
	code_verifier: ColumnType<string>;
	redirect_uri: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	oauth_client_id: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	created_at: ColumnType<Date, Date | undefined, Date>;
	expires_at: ColumnType<Date>;
	consumed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

export interface TokenVaultReference extends BaseTable {
	org_id: ColumnType<string>;
	kind: ColumnType<"standing" | "session" | "llm_request">;
	name: ColumnType<string>;
	app_id: ColumnType<string | null>;
	env_type_id: ColumnType<string | null>;
	env_key: ColumnType<string | null>;
	session_id: ColumnType<string | null>;
	status: ColumnType<"active" | "pending_collection">;
	created_by: ColumnType<string>;
}

export interface MinikmsOrgSession {
	org_id: ColumnType<string>;
	session_token: ColumnType<string>;
	member_serial: ColumnType<string>;
	created_at: ColumnType<Date>;
}

export interface McpAgentClient extends BaseTable {
	org_id: ColumnType<string>;
	client_id: ColumnType<string>;
	client_name: ColumnType<string>;
	secret_hash: ColumnType<string>;
	approval_status: ColumnType<"pending" | "approved" | "revoked">;
	approved_at: ColumnType<Date | null>;
	revoked_at: ColumnType<Date | null>;
	/** Atrium OAuth client id (`client_id` or `azp`). Null for DCR agent clients. */
	atrium_client_id: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	/**
	 * Last display name written by Atrium name resolution.
	 * When `client_name` differs, an operator renamed the row and resolution must not overwrite it.
	 */
	synced_client_name: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	/** Sanitized HTTPS logo from CIMD/Atrium metadata. Null for DCR agent clients. */
	oauth_logo_uri: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	/** Sanitized HTTPS client URI from CIMD/Atrium metadata. Null for DCR agent clients. */
	oauth_client_uri: ColumnType<string | null, string | null | undefined, string | null | undefined>;
}

export interface McpAgentToken {
	id: ColumnType<string>;
	agent_client_id: ColumnType<string>;
	token_hash: ColumnType<string>;
	created_at: ColumnType<Date>;
	revoked_at: ColumnType<Date | null>;
}

export interface McpSecret extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	key: ColumnType<string>;
	value: ColumnType<string>;
}

export interface McpChangeRequest extends BaseTable {
	org_id: ColumnType<string>;
	agent_client_id: ColumnType<string>;
	app_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	key: ColumnType<string>;
	proposed_value: ColumnType<string>;
	operation: ColumnType<"CREATE" | "UPDATE">;
	status: ColumnType<"pending" | "approved">;
	applied_at: ColumnType<Date | null>;
	metadata: ColumnType<
		Record<string, unknown>,
		Record<string, unknown> | undefined,
		Record<string, unknown> | undefined
	>;
}

export interface AtriumAuditEvent {
	id: ColumnType<string>;
	actor_client_id: ColumnType<string>;
	action: ColumnType<string>;
	target_type: ColumnType<string>;
	target_id: ColumnType<string>;
	org_id: ColumnType<string | null>;
	metadata: ColumnType<Record<string, unknown>>;
	created_at: ColumnType<Date>;
}

export type AtriumOrgLinkStatus = "pending" | "linked" | "failed" | "delete_pending" | "deleted";

/** EnvSync tenant to Atrium organization. One row each way. */
export interface AtriumOrgLink {
	org_id: ColumnType<string>;
	atrium_org_id: ColumnType<string | null>;
	status: ColumnType<AtriumOrgLinkStatus>;
	attempt_count: ColumnType<number>;
	last_error: ColumnType<string | null>;
	last_attempt_at: ColumnType<Date | null>;
	next_attempt_at: ColumnType<Date | null>;
	pushed_name: ColumnType<string | null>;
	pushed_slug: ColumnType<string | null>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export type AtriumOrgMemberAction = "add" | "remove";
export type AtriumOrgMemberStatus = "pending" | "linked" | "failed" | "unsupported";

/** Desired Atrium membership for one directory user in one tenant. */
export interface AtriumOrgMemberLink {
	org_id: ColumnType<string>;
	auth_service_id: ColumnType<string>;
	action: ColumnType<AtriumOrgMemberAction>;
	status: ColumnType<AtriumOrgMemberStatus>;
	role: ColumnType<"member" | "admin">;
	attempt_count: ColumnType<number>;
	last_error: ColumnType<string | null>;
	last_attempt_at: ColumnType<Date | null>;
	next_attempt_at: ColumnType<Date | null>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export type MachineIdentityKind = "agent" | "ci";
export type MachineIdentityStatus = "active" | "revoked";
export type MachineIdentityCredential = "token" | "dpop";
export type MachineIdentityPolicyAction = "read" | "inject";
export type MachineIdentityAuditAction =
	| "machine_identity_created"
	| "machine_identity_token_rotated"
	| "machine_identity_revoked"
	| "machine_identity_policy_changed"
	| "machine_identity_read"
	| "machine_identity_inject";
export type MachineIdentityAuditDecision = "allow" | "deny";

export interface MachineIdentity {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	kind: ColumnType<MachineIdentityKind>;
	client_id: ColumnType<string>;
	device_key: ColumnType<string>;
	device_key_hash: ColumnType<string>;
	device_key_hint: ColumnType<string>;
	token_hash: ColumnType<string>;
	token_expires_at: ColumnType<Date>;
	token_lifetime_seconds: ColumnType<number>;
	credential: ColumnType<MachineIdentityCredential, MachineIdentityCredential | undefined, MachineIdentityCredential>;
	access_name: ColumnType<string, string | undefined, string>;
	status: ColumnType<MachineIdentityStatus>;
	revoked_at: ColumnType<Date | null>;
	revoked_by: ColumnType<string | null>;
	created_by: ColumnType<string>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface MachineIdentityPolicy {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	identity_id: ColumnType<string>;
	project_id: ColumnType<string>;
	env_id: ColumnType<string>;
	path_prefix: ColumnType<string>;
	action: ColumnType<MachineIdentityPolicyAction>;
	created_by: ColumnType<string>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface MachineIdentityAudit {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	identity_id: ColumnType<string | null>;
	client_id: ColumnType<string>;
	project_id: ColumnType<string>;
	env_id: ColumnType<string>;
	path: ColumnType<string>;
	action: ColumnType<MachineIdentityAuditAction>;
	decision: ColumnType<MachineIdentityAuditDecision>;
	reason: ColumnType<string>;
	created_at: ColumnType<Date>;
	/** Per-org hash chain; null on rows written before the chain existed. */
	previous_hash?: ColumnType<string | null>;
	entry_hash?: ColumnType<string | null>;
}

export interface AiGateway extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string | null>;
	name: ColumnType<string>;
	provider: ColumnType<string>;
	base_url: ColumnType<string | null>;
	auth_group: ColumnType<string | null>;
	step_up_required: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	allowed_models: ColumnType<string[], string[] | undefined, string[] | undefined>;
	/** Sealed in miniKMS. Postgres holds ciphertext only, never the provider key. */
	key_ciphertext: ColumnType<string>;
	key_version_id: ColumnType<string>;
	/** Non-secret display hint (last characters). Never the full key or the hash. */
	key_hint: ColumnType<string | null>;
	/** Hard spend ceiling per UTC day (sum of estimated_cost). A null cap denies every call. */
	daily_spend_cap: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	/** At most one default per org. Unnamed proxy calls resolve to this gateway. */
	is_default: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	created_by: ColumnType<string>;
}

export interface AiGatewayPrice extends BaseTable {
	gateway_id: ColumnType<string>;
	model: ColumnType<string>;
	input_per_million: ColumnType<string>;
	output_per_million: ColumnType<string>;
}

export type AiGatewayIdentityType = "user" | "agent" | "machine";
export type AiGatewayUsageStatus = "ok" | "denied" | "error";

/** Metadata only. There is deliberately no prompt or response content column. */
export interface AiGatewayUsage extends BaseTable {
	org_id: ColumnType<string>;
	gateway_id: ColumnType<string | null>;
	app_id: ColumnType<string | null>;
	env_type_id: ColumnType<string | null>;
	identity_type: ColumnType<AiGatewayIdentityType>;
	identity_id: ColumnType<string>;
	identity_label: ColumnType<string | null>;
	role_id: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	provider: ColumnType<string>;
	model: ColumnType<string>;
	input_tokens: ColumnType<number, number | undefined, number | undefined>;
	output_tokens: ColumnType<number, number | undefined, number | undefined>;
	latency_ms: ColumnType<number, number | undefined, number | undefined>;
	status: ColumnType<AiGatewayUsageStatus>;
	decision_reason: ColumnType<string | null>;
	estimated_cost: ColumnType<string, string | undefined, string | undefined>;
}

export type AiGatewayPolicySourceScope = "all" | "roles" | "agents";
export type AiGatewayPiiRedactionMode = "redact" | "block";

export interface AiGatewayPolicy extends BaseTable {
	org_id: ColumnType<string>;
	gateway_id: ColumnType<string>;
	name: ColumnType<string>;
	description: ColumnType<string | null>;
	enabled: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	source_scope: ColumnType<AiGatewayPolicySourceScope>;
	source_ids: ColumnType<string[], string[] | undefined, string[] | undefined>;
	allowed_models: ColumnType<string[], string[] | undefined, string[] | undefined>;
	group_budget_limit: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	individual_budget_limit: ColumnType<string | null, string | null | undefined, string | null | undefined>;
	budget_reset_days: ColumnType<number, number | undefined, number | undefined>;
	group_token_limit: ColumnType<number | null, number | string | null | undefined, number | string | null | undefined>;
	individual_token_limit: ColumnType<number | null, number | string | null | undefined, number | string | null | undefined>;
	token_reset_days: ColumnType<number, number | undefined, number | undefined>;
	pii_redaction_enabled: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	pii_redaction_mode: ColumnType<AiGatewayPiiRedactionMode, AiGatewayPiiRedactionMode | undefined, AiGatewayPiiRedactionMode | undefined>;
	prompt_capture_enabled: ColumnType<boolean, boolean | undefined, boolean | undefined>;
	prompt_capture_retention_days: ColumnType<number, number | undefined, number | undefined>;
	created_by: ColumnType<string>;
}

/**
 * Bounded, redacted prompt/response capture. Never store unredacted PII.
 * Usage rows stay metadata-only; this table is the only prompt store.
 */
export interface AiGatewayPromptCapture {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	gateway_id: ColumnType<string | null>;
	policy_id: ColumnType<string | null>;
	usage_id: ColumnType<string | null>;
	identity_id: ColumnType<string | null>;
	model: ColumnType<string>;
	prompt_text: ColumnType<string>;
	response_summary: ColumnType<string | null>;
	expires_at: ColumnType<Date>;
	created_at: ColumnType<Date>;
}

export interface AiGatewayHostAllowlist extends BaseTable {
	org_id: ColumnType<string>;
	host: ColumnType<string>;
	created_by: ColumnType<string>;
}

/** Member agent thread. Stores the gateway id, never the provider key. */
export interface ByokConversation extends BaseTable {
	org_id: ColumnType<string>;
	member_id: ColumnType<string>;
	/** Null after the gateway is removed so the transcript is kept. */
	gateway_id: ColumnType<string | null>;
	project_id: ColumnType<string | null>;
	title: ColumnType<string>;
}

export type ByokMessageRole = "user" | "assistant";
export type ByokMessageStatus = "complete" | "incomplete";

/** One turn in a member agent thread. tool_call is one card, a JSON array of cards, or null. */
export interface ByokMessage {
	id: ColumnType<string>;
	conversation_id: ColumnType<string>;
	role: ColumnType<ByokMessageRole>;
	body: ColumnType<string>;
	tool_call: ColumnType<JsonValue | null>;
	status: ColumnType<ByokMessageStatus>;
	created_at: ColumnType<Date>;
}

export type OnboardSessionStatus =
	| "pending_browser"
	| "pending_email"
	| "pending_otp"
	| "pending_org"
	| "pending_web_session"
	| "pending_cli"
	| "completed"
	| "expired"
	| "denied"
	| "failed";

export interface OnboardSession {
	id: ColumnType<string>;
	poll_secret_hash: ColumnType<string>;
	browser_nonce_hash: ColumnType<string | null, string | null | undefined, string | null>;
	email: ColumnType<string | null, string | null | undefined, string | null>;
	email_normalized: ColumnType<string | null, string | null | undefined, string | null>;
	status: ColumnType<OnboardSessionStatus>;
	user_code: ColumnType<string>;
	cli_device_code_hash: ColumnType<string | null, string | null | undefined, string | null>;
	cli_client_id: ColumnType<string | null, string | null | undefined, string | null>;
	cli_token_url: ColumnType<string | null, string | null | undefined, string | null>;
	org_id: ColumnType<string | null, string | null | undefined, string | null>;
	user_id: ColumnType<string | null, string | null | undefined, string | null>;
	atrium_user_id: ColumnType<string | null, string | null | undefined, string | null>;
	org_name: ColumnType<string | null, string | null | undefined, string | null>;
	bootstrap_secret_blob: ColumnType<string | null, string | null | undefined, string | null>;
	bootstrap_secret_expires_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	ip_hash: ColumnType<string | null, string | null | undefined, string | null>;
	user_agent: ColumnType<string | null, string | null | undefined, string | null>;
	expires_at: ColumnType<Date>;
	completed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	last_poll_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface SignupOtp {
	id: ColumnType<string>;
	session_id: ColumnType<string>;
	email_normalized: ColumnType<string>;
	code_hash: ColumnType<string>;
	attempts: ColumnType<number, number | undefined, number>;
	max_attempts: ColumnType<number, number | undefined, number>;
	resend_after: ColumnType<Date>;
	expires_at: ColumnType<Date>;
	consumed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
	created_at: ColumnType<Date>;
}

/** Single-row claim table: exactly one first-visit setup can be in flight per install. */
export interface FirstVisitClaim {
	id: ColumnType<string>;
	owner: ColumnType<string>;
	created_at: ColumnType<Date>;
}

export interface BaseDatabase {
	invite_org: InviteOrg;
	invite_user: InviteUser;
	org_role: OrgRole;
	audit_log: AuditLog;
	audit_outbox: AuditOutbox;
	app: App;
	env_type: EnvType;
	users: Users;
	orgs: Orgs;
	settings: Settings;
	api_keys: ApiKeys;
	env_store_pit: EnvStorePiT;
	env_store_pit_change_request: EnvStorePiTChangeRequest;
	secret_store_pit: SecretStorePiT;
	secret_store_pit_change_request: SecretStorePiTChangeRequest;
	webhook_store: WebhookStore;
	teams: Team;
	team_members: TeamMember;
	gpg_keys: GpgKey;
	org_certificates: OrgCertificate;
	change_request: ChangeRequest;
	change_request_env_item: ChangeRequestEnvItem;
	change_request_secret_item: ChangeRequestSecretItem;
	install_state: InstallState;
	license_state: LicenseState;
	provider_connection: ProviderConnection;
	org_secret: OrgSecret;
	integration_binding: IntegrationBinding;
	env_type_mapping: EnvTypeMapping;
	sync_run: SyncRun;
	sync_audit_event: SyncAuditEvent;
	service_tokens: ServiceToken;
	oidc_providers: OidcProvider;
	saml_providers: SamlProvider;
	dynamic_secret_engines: DynamicSecretEngine;
	dynamic_secret_leases: DynamicSecretLease;
	org_egress_allowlist: OrgEgressAllowlist;
	rotation_policies: RotationPolicy;
	rotation_state: RotationState;
	secret_rotation_versions: SecretRotationVersion;
	vault_access_policies: VaultAccessPolicy;
	log_forwarding_configs: LogForwardingConfig;
	org_feature_grant: OrgFeatureGrant;
	org_kms_config: OrgKmsConfig;
	kms_edit_revision: KmsEditRevision;
	org_kms_rewrap_job: OrgKmsRewrapJob;
	org_acme_eab: OrgAcmeEab;
	acme_accounts: AcmeAccount;
	acme_orders: AcmeOrder;
	session_devices: SessionDevice;
	minikms_org_sessions: MinikmsOrgSession;
	token_vault_attachment: TokenVaultAttachment;
	token_vault_reference: TokenVaultReference;
	token_vault_access: TokenVaultAccess;
	token_vault_integration: TokenVaultIntegration;
	token_vault_user_credential: TokenVaultUserCredential;
	access_tree_oauth_state: AccessTreeOAuthState;
	step_up_oauth_state: StepUpOAuthState;
	step_up_elevation: StepUpElevation;
	product_tour_state: ProductTourState;
	machine_identity: MachineIdentity;
	machine_identity_policy: MachineIdentityPolicy;
	machine_identity_audit: MachineIdentityAudit;
	ai_gateway: AiGateway;
	ai_gateway_price: AiGatewayPrice;
	ai_gateway_usage: AiGatewayUsage;
	ai_gateway_host_allowlist: AiGatewayHostAllowlist;
	ai_gateway_policy: AiGatewayPolicy;
	ai_gateway_prompt_capture: AiGatewayPromptCapture;
	byok_conversation: ByokConversation;
	byok_message: ByokMessage;
	mcp_agent_client: McpAgentClient;
	mcp_agent_token: McpAgentToken;
	mcp_secret: McpSecret;
	mcp_change_request: McpChangeRequest;
	atrium_audit_event: AtriumAuditEvent;
	atrium_org_link: AtriumOrgLink;
	atrium_org_member_link: AtriumOrgMemberLink;
	first_visit_claim: FirstVisitClaim;
	onboard_sessions: OnboardSession;
	signup_otps: SignupOtp;
}

/**
 * Private superset repos can augment this interface using declaration merging
 * to add enterprise-only tables without editing the public schema contract.
 */
export interface DatabaseExtensions {}

export interface Database extends BaseDatabase, DatabaseExtensions {}
