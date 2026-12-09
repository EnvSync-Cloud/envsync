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

export interface ProviderConnection extends BaseTable {
	org_id: ColumnType<string>;
	provider_type: ColumnType<"github" | "gitlab" | "aws-ssm" | "vercel" | "google-secret-manager">;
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
}

export interface IntegrationBinding extends BaseTable {
	org_id: ColumnType<string>;
	app_id: ColumnType<string>;
	provider_connection_id: ColumnType<string>;
	provider_type: ColumnType<"github" | "gitlab" | "aws-ssm" | "vercel" | "google-secret-manager">;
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
	provider_type: ColumnType<"github" | "gitlab" | "aws-ssm" | "vercel" | "google-secret-manager">;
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
	provider_type: ColumnType<"github" | "gitlab" | "aws-ssm" | "vercel" | "google-secret-manager">;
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
	engine_type: ColumnType<"postgres" | "mysql" | "aws-iam" | "azure-sp" | "gcp-service-account" | "cloudflare-pages" | "sendgrid" | "twilio">;
	schedule_cron: ColumnType<string>;
	dual_window_minutes: ColumnType<number>;
	enabled: ColumnType<boolean>;
	last_rotated_at?: ColumnType<Date | null>;
	next_rotation_at?: ColumnType<Date | null>;
}

export interface RotationState extends BaseTable {
	rotation_policy_id: ColumnType<string>;
	old_credential_encrypted?: ColumnType<string | null>;
	new_credential_encrypted: ColumnType<string>;
	rotated_at: ColumnType<Date>;
	old_credential_expires_at: ColumnType<Date>;
	old_credential_revoked: ColumnType<boolean>;
	revoked_at?: ColumnType<Date | null>;
}

export interface DynamicSecretEngine extends BaseTable {
	org_id: ColumnType<string>;
	engine_type: ColumnType<"postgres" | "mysql" | "aws-iam" | "azure-sp">;
	name: ColumnType<string>;
	config: ColumnType<Record<string, unknown>>;
	enabled: ColumnType<boolean>;
}

export interface DynamicSecretLease extends BaseTable {
	engine_id: ColumnType<string>;
	app_id: ColumnType<string>;
	env_type_id: ColumnType<string>;
	variable_key: ColumnType<string>;
	credential_data: ColumnType<Record<string, unknown>>;
	expires_at: ColumnType<Date>;
	revoked_at?: ColumnType<Date | null>;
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
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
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

export type BrokerServiceKind = "http" | "ai";
export type BrokerAuthType = "bearer" | "header" | "basic" | "none";
export type StepUpSubjectKind = "broker_session" | "mcp_agent";
export type BrokerCallDecision = "allowed" | "denied";

export interface FirstVisitClaim {
	id: ColumnType<string>;
	created_at: ColumnType<Date>;
}

export interface BrokerInstallKey {
	id: ColumnType<string>;
	key_b64: ColumnType<string>;
	created_at: ColumnType<Date>;
}

export interface BrokerServiceRow {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	kind: ColumnType<BrokerServiceKind>;
	base_url: ColumnType<string>;
	auth_type: ColumnType<BrokerAuthType>;
	header_name: ColumnType<string | null>;
	header_prefix: ColumnType<string | null>;
	sealed_credential: ColumnType<string | null>;
	credential_hint: ColumnType<string | null>;
	path_prefix: ColumnType<string>;
	allowed_methods: ColumnType<string>;
	allowed_models: ColumnType<string>;
	price_in_per_million: ColumnType<string>;
	price_out_per_million: ColumnType<string>;
	auth_group: ColumnType<string>;
	step_up_required: ColumnType<boolean>;
	enabled: ColumnType<boolean>;
	created_by: ColumnType<string>;
	created_at: ColumnType<Date>;
	updated_at: ColumnType<Date>;
}

export interface BrokerBundle {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	name: ColumnType<string>;
	created_by: ColumnType<string>;
	created_at: ColumnType<Date>;
}

export interface BrokerBundleService {
	bundle_id: ColumnType<string>;
	service_id: ColumnType<string>;
}

export interface BrokerSessionRow {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	bundle_id: ColumnType<string>;
	token_hash: ColumnType<string>;
	label: ColumnType<string>;
	subject_user_id: ColumnType<string | null>;
	subject_agent_id: ColumnType<string | null>;
	expires_at: ColumnType<Date>;
	step_up_until: ColumnType<Date | null>;
	revoked_at: ColumnType<Date | null>;
	created_at: ColumnType<Date>;
}

export interface StepUpGrant {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	token_hash: ColumnType<string>;
	subject_kind: ColumnType<StepUpSubjectKind>;
	subject_id: ColumnType<string>;
	expires_at: ColumnType<Date>;
	created_by: ColumnType<string>;
	created_at: ColumnType<Date>;
}

export interface McpToolAudit {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	agent_client_id: ColumnType<string | null>;
	tool_name: ColumnType<string>;
	operation: ColumnType<"create" | "update" | "delete">;
	target_app_id: ColumnType<string | null>;
	target_env_type_id: ColumnType<string | null>;
	target_key: ColumnType<string | null>;
	decision: ColumnType<"step_up_required" | "cli_only">;
	metadata: ColumnType<Record<string, unknown>, Record<string, unknown> | undefined, Record<string, unknown> | undefined>;
	created_at: ColumnType<Date>;
}

export interface BrokerCallLog {
	id: ColumnType<string>;
	org_id: ColumnType<string>;
	session_id: ColumnType<string | null>;
	service_id: ColumnType<string | null>;
	actor_label: ColumnType<string>;
	auth_group: ColumnType<string>;
	kind: ColumnType<"http" | "ai">;
	method: ColumnType<string>;
	path: ColumnType<string>;
	status_code: ColumnType<number | null>;
	decision: ColumnType<BrokerCallDecision>;
	reason: ColumnType<string>;
	provider_name: ColumnType<string>;
	model: ColumnType<string>;
	tokens_in: ColumnType<number>;
	tokens_out: ColumnType<number>;
	cost_usd: ColumnType<string>;
	duration_ms: ColumnType<number>;
	created_at: ColumnType<Date>;
}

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

export interface BaseDatabase {
	invite_org: InviteOrg;
	invite_user: InviteUser;
	org_role: OrgRole;
	audit_log: AuditLog;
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
	rotation_policies: RotationPolicy;
	rotation_state: RotationState;
	log_forwarding_configs: LogForwardingConfig;
	org_feature_grant: OrgFeatureGrant;
	org_kms_config: OrgKmsConfig;
	org_kms_rewrap_job: OrgKmsRewrapJob;
	org_acme_eab: OrgAcmeEab;
	acme_accounts: AcmeAccount;
	acme_orders: AcmeOrder;
	session_devices: SessionDevice;
	minikms_org_sessions: MinikmsOrgSession;
	token_vault_attachment: TokenVaultAttachment;
	token_vault_reference: TokenVaultReference;
	mcp_agent_client: McpAgentClient;
	mcp_agent_token: McpAgentToken;
	mcp_secret: McpSecret;
	mcp_change_request: McpChangeRequest;
	atrium_audit_event: AtriumAuditEvent;
	atrium_org_link: AtriumOrgLink;
	atrium_org_member_link: AtriumOrgMemberLink;
	broker_install_key: BrokerInstallKey;
	first_visit_claim: FirstVisitClaim;
	broker_service: BrokerServiceRow;
	broker_bundle: BrokerBundle;
	broker_bundle_service: BrokerBundleService;
	broker_session: BrokerSessionRow;
	step_up_grant: StepUpGrant;
	broker_call_log: BrokerCallLog;
	mcp_tool_audit: McpToolAudit;
}

/**
 * Private superset repos can augment this interface using declaration merging
 * to add enterprise-only tables without editing the public schema contract.
 */
export interface DatabaseExtensions {}

export interface Database extends BaseDatabase, DatabaseExtensions {}
