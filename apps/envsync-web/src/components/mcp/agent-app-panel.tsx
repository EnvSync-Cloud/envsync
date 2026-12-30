import type { ReactNode } from "react";

import { Badge, type Tone } from "@/components/ui/marks";
import { Panel } from "@/components/ui/page";
import { Facts, Note } from "@/components/ui/states";
import type { AgentApp, AgentAppStatus } from "@/data/mcp.functions";

const STATUS: Record<AgentAppStatus, [Tone, string]> = {
  pending: ["warn", "Waiting"],
  approved: ["good", "Approved"],
  revoked: ["bad", "Revoked"],
};

export function AppStatus({ status }: { status: AgentAppStatus }) {
  const [tone, words] = STATUS[status];
  return <Badge tone={tone}>{words}</Badge>;
}

const ALLOWED = [
  "See projects, environments and key names",
  "Ask for a change, which a person approves",
  "Change projects, if the person who connected it allowed that",
];

type Props = { app: AgentApp | undefined; onClose: () => void; actions: ReactNode };

export const AgentAppPanel = ({ app, onClose, actions }: Props) => (
  <Panel
    open={!!app}
    onClose={onClose}
    name={app?.name ?? ""}
    title={<span className="cut">{app?.name}</span>}
  >
    {app && (
      <>
        <div className="panel-part">
          <Facts
            facts={[
              ["Status", <AppStatus status={app.status} />],
              ["How it signed up", app.hasOwnPage ? "With a page about itself" : "By asking EnvSync for an ID"],
              ["Client ID", <code className="wrap">{app.clientId}</code>],
            ]}
          />
          {actions}
        </div>
        <div className="panel-part">
          <h3>What it may do</h3>
          {app.status === "approved" ? (
            ALLOWED.map((line) => (
              <div className="mini-row" key={line}>
                <span>{line}</span>
              </div>
            ))
          ) : (
            <p className="dim">{app.status === "pending" ? "Only check whether it was let in." : "Nothing."}</p>
          )}
        </div>
        <div className="panel-part">
          <Note icon="Policy">
            The name comes from the app itself. EnvSync hasn't checked it, so look at the Client ID before you
            approve.
          </Note>
        </div>
      </>
    )}
  </Panel>
);
