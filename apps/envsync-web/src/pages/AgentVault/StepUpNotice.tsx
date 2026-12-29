import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/api";
import { orgAgentAccessPath } from "@/lib/app-routes";

import { openStepUpAuthorizeUrl, planStepUpNavigation } from "./step-up";

export function StepUpNotice({
  authorizeUrl,
  returnPath = orgAgentAccessPath(),
}: {
  authorizeUrl: string;
  returnPath?: string;
}) {
  const beginStepUp = api.agentVault.beginMachineVaultStepUp();
  const [pending, setPending] = useState(false);

  const start = async () => {
    if (pending) return;
    setPending(true);
    try {
      const started = await beginStepUp.mutateAsync({ return_path: returnPath });
      openStepUpAuthorizeUrl({
        authorizeUrl: started.authorize_url,
        assign: (href) => window.location.assign(href),
      });
    } catch {
      try {
        planStepUpNavigation(authorizeUrl);
        openStepUpAuthorizeUrl({
          authorizeUrl,
          assign: (href) => window.location.assign(href),
        });
      } catch {
        toast.error("Step-up could not be started.");
        setPending(false);
      }
    }
  };

  return (
    <div
      className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
      data-testid="step-up-notice"
    >
      <p className="font-medium">Step-up authentication required</p>
      <p className="mt-1 text-amber-800">
        This operation needs you to confirm your session. Elevation lasts 5 minutes.
      </p>
      <button
        type="button"
        data-testid="step-up-relogin"
        className="mt-2 inline-flex items-center gap-1 font-medium underline disabled:opacity-60"
        onClick={() => {
          void start();
        }}
        disabled={pending || beginStepUp.isPending}
      >
        Re-authenticate
      </button>
    </div>
  );
}
