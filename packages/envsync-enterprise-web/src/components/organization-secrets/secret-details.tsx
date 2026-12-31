import { Button } from "@shell/components/ui/button";
import { Badge, Time } from "@shell/components/ui/marks";
import { Facts } from "@shell/components/ui/states";
import type { Colleague } from "@shell/data/projects.functions";

import type { OrganizationSecret } from "../../data/organization-secrets.functions";
import { whatChanged } from "./history";

type SecretDetailsProps = {
  secret: OrganizationSecret;
  people: Colleague[];
  onEdit: () => void;
  onGoBack: (version: number) => void;
};

/** One organization secret, for the panel beside the list. Its value can't be read back. */
export function SecretDetails({ secret, people, onEdit, onGoBack }: SecretDetailsProps) {
  const { note, usedBy, edits, version, addedAt } = secret;
  const nameOf = (id: string | null) => people.find((person) => person.id === id)?.name ?? "Someone who left";
  const oldest = edits.at(-1)?.revision ?? version;
  return (
    <>
      <div className="panel-part">
        <Facts
          facts={[
            ["Note", note || <span className="dim">None</span>],
            ["Value", "Saved. Nobody can read it back."],
            ["Used by", usedBy.join(", ") || <span className="dim">No connected service</span>],
          ]}
        />
        <Button icon="Edit" onClick={onEdit}>
          Edit
        </Button>
      </div>
      <div className="panel-part">
        <h3>History</h3>
        {edits.map((edit) => (
          <div className="mini-row" key={edit.id}>
            <span className="two">
              <span>{whatChanged(edit)}</span>
              <small>
                {nameOf(edit.actor)}, <Time at={edit.time} />
              </small>
            </span>
            <Version of={edit.revision} now={version} onGoBack={onGoBack} />
          </div>
        ))}
        {/* The API keeps the newest 100 changes, so the start can be out of reach. */}
        {(oldest === 2 || !edits.length) && (
          <div className="mini-row">
            <span className="two">
              <span>Added</span>
              <small>
                <Time at={addedAt} />
              </small>
            </span>
            <Version of={1} now={version} onGoBack={onGoBack} />
          </div>
        )}
      </div>
    </>
  );
}

function Version({ of, now, onGoBack }: { of: number; now: number; onGoBack: (version: number) => void }) {
  if (of === now) return <Badge tone="good">Now</Badge>;
  return (
    <Button look="ghost" onClick={() => onGoBack(of)}>
      Go back
    </Button>
  );
}
