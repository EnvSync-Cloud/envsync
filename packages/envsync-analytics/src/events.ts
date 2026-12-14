export const ANALYTICS_SOURCES = ["web", "cli", "sdk", "api"] as const;
export type AnalyticsSource = (typeof ANALYTICS_SOURCES)[number];

/** Browser intent events. Not emitted from the API audit adapter. */
export const BROWSER_EVENTS = [
	"landing_cta_clicked",
	"landing_docs_clicked",
	"landing_github_clicked",
	"org_signup_started",
	"org_signup_completed",
	"org_signup_failed",
	"org_onboarding_completed",
	"user_invite_accept_started",
	"user_invite_accept_completed",
	"user_invite_accept_failed",
	"login_started",
	"login_completed",
	"login_failed",
	"logout",
	"org_switched",
	"upgrade_gate_viewed",
	"empty_state_viewed",
	"app_create_started",
	"secret_editor_opened",
	"env_type_create_started",
	"sso_test_login_started",
	"kms_attach_started",
	"integration_sync_started",
] as const;

export type BrowserAnalyticsEvent = (typeof BROWSER_EVENTS)[number];

/**
 * API-side product events, emitted through the API's PostHog capture path.
 * These are not browser events and not audit actions.
 */
export const PRODUCT_EVENTS = ["feature_flag_exposure"] as const;

export type ProductAnalyticsEvent = (typeof PRODUCT_EVENTS)[number];

/**
 * Scalar metadata copied onto PostHog events.
 * Anything else, including variable values, is dropped.
 */
export const ANALYTICS_PROPERTY_ALLOWLIST = [
	"action",
	"algorithm",
	"api_key_id",
	"app_count",
	"app_id",
	"audit_action",
	"certificate_id",
	"change_request_id",
	"count",
	"credential_id",
	"degraded",
	"deployment_mode",
	"edition",
	"email",
	"enable_secrets",
	"enabled",
	"engine_id",
	"engine_type",
	"entity_id",
	"env_count",
	"env_id",
	"env_type_id",
	"env_type_mapping_id",
	"envsync_pki_role",
	"expires_in_days",
	"fingerprint",
	"flag_key",
	"flag_kind",
	"from_pit_id",
	"from_timestamp",
	"gpg_key_id",
	"grace_hours",
	"include_system_generated",
	"integration_binding_id",
	"is_active",
	"is_system_generated",
	"issuer_url",
	"job_id",
	"kek_version",
	"key",
	"key_size",
	"kind",
	"last_used_at",
	"lease_id",
	"limit",
	"log_forwarding_id",
	"member_certificate_id",
	"member_email",
	"name",
	"not_after",
	"operation",
	"operations_count",
	"operations_performed",
	"org_id",
	"org_secret_id",
	"page",
	"per_page",
	"pit_id",
	"policy_id",
	"processed_count",
	"provider_connection_id",
	"provider_id",
	"provider_type",
	"reason",
	"request_id",
	"revoke_previous",
	"role_id",
	"role_name",
	"rotated_from_id",
	"rotation_state_id",
	"schedule_cron",
	"secret_id",
	"serial_hex",
	"service_token_id",
	"slug",
	"source",
	"source_env_type_id",
	"status",
	"supersedes_certificate_id",
	"sync_run_id",
	"target_env_type_id",
	"target_identifier",
	"team_id",
	"timestamp",
	"to_pit_id",
	"to_timestamp",
	"user_id",
	"variable_key",
	"variant",
	"webhook_id",
] as const;

/** Shared by every browser PostHog init (dashboard and landing). */
export const POSTHOG_BROWSER_INIT = {
	autocapture: false,
	capture_pageview: false,
	capture_pageleave: true,
	disable_session_recording: true,
	persistence: "localStorage+cookie",
	person_profiles: "identified_only",
} as const;

export type AnalyticsPropertyMap = Record<string, string | number | boolean | null>;
