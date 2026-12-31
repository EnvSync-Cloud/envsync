import { Icon } from "@/components/ui/icon";
import { Sign } from "@/components/ui/marks";
import { SecretValue } from "@/components/ui/secret-value";
import { type Place, revealCurrentSecret } from "@/data/recovery.functions";

import type { ChangedKey } from "./changed-keys";

type KeyChangesProps = {
  changes: ChangedKey[];
  place: Place;
  /** The left side is the environment as it runs, and not another snapshot. */
  fromNow: boolean;
  /** Only the project's owner holds the key to its secrets. */
  ownKey: boolean;
};

export function KeyChanges({ changes, place, fromNow, ownKey }: KeyChangesProps) {
  const secret = place.kind === "secrets";
  return (
    <ul className="diff">
      {changes.map(({ key, change, before, after }) => (
        <li key={key}>
          <div>
            <Sign of={change} />
            <code title={key}>{key}</code>
          </div>
          {change !== "CREATE" && (
            <p data-was="">
              <span>{fromNow ? "Now" : "Other"}</span>
              {!secret && <code className="hdx-mask">{before}</code>}
              {secret &&
                (fromNow && !ownKey ? (
                  <SecretValue
                    name={`${key} now`}
                    wrap
                    load={() =>
                      revealCurrentSecret({ data: { projectId: place.projectId, envId: place.envId, key } })
                    }
                  />
                ) : (
                  <Locked ownKey={ownKey} />
                ))}
            </p>
          )}
          {change !== "DELETE" && (
            <p>
              <span>{fromNow ? "After" : "This"}</span>
              {secret ? <Locked ownKey={ownKey} /> : <code className="hdx-mask">{after}</code>}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The API opens the value a secret has now, and never one from its past. */
const Locked = ({ ownKey }: { ownKey: boolean }) => (
  <span
    className="locked-value"
    title={ownKey ? "Only you can open this, with your private key" : "EnvSync doesn't show values from the past"}
  >
    <Icon name="Lock" />
    {ownKey ? "Locked with your key" : "Older value, kept hidden"}
  </span>
);
