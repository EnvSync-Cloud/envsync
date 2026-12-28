import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiRequest } from "@/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

export function CliDeviceApprovalCard({
  enabled,
}: {
  enabled: boolean;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (next: boolean) => {
      await apiRequest("/api/org", {
        method: "PATCH",
        body: JSON.stringify({ cli_devices_require_approval: next }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["organization"] });
      toast.success("CLI device approval updated");
    },
    onError: () => {
      toast.error("Could not update CLI device approval");
    },
  });

  return (
    <Card className="bg-card text-card-foreground border-border rounded-xl">
      <CardHeader>
        <CardTitle className="text-foreground">CLI device approval</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">
              New CLI logins stay pending until an organization admin approves the device.
            </p>
          </div>
          <Switch
            checked={enabled}
            disabled={mutation.isPending}
            onCheckedChange={(next) => mutation.mutate(next)}
            data-testid="cli-device-approval-toggle"
            aria-label="Require CLI device approval"
          />
        </div>
      </CardContent>
    </Card>
  );
}
