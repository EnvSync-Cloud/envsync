import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, test } from "bun:test";

/**
 * Names production had already executed at v0.27.0-rc.72 (2865eb5e).
 * Kysely 0.28 sorts provider keys with Array.prototype.sort and requires
 * this executed sequence to remain the prefix. Index 59 is 051_dynamic_secret_egress.
 */
const PROD_EXECUTED_THROUGH_RC72 = [
	"000_create_db",
	"001_dynamic_role_settings",
	"002_audit_message",
	"003_fix_add_missing_mig",
	"004_secrets_n_change_request",
	"005_webhooks",
	"006_rename_auth0_to_zitadel",
	"007_vault_migration",
	"008_add_teams",
	"009_api_keys_last_used",
	"010_minikms_prep",
	"011_gpg_key_store",
	"012_certificate_store",
	"013_certificate_metadata",
	"014_add_permission_columns",
	"015_landing_claim_parity",
	"016_system_generated_certificates",
	"017_pit_timestamps_timestamptz",
	"018_install_and_license_state",
	"019_enterprise_integrations_foundation",
	"020_multi_org_membership_email_scope",
	"021_certificate_license_state",
	"022_oidc_providers",
	"022_service_tokens",
	"023_dynamic_secrets",
	"023_secret_rotation",
	"024_log_forwarding_configs",
	"024_saml_providers",
	"025_saml_sso_login_path",
	"026_org_feature_grant",
	"027_org_kms",
	"028_service_token_scopes",
	"029_org_plan",
	"030_org_overlay_features",
	"031_leaf_certificates",
	"032_certificate_auto_renew",
	"033_acme_server",
	"033_env_type_app_name_unique",
	"034_api_key_hints",
	"034_oidc_provider_types",
	"035_session_devices",
	"036_minikms_org_sessions",
	"037_session_device_approval",
	"038_mcp_agent_access",
	"039_token_vault",
	"040_mcp_atrium_agent_client",
	"041_mcp_agent_client_synced_name",
	"042_atrium_org_link",
	"043_token_vault_access",
	"044_access_tree_oauth_state",
	"045_agent_vault",
	"045_product_tour_state",
	"046_agent_vault_tree_scope",
	"046_ai_gateway",
	"047_first_visit_claim",
	"047_machine_identity_audit_hash",
	"048_ai_gateway_spend_cap",
	"049_access_tree_oauth_pending_unique",
	"050_agent_vault",
	"051_dynamic_secret_egress",
] as const;

const PROD_HEAD = "051_dynamic_secret_egress";

function migrationNames(directory: string) {
	return readdirSync(directory)
		.filter(name => /^\d.*\.ts$/.test(name) && !name.endsWith(".test.ts"))
		.map(name => name.replace(/\.ts$/, ""));
}

function orderedMigrationNames() {
	const enterpriseDir = path.join(import.meta.dir, "../../../envsync-enterprise/src/migrations");
	const coreDir = path.join(import.meta.dir, "../../src/libs/db/migrations");
	return [...migrationNames(coreDir), ...migrationNames(enterpriseDir)].sort();
}

test("migrations not yet executed on production sort after 051_dynamic_secret_egress", () => {
	const enterpriseDir = path.join(import.meta.dir, "../../../envsync-enterprise/src/migrations");
	const coreDir = path.join(import.meta.dir, "../../src/libs/db/migrations");
	const enterprise = migrationNames(enterpriseDir).sort();
	const core = migrationNames(coreDir).sort();
	expect(enterprise).toContain("050_agent_vault");
	expect(enterprise).toContain(PROD_HEAD);
	expect(enterprise).not.toContain("035_agent_vault");
	expect(enterprise).not.toContain("036_dynamic_secret_egress");
	expect(core).toContain("035_session_devices");
	expect(core).toContain("036_minikms_org_sessions");
	expect(core).toContain("049_access_tree_oauth_pending_unique");
	expect(core).not.toContain("050_byok_agent");
	expect(core).toContain("052_byok_agent");

	const ordered = orderedMigrationNames();
	expect(new Set(ordered).size).toBe(ordered.length);
	expect(ordered.slice(0, PROD_EXECUTED_THROUGH_RC72.length)).toEqual([...PROD_EXECUTED_THROUGH_RC72]);
	expect(ordered[59]).toBe(PROD_HEAD);
	expect(ordered.indexOf(PROD_HEAD)).toBe(ordered.indexOf("050_agent_vault") + 1);
	expect(ordered.indexOf("050_agent_vault")).toBeGreaterThan(ordered.indexOf("035_session_devices"));
	expect(ordered.indexOf("050_agent_vault")).toBeGreaterThan(ordered.indexOf("049_access_tree_oauth_pending_unique"));
	expect(ordered.indexOf(PROD_HEAD)).toBeGreaterThan(ordered.indexOf("036_minikms_org_sessions"));

	for (const name of ordered.slice(PROD_EXECUTED_THROUGH_RC72.length)) {
		expect(name > PROD_HEAD).toBe(true);
	}
	expect(ordered.indexOf("053_byok_message")).toBeGreaterThan(ordered.indexOf("052_byok_agent"));
});
