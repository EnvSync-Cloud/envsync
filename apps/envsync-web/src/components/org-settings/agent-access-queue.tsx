import { Link } from "react-router-dom";

import { orgAgentAccessPath } from "@/lib/app-routes";

export type AgentAccessItem = {
  id: string;
  client_id: string;
  client_name: string;
  approval_status: string;
  kind: "agent_access";
};

function statusLabel(status: string) {
  if (status === "pending") return "Pending";
  if (status === "approved") return "Approved";
  if (status === "revoked") return "Revoked";
  return status;
}

export function AgentAccessSettingsLink() {
  return (
    <Link
      to={orgAgentAccessPath()}
      data-testid="agent-access-settings-link"
      className="mt-3 block text-sm text-accent-ink"
    >
      Agent access
    </Link>
  );
}

export function AgentAccessQueue({
  items,
  registration,
  onToggle,
  onApprove,
}: {
  items: AgentAccessItem[];
  registration: "off" | "on";
  onToggle?: (enabled: boolean) => void;
  onApprove?: (id: string) => void;
}) {
  return (
    <section data-testid="agent-access-queue" data-kind="agent_access">
      <button
        type="button"
        data-testid="agent-dcr-registration"
        data-state={registration}
        onClick={() => onToggle?.(registration !== "on")}
      >
        Agent DCR registration
      </button>
      <ul>
        {items.map((item) => (
          <li key={item.id} data-kind="agent_access" data-client-id={item.client_id}>
            <span>{item.client_name}</span>
            <span>{item.client_id}</span>
            <span>{statusLabel(item.approval_status)}</span>
            {item.approval_status === "pending" ? (
              <button type="button" data-testid={`approve-agent-${item.id}`} onClick={() => onApprove?.(item.id)}>
                Approve
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
