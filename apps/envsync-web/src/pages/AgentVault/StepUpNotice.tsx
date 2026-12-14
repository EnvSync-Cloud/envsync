import { ExternalLink } from "lucide-react";

export function StepUpNotice({ authorizeUrl }: { authorizeUrl: string }) {
  return (
    <div
      className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
      data-testid="step-up-notice"
    >
      <p className="font-medium">Step-up authentication required</p>
      <p className="mt-1 text-amber-800">
        This operation needs an Atrium re-login. Nothing is granted locally.
      </p>
      <a
        href={authorizeUrl}
        target="_blank"
        rel="noreferrer"
        className="mt-2 inline-flex items-center gap-1 font-medium underline"
      >
        Re-login at Atrium <ExternalLink className="size-3.5" />
      </a>
    </div>
  );
}
