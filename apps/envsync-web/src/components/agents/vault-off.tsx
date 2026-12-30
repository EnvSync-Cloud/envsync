import { useNavigate } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/states";
import { useAccess } from "@/lib/use-shell";

/** Groups and references both live in the Token Vault, so neither shows while it is off. */
export function VaultOff() {
  const { admin } = useAccess();
  const navigate = useNavigate();
  return (
    <Empty
      icon="Secret"
      title="Token Vault is off"
      action={admin && <Button onClick={() => navigate({ to: "/settings/features" })}>Open Features</Button>}
    >
      Agents use a reference and never see the value.{" "}
      {admin ? "Turn it on for everyone in the settings." : "Ask an admin or a manager to turn it on."}
    </Empty>
  );
}
