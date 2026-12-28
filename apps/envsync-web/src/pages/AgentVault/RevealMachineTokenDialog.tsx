import { Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCopy } from "@/hooks/useClipboard";

interface RevealMachineTokenDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  token: string | null;
  mode: "created" | "rotated";
}

export function RevealMachineTokenDialog({
  open,
  onOpenChange,
  token,
  mode,
}: RevealMachineTokenDialogProps) {
  const copy = useCopy();
  const title = mode === "rotated" ? "Machine Token Rotated" : "Machine Identity Created";

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      copy.reset();
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="reveal-machine-token-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Copy this token now. It is shown only once and never stored in plaintext.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="revealed-machine-token">Machine identity token</Label>
          <div className="relative">
            <Textarea
              id="revealed-machine-token"
              data-testid="revealed-machine-token"
              readOnly
              value={token || ""}
              className="hdx-block pr-12 font-mono text-sm"
              rows={3}
            />
            <Button
              size="sm"
              variant="ghost"
              className="absolute right-2 top-2"
              onClick={() => copy.mutate(token || "")}
              aria-label="Copy token"
            >
              <Copy className="size-4" />
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Present it with a device proof from the registered device key; any other device is
            rejected. The token expires within 60 minutes at most.
          </p>
        </div>
        <DialogFooter>
          <Button onClick={() => handleOpenChange(false)} data-testid="reveal-machine-token-done">
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
