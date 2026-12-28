import { appAccessPath } from "@/lib/app-routes";

export function ProjectSecretsPermission({ appId }: { appId: string }) {
  return (
    <div
      className="flex items-center justify-center min-h-[60vh]"
      data-state="permission"
      data-testid="project-secrets-permission"
    >
      <div className="flex flex-col items-center text-center max-w-md">
        <h3 className="text-lg font-medium text-foreground mb-2">Project access required</h3>
        <p className="text-muted-foreground mb-6">
          You do not have access to this project&apos;s secrets.
        </p>
        <a href={appAccessPath(appId)} className="text-sm font-medium text-foreground underline">
          Project access
        </a>
      </div>
    </div>
  );
}
