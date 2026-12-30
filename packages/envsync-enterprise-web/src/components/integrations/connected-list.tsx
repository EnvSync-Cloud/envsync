import { Button } from "@shell/components/ui/button";
import { Badge } from "@shell/components/ui/marks";
import { Menu } from "@shell/components/ui/menu";
import { useShell } from "@shell/lib/use-shell";

import type { UsedConnection } from "../../data/integrations.functions";
import { ServiceMark } from "./service-mark";
import { serviceName } from "./services";

type ConnectedListProps = {
  connections: UsedConnection[];
  onNewToken: (connection: UsedConnection) => void;
  onSwitch: (connection: UsedConnection) => void;
};

export function ConnectedList({ connections, onNewToken, onSwitch }: ConnectedListProps) {
  const { projects } = useShell();
  const usedBy = (ids: string[]) =>
    projects.filter(({ id }) => ids.includes(id)).map(({ name }) => name).join(", ");
  return (
    <div className="lines">
      {connections.map((connection) => {
        const { id, service, name, state } = connection;
        const users = usedBy(connection.projects);
        return (
          <div key={id}>
            <ServiceMark id={service} name={serviceName(service)} />
            <span className="grow">
              <span className="cut" title={name}>
                {name}
              </span>
              <small>
                {serviceName(service)}, {users ? `used by ${users}` : "not used yet"}
              </small>
            </span>
            {state === "error" ? (
              <>
                <span className="wide-only">
                  <Badge tone="bad">Needs you</Badge>
                </span>
                <Button onClick={() => onNewToken(connection)}>Connect again</Button>
              </>
            ) : (
              <Badge tone={state === "active" ? "good" : "plain"}>{state === "active" ? "On" : "Off"}</Badge>
            )}
            <Menu
              label={`More for ${name}`}
              acts={[
                { label: "Use a new token", icon: "Rotate key", run: () => onNewToken(connection) },
                state === "inactive"
                  ? { label: "Turn on", icon: "Show", run: () => onSwitch(connection) }
                  : { label: "Turn off", icon: "Hide", line: true, run: () => onSwitch(connection) },
              ]}
            />
          </div>
        );
      })}
    </div>
  );
}
