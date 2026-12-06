import { Button } from "@/components/ui/button";

import { showDeviceApprove, type SessionDeviceView } from "./device-approval";

function formatWhen(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export function SignedInDeviceRow({
  device,
  deviceApproval,
  pendingAction,
  onApprove,
  onRevoke,
}: {
  device: SessionDeviceView;
  deviceApproval: boolean;
  pendingAction: "approve" | "revoke" | null;
  onApprove: () => void;
  onRevoke: () => void;
}) {
  const approve = showDeviceApprove(device, deviceApproval);
  const busy = pendingAction !== null;

  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h4 className="truncate font-medium text-foreground">{device.label}</h4>
          {device.current && (
            <span className="rounded-md border border-border px-1.5 py-0.5 text-[11px] text-accent-ink">
              This device
            </span>
          )}
          {approve && (
            <span
              className="rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground"
              data-testid="device-waiting"
            >
              Waiting for approval
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          Last used {formatWhen(device.last_used_at)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {approve && (
          <Button
            type="button"
            variant="outline"
            data-testid="approve-device"
            disabled={busy}
            onClick={onApprove}
          >
            {pendingAction === "approve" ? "Approving…" : "Approve"}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          data-testid="revoke-device"
          disabled={busy}
          onClick={onRevoke}
        >
          {pendingAction === "revoke" ? "Signing out…" : "Sign out"}
        </Button>
      </div>
    </div>
  );
}
