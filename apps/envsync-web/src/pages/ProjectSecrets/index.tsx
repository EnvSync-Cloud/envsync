import { useState, useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirm";
import { ArrowLeft, Settings } from "lucide-react";
import { EnvironmentVariablesTable } from "@/components/env-vars/EnvironmentVariablesTable";
import { VariableHistoryDrawer } from "@/components/env-vars/VariableHistoryDrawer";
import { AddEnvVarModal } from "@/components/env-vars/AddEnvVarModal";
import { EditEnvVarModal } from "@/components/env-vars/EditEnvVarModal";
import { DeleteEnvVarModal } from "@/components/env-vars/DeleteEnvVarModal";
import { BulkImportModal } from "@/components/env-vars/BulkImportModal";
import { ProjectEnvironmentsLoadingPage } from "./loading";
import { ProjectEnvironmentsErrorPage } from "./error";
import { ProjectSecretsPermission } from "./permission";
import { isVaultScopeDenied } from "./permission-state";
import { revealedSecretRows, secretExportDotenv } from "./secret-export";
import { useProjectEnvironments } from "@/hooks/useProjectEnvironments";
import {
  EnvironmentVariable,
  EnvVarFormData,
  BulkEnvVarData,
  SingleItemEnvVarUpdateData,
} from "@/constants";
import { toast } from "sonner";
import { useAuthContext } from "@/contexts/auth";
import { useNavigate, useParams } from "react-router-dom";
import { parseAsString, useQueryState } from "nuqs";
import { getDefaultEnvironmentType } from "@/lib/utils";
import { appDetailPath, appEnvironmentsPath, appPointInTimePath } from "@/lib/app-routes";
import { planFlagEnabled } from "@/lib/plan";

export const ProjectEnvironments = () => {
  const navigate = useNavigate();
  const { user } = useAuthContext();
  const { appId } = useParams();

  const onBack = () => navigate("/");

  const {
    project,
    environmentTypes,
    secrets,
    enableSecrets,
    isLoading,
    error,
    createSecret,
    updateSecret,
    deleteSecret,
    bulkImportSecrets,
    refetch,
  } = useProjectEnvironments(appId);

  useEffect(() => {
    if (!appId || isLoading || error || !project || enableSecrets) return;
    navigate(appDetailPath(appId), { replace: true });
  }, [appId, enableSecrets, error, isLoading, navigate, project]);

  const defaultEnvId = getDefaultEnvironmentType(environmentTypes);

  const [selectedEnvironment, setSelectedEnvironment] = useQueryState(
    "selected",
    parseAsString.withDefault("")
  );

  useEffect(() => {
    if (environmentTypes.length > 0 && !environmentTypes.find((e) => e.id === selectedEnvironment)) {
      setSelectedEnvironment(defaultEnvId);
    }
  }, [environmentTypes, selectedEnvironment, setSelectedEnvironment, defaultEnvId]);

  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [selectedVariable, setSelectedVariable] =
    useState<EnvironmentVariable | null>(null);
  const [historyVariable, setHistoryVariable] =
    useState<EnvironmentVariable | null>(null);

  const handleAddVariable = useCallback(
    (data: EnvVarFormData) => {
      createSecret.mutate(data, {
        onSuccess: () => setShowAddModal(false),
      });
    },
    [createSecret]
  );

  const handleEditVariable = (data: SingleItemEnvVarUpdateData) => {
    updateSecret.mutate(data, {
      onSuccess: () => {
        setShowEditModal(false);
        setSelectedVariable(null);
      },
    });
  };

  const handleInlineEdit = useCallback(
    async (data: SingleItemEnvVarUpdateData) => {
      return new Promise<void>((resolve, reject) => {
        updateSecret.mutate(data, {
          onSuccess: () => {
            toast.success("Secret updated");
            resolve();
          },
          onError: (error) => {
            toast.error("Failed to update secret");
            reject(error);
          },
        });
      });
    },
    [updateSecret]
  );

  const handleDeleteVariable = useCallback(
    (env_type_id: string, key: string, appId: string) => {
      deleteSecret.mutate(
        { env_type_id, key, appId },
        {
          onSuccess: () => {
            setShowDeleteModal(false);
            setSelectedVariable(null);
          },
        }
      );
    },
    [deleteSecret]
  );

  const handleBulkImport = useCallback(
    (data: BulkEnvVarData) => {
      bulkImportSecrets.mutate(data, {
        onSuccess: () => setShowBulkImportModal(false),
      });
    },
    [bulkImportSecrets]
  );

  const handleExport = useCallback(async () => {
    const filtered = secrets.filter(
      (v) => v.env_type_id === selectedEnvironment
    );
    if (filtered.length === 0) {
      toast.error("No secrets to export for the selected environment");
      return;
    }
    const envTypeName =
      environmentTypes.find((e) => e.id === selectedEnvironment)?.name ?? selectedEnvironment;
    const confirmed = await confirmAction({
      title: `Export ${filtered.length} ${filtered.length === 1 ? "secret" : "secrets"} from ${envTypeName}?`,
      description: "The file holds the real values. Anyone with the file can read them.",
      action: "Export values",
      tone: "default",
    });
    if (!confirmed) return;

    const rows = revealedSecretRows(filtered);
    if (rows.length === 0) {
      toast.error("No revealed secret values available to export");
      return;
    }

    const content = secretExportDotenv(rows);
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project!.id}-${envTypeName}.secret.var`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} secret values`);
  }, [secrets, selectedEnvironment, environmentTypes, project]);

  const handleBulkDelete = useCallback(
    async (varsToDelete: EnvironmentVariable[]) => {
      const count = varsToDelete.length;
      const confirmed = await confirmAction({
        title: count === 1 ? `Delete ${varsToDelete[0].key}?` : `Delete ${count} secrets?`,
        description: count === 1 ? "This can't be undone." : `${varsToDelete.slice(0, 5).map((entry) => entry.key).join(", ")}${count > 5 ? ` and ${count - 5} more` : ""}. This can't be undone.`,
        action: `Delete ${count === 1 ? "secret" : `${count} secrets`}`,
      });
      if (!confirmed) return;

      let successCount = 0;
      let errorCount = 0;

      for (const variable of varsToDelete) {
        try {
          await new Promise<void>((resolve, reject) => {
            deleteSecret.mutate(
              { env_type_id: variable.env_type_id, key: variable.key, appId: appId! },
              { onSuccess: () => resolve(), onError: (error) => reject(error) }
            );
          });
          successCount++;
        } catch {
          errorCount++;
        }
      }

      if (successCount > 0) {
        toast.success(`Deleted ${successCount} ${successCount === 1 ? "secret" : "secrets"}`);
      }
      if (errorCount > 0) {
        toast.error(`Failed to delete ${errorCount} ${errorCount === 1 ? "secret" : "secrets"}`);
      }
    },
    [deleteSecret, appId]
  );

  const handleBulkExport = useCallback(
    async (varsToExport: EnvironmentVariable[]) => {
      if (varsToExport.length === 0) {
        toast.error("No secrets selected for export");
        return;
      }
      const confirmed = await confirmAction({
        title: `Export ${varsToExport.length} selected ${varsToExport.length === 1 ? "secret" : "secrets"}?`,
        description: "The file holds the real values. Anyone with the file can read them.",
        action: "Export values",
        tone: "default",
      });
      if (!confirmed) return;

      const rows = revealedSecretRows(varsToExport);
      if (rows.length === 0) {
        toast.error("No revealed secret values available to export");
        return;
      }

      const content = secretExportDotenv(rows);
      const blob = new Blob([content], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project!.id}-selected.secret.var`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${rows.length} secret values`);
    },
    [project]
  );

  const handleEditClick = useCallback((variable: EnvironmentVariable) => {
    setSelectedVariable(variable);
    setShowEditModal(true);
  }, []);

  const handleDeleteClick = useCallback((variable: EnvironmentVariable) => {
    setSelectedVariable(variable);
    setShowDeleteModal(true);
  }, []);

  const handleViewHistory = useCallback((variable: EnvironmentVariable) => {
    setHistoryVariable(variable);
    setShowHistoryDrawer(true);
  }, []);

  const handleRetry = useCallback(() => {
    refetch();
  }, [refetch]);

  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <p className="text-muted-foreground mb-4">Loading user data ...</p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <ProjectEnvironmentsLoadingPage />;
  }

  if (appId && isVaultScopeDenied(error)) {
    return <ProjectSecretsPermission appId={appId} />;
  }

  if (error) {
    return (
      <ProjectEnvironmentsErrorPage
        error={error}
        onRetry={handleRetry}
        onBack={onBack}
      />
    );
  }

  if (environmentTypes.length === 0) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="flex flex-col items-center text-center max-w-md">
          <Settings className="w-12 h-12 text-tertiary mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">
            No Environment Types
          </h3>
          <p className="text-muted-foreground mb-6">
            Create at least one environment type (e.g. Development, Staging,
            Production) before adding secrets.
          </p>
          <div className="flex items-center gap-3">
            <Button
              onClick={onBack}
              variant="outline"
              className="text-foreground border-border hover:bg-muted"
            >
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back
            </Button>
            <Button
              onClick={() => navigate(appEnvironmentsPath(appId ?? ""))}
              
            >
              <Settings className="w-4 h-4 mr-2" />
              Create Environment Type
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!project?.name) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <h3 className="text-lg font-medium text-foreground mb-2">
            Project not found
          </h3>
          <p className="text-muted-foreground mb-4">
            The requested project could not be found.
          </p>
          <Button
            onClick={onBack}
            variant="outline"
            className="text-foreground border-border hover:bg-muted"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Go Back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <EnvironmentVariablesTable
          selectedEnvironment={selectedEnvironment}
          setSelectedEnvironment={setSelectedEnvironment}
          variables={secrets}
          environmentTypes={environmentTypes}
          onEdit={handleEditClick}
          onDelete={handleDeleteClick}
          onViewHistory={handleViewHistory}
          onInlineEdit={handleInlineEdit}
          onBulkDelete={handleBulkDelete}
          onBulkExport={handleBulkExport}
          canEdit={user.role.can_edit}
          isSecrets={true}
          isRefetching={
            createSecret.isPending ||
            updateSecret.isPending ||
            deleteSecret.isPending ||
            bulkImportSecrets.isPending
          }
          onAdd={() => setShowAddModal(true)}
          onRefresh={handleRetry}
          onBulkImport={() => setShowBulkImportModal(true)}
          onExport={handleExport}
          onRollback={
            planFlagEnabled(user, "point_in_time")
              ? () => {
                  const env = environmentTypes.find((entry) => entry.id === selectedEnvironment);
                  const query = env?.name?.toLowerCase() || selectedEnvironment;
                  navigate(`${appPointInTimePath(appId ?? "")}/secrets?env=${encodeURIComponent(query)}`);
                }
              : undefined
          }
          onManageEnvironments={() => navigate(appEnvironmentsPath(appId ?? ""))}
        />
      <AddEnvVarModal
        open={showAddModal}
        onOpenChange={setShowAddModal}
        environmentTypes={environmentTypes}
        onSave={handleAddVariable}
        isSaving={createSecret.isPending}
        isSecret={true}
        defaultEnvironment={selectedEnvironment}
      />

      <EditEnvVarModal
        open={showEditModal}
        onOpenChange={setShowEditModal}
        variable={selectedVariable}
        environmentTypes={environmentTypes}
        onSave={handleEditVariable}
        isSaving={updateSecret.isPending}
      />

      <DeleteEnvVarModal
        open={showDeleteModal}
        onOpenChange={setShowDeleteModal}
        variable={selectedVariable}
        environmentTypes={environmentTypes}
        onDelete={handleDeleteVariable}
        isDeleting={deleteSecret.isPending}
      />

      <BulkImportModal
        open={showBulkImportModal}
        onOpenChange={setShowBulkImportModal}
        environmentTypes={environmentTypes}
        onImport={handleBulkImport}
        isImporting={bulkImportSecrets.isPending}
        isSecret={true}
        defaultEnvironment={selectedEnvironment}
      />

      <VariableHistoryDrawer
        variable={historyVariable}
        kind="secrets"
        isOpen={showHistoryDrawer}
        onOpenChange={setShowHistoryDrawer}
      />
    </>
  );
};

export default ProjectEnvironments;
