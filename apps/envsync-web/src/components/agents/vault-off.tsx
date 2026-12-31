import { useNavigate } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/states";
import { useAccess } from "@/lib/use-shell";

/**
 * Stands in for every tab of Agent Access while the Token Vault behind it is off. Not `switchable` when the
 * whole installation has it off, because Features has no switch for it then.
 */
export function VaultOff({ switchable }: { switchable: boolean }) {
  const { admin } = useAccess();
  const navigate = useNavigate();
  if (!switchable) {
    return (
      <Empty icon="Secret" title="Agent Access is off">
        It is off for this whole installation. The person who runs the server has to turn it on first.
      </Empty>
    );
  }
  return (
    <Empty
      icon="Secret"
      title="Agent Access is off"
      action={admin && <Button onClick={() => navigate({ to: "/settings/features" })}>Open Features</Button>}
    >
      Agents use a reference and never see the value.{" "}
      {admin ? "Turn it on for everyone in the settings." : "Ask an admin or a manager to turn it on."}
    </Empty>
  );
}
