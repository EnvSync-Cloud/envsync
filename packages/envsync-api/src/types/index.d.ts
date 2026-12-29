type AppAuditActions = 
	| "app_created"
	| "app_updated"
	| "app_deleted"
	| "app_viewed"
	| "apps_viewed";

type AuditLogAuditActions = "get_audit_logs";

type EnvAuditActions = 
	| "env_type_created"
	| "env_type_updated"
	| "env_type_deleted"
	| "env_types_viewed"
	| "env_type_viewed";

type EnvStoreAuditActions =
	| "env_created"
	| "env_updated"
	| "env_deleted"
	| "env_viewed"
	| "envs_viewed"
	| "envs_batch_created"
	| "envs_batch_updated"
	| "envs_batch_deleted"
	| "envs_rollback_pit"
	| "envs_rollback_timestamp"
	| "env_variable_rollback_pit"
	| "env_variable_rollback_timestamp"
	| "env_variable_timeline_viewed"
	| "env_variable_diff_viewed"
	| "env_variable_history_viewed"
	| "envs_pit_viewed"
	| "envs_timestamp_viewed";

type SecretStoreAuditActions =
	| "secret_created"
	| "secret_updated"
	| "secret_deleted"
	| "secret_viewed"
	| "secrets_viewed"
	| "secrets_batch_created"
	| "secrets_batch_updated"
	| "secrets_batch_deleted"
	| "secrets_rollback_pit"
	| "secrets_rollback_timestamp"
	| "secret_variable_rollback_pit"
	| "secret_variable_rollback_timestamp"
	| "secret_history_viewed"
	| "secret_variable_history_viewed"
	| "secrets_pit_viewed"
	| "secrets_timestamp_viewed"
	| "secret_diff_viewed"
	| "secret_timeline_viewed";

type OnboardingAuditActions =
	| "org_created"
	| "user_invite_created"
	| "user_invite_accepted"
	| "user_invite_viewed"
	| "user_invite_updated"
	| "user_invite_deleted"
	| "user_invites_retrieved";

type OrgAuditActions =
	| "org_updated"
	| "org_deleted";

type RoleAuditActions =
	| "roles_viewed"
	| "role_viewed"
	| "role_created"
	| "role_updated"
	| "role_deleted";

type UserAuditActions =
	| "users_retrieved"
	| "user_retrieved"
	| "user_updated"
	| "user_deleted"
	| "user_role_updated"
	| "password_update_requested"
	| "password_set"
	| "mfa_enrollment_started"
	| "mfa_enabled"
	| "mfa_disabled"
	| "passkey_registered"
	| "passkey_renamed"
	| "passkey_deleted"
	| "session_device_revoked"
	| "session_device_approved";

type ApiKeyAuditActions =
	| "apikeys_viewed"
	| "apikey_viewed"
	| "apikey_created"
	| "apikey_deleted"
	| "apikey_updated"
	| "apikey_regenerated";

type WebHookAuditActions =
	| "webhook_created"
	| "webhook_updated"
	| "webhook_deleted"
	| "webhook_viewed"
	| "webhooks_viewed"
	| "webhook_triggered";

type TeamAuditActions =
	| "team_created"
	| "team_updated"
	| "team_deleted"
	| "team_viewed"
	| "teams_viewed"
	| "team_member_added"
	| "team_member_removed"
	| "team_role_assigned"
	| "team_role_unassigned";

type PermissionAuditActions =
	| "permission_granted"
	| "permission_revoked"
	| "permissions_viewed"
	| "app_access_granted"
	| "app_access_revoked";

type ChangeRequestAuditActions =
	| "change_request_created"
	| "change_request_approved"
	| "change_request_rejected"
	| "change_request_cancelled"
	| "promotion_request_created"
	| "promotion_request_applied";

type GpgKeyAuditActions =
	| "gpg_key_generated"
	| "gpg_key_imported"
	| "gpg_key_viewed"
	| "gpg_key_exported"
	| "gpg_key_deleted"
	| "gpg_key_revoked"
	| "gpg_key_trust_updated"
	| "gpg_data_signed"
	| "gpg_signature_verified"
	| "gpg_key_rotated"
	| "gpg_key_expiry_extended";

type CertificateAuditActions =
	| "cert_ca_initialized"
	| "cert_member_issued"
	| "cert_leaf_issued"
	| "cert_csr_signed"
	| "certs_viewed"
	| "cert_viewed"
	| "cert_bundle_retrieved"
	| "cert_revoked"
	| "certificate_renewed"
	| "certificate_rotated"
	| "cert_expiring"
	| "cert_expired";

type CliAuditActions = "cli_command_executed";

type ServiceTokenAuditActions =
	| "service_token_created"
	| "service_token_rotated"
	| "service_token_deleted"
	| "service_tokens_viewed";

type OidcAuditActions =
	| "oidc_provider_created"
	| "oidc_provider_updated"
	| "oidc_provider_deleted";

type SamlAuditActions =
	| "saml_provider_created"
	| "saml_provider_updated"
	| "saml_provider_deleted"
	| "saml_sso_start"
	| "saml_sso_success"
	| "saml_sso_failure";

type RotationAuditActions =
	| "rotation_policy_created"
	| "rotation_policy_updated"
	| "rotation_policy_deleted"
	| "rotation_triggered"
	| "rotation_expired_credentials_revoked";

type DynamicSecretAuditActions =
	| "dynamic_secret_engine_created"
	| "dynamic_secret_engine_updated"
	| "dynamic_secret_engine_deleted"
	| "dynamic_secret_lease_created"
	| "dynamic_secret_lease_used"
	| "dynamic_secret_lease_expired"
	| "dynamic_secret_access_denied"
	| "dynamic_secret_lease_revoked"
	| "egress_host_added"
	| "egress_host_removed";

type VaultPolicyAuditActions =
	| "vault_policy_created"
	| "vault_policy_updated"
	| "vault_policy_deleted";

type LogForwardingAuditActions =
	| "log_forwarding_updated"
	| "log_forwarding_tested";

type EnterpriseAuditActions =
	| "enterprise_provider_connection_created"
	| "enterprise_provider_connection_updated"
	| "enterprise_org_secret_created"
	| "enterprise_org_secret_updated"
	| "enterprise_integration_binding_created"
	| "enterprise_integration_binding_updated"
	| "enterprise_env_mapping_created"
	| "enterprise_env_mapping_updated"
	| "enterprise_sync_run_created";

type TokenVaultAuditActions =
	| "token_vault_toggled"
	| "token_vault_approval_policy_updated"
	| "token_vault_attachment_changed"
	| "token_vault_collection_stored"
	| "token_vault_request_authorized";

type AgentVaultAuditActions =
	| "machine_identity_created"
	| "machine_identity_token_rotated"
	| "machine_identity_revoked"
	| "machine_identity_policy_changed"
	| "machine_identity_read"
	| "machine_identity_inject";

type AiGatewayAuditActions =
	| "ai_gateway_created"
	| "ai_gateway_updated"
	| "ai_gateway_deleted"
	| "ai_gateway_allowlist_host_added"
	| "ai_gateway_allowlist_host_removed"
	| "ai_gateway_policy_created"
	| "ai_gateway_policy_updated"
	| "ai_gateway_policy_deleted";

type KmsAuditActions =
	| "kms_source_changed"
	| "kms_credential_created"
	| "kms_credential_edited"
	| "kms_verify"
	| "kms_unavailable"
	| "kms_kek_rotated"
	| "kms_dek_rewrap_enqueued"
	| "kms_detach_enqueued"
	| "kms_break_glass_detach"
	| "kms_config_edited"
	| "kms_edit_rolled_back";

type AuditActions =
	| AppAuditActions
	| AuditLogAuditActions
	| ApiKeyAuditActions
	| EnvAuditActions
	| EnvStoreAuditActions
	| OnboardingAuditActions
	| RoleAuditActions
	| OrgAuditActions
	| SecretStoreAuditActions
	| UserAuditActions
	| WebHookAuditActions
	| TeamAuditActions
	| PermissionAuditActions
	| ChangeRequestAuditActions
	| GpgKeyAuditActions
	| CertificateAuditActions
	| CliAuditActions
	| EnterpriseAuditActions
	| ServiceTokenAuditActions
	| OidcAuditActions
	| SamlAuditActions
	| RotationAuditActions
	| DynamicSecretAuditActions
	| VaultPolicyAuditActions
	| LogForwardingAuditActions
	| KmsAuditActions
	| TokenVaultAuditActions
	| AgentVaultAuditActions
	| AiGatewayAuditActions;
