import { Link } from "react-router-dom";
import { OrgSettingsLoadingPage } from "./loading";
import { OrgSettingsErrorPage } from "./error";
import { OrgSettingsHeader } from "@/components/org-settings/OrgSettingsHeader";
import { OrgInfoCard } from "@/components/org-settings//OrgInfoCard";
import { CliDeviceApprovalCard } from "@/components/org-settings/CliDeviceApprovalCard";
import { DangerZoneCard } from "@/components/org-settings//DangerZoneCard";
import { DeleteOrgModal } from "@/components/org-settings//DeleteOrgModal";
import { useAuthContext } from "@/contexts/auth";
import { useOrgSettings } from "@/hooks/useOrgSettings";
import { AgentAccessSettingsLink } from "@/components/org-settings/agent-access-queue";
import { PreferencesSettingsLink } from "@/components/token-vault/preferences-card";
import { getSettingsSections } from "@/modules/load-modules";
import { isFeatureFlagEnabled } from "@/lib/feature-flags";
import { hasAvailablePreferenceSections } from "@/lib/preference-sections";
import { useFeatureFlagSnapshot } from "@/hooks/useFeatureFlag";
import { runtimeConfig } from "@/utils/runtime-config";

export const OrgSettings = () => {
  const {
    // Data
    orgData,
    isLoading,
    error,
    refetch,

    // Form state
    formData,
    formErrors,
    hasUnsavedChanges,
    logoPreview,

    // Delete modal state
    isDeleteModalOpen,
    deleteConfirmText,
    setDeleteConfirmText,

    // Form handlers
    handleInputChange,
    handleLogoUpload,
    handleLogoRemove,
    handleSaveChanges,
    handleResetChanges,

    // Delete handlers
    handleOpenDeleteModal,
    handleCloseDeleteModal,
    handleDeleteOrg,

    // Loading states
    isSaving,
    isDeleting,
  } = useOrgSettings();
  const { allowedScopes, user } = useAuthContext();
  const flags = useFeatureFlagSnapshot();
  const sessionPlan = user?.plan ?? "developer";
  const enterpriseSections = getSettingsSections().filter((section) =>
    allowedScopes.includes(section.scopeId),
  );
  const showEnterpriseCard = runtimeConfig.edition === "enterprise" && enterpriseSections.length > 0;

  if (isLoading) {
    return <OrgSettingsLoadingPage />;
  }

  if (error) {
    return <OrgSettingsErrorPage error={error} onRetry={refetch} />;
  }

  return (
    <>
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_220px]">
      <div className="space-y-6">
      <OrgSettingsHeader orgName={orgData?.name} />

      <OrgInfoCard
        formData={formData}
        formErrors={formErrors}
        hasUnsavedChanges={hasUnsavedChanges}
        orgSlug={orgData?.slug}
        onInputChange={handleInputChange}
        onLogoUpload={handleLogoUpload}
        onLogoRemove={handleLogoRemove}
        onSaveChanges={handleSaveChanges}
        onResetChanges={handleResetChanges}
        isSaving={isSaving}
        logoPreview={logoPreview}
      />

      <CliDeviceApprovalCard
        enabled={orgData?.metadata?.cli_devices_require_approval === true}
      />

      <DangerZoneCard
        onDeleteClick={handleOpenDeleteModal}
        isDeleting={isDeleting}
      />
      </div>

      <aside className="space-y-6 lg:sticky lg:top-0">
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="text-xs text-muted-foreground">Plan</p>
          <h2 className="mt-1 text-lg font-medium capitalize text-foreground">
            {runtimeConfig.deploymentMode === "selfhosted" && sessionPlan === "plus"
              ? "OSS"
              : sessionPlan}
          </h2>
          {runtimeConfig.deploymentMode === "hosted" && sessionPlan === "developer" ? (
            <a
              href="mailto:hello@envsync.cloud?subject=Upgrade%20to%20Plus%2B"
              className="mt-3 inline-flex text-sm text-accent-ink"
            >
              Request Plus+
            </a>
          ) : null}
          {hasAvailablePreferenceSections(user, flags) ? <PreferencesSettingsLink /> : null}
          {isFeatureFlagEnabled("mcp_server", flags, user) ? <AgentAccessSettingsLink /> : null}
        </div>
        {showEnterpriseCard ? (
          <nav className="space-y-1">
            {enterpriseSections.map((section) => (
              <Link
                key={section.id}
                to={section.href}
                className="block rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {section.label}
              </Link>
            ))}
          </nav>
        ) : null}
      </aside>
    </div>

      <DeleteOrgModal
        open={isDeleteModalOpen}
        onOpenChange={handleCloseDeleteModal}
        orgName={orgData?.name || ""}
        confirmText={deleteConfirmText}
        onConfirmTextChange={setDeleteConfirmText}
        onDelete={handleDeleteOrg}
        isDeleting={isDeleting}
      />
    </>
  );
};

export default OrgSettings;
