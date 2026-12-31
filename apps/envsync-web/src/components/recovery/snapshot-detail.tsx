import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, TextField } from "@/components/ui/fields";
import { HoldButton } from "@/components/ui/hold-button";
import { Pick } from "@/components/ui/pick";
import { Note, Skeleton } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import type { Colleague } from "@/data/projects.functions";
import { loadChanges, type Place, rollBack, type Snapshot } from "@/data/recovery.functions";
import type { Environment } from "@/data/session.functions";
import { messageOf } from "@/lib/app-error";
import { copy } from "@/lib/copy";
import { count, formatClock, formatDay, formatMoment, useHydrated } from "@/lib/format";
import { projectPath } from "@/lib/nav";
import { useBusy } from "@/lib/use-busy";
import { useAccess, useAct, useProject } from "@/lib/use-shell";

import type { ChangedKey } from "./changed-keys";
import { KeyChanges } from "./key-changes";

type Found = { id: string; changes?: ChangedKey[]; problem?: string };

/** What differs, read again whenever one of the two sides or the environment itself moves on. */
function useChanges(place: Place, snapshot: string, against: string | null, current: string) {
  const { projectId, envId, kind } = place;
  const id = [projectId, envId, kind, snapshot, against, current].join("/");
  const [found, setFound] = useState<Found>({ id: "" });
  const [tries, setTries] = useState(0);
  const same = against === null && snapshot === current;
  useEffect(() => {
    if (same) return;
    let left = false;
    loadChanges({ data: { projectId, envId, kind, snapshot, against } }).then(
      (changes) => !left && setFound({ id, changes }),
      (error) => !left && setFound({ id, problem: messageOf(error) }),
    );
    return () => {
      left = true;
    };
  }, [id, tries]);
  const retry = () => {
    setFound({ id: "" });
    setTries(tries + 1);
  };
  return { ...(found.id === id ? found : { id }), retry };
}

type SnapshotDetailProps = {
  snapshot: Snapshot;
  snapshots: Snapshot[];
  /** The newest snapshot, which holds what the environment runs on. */
  current: Snapshot;
  place: Place;
  env: Environment;
  people: Colleague[];
  ownKey: boolean;
  /** After a rollback, when the snapshot that was open has done its work. */
  onDone: () => void;
};

export function SnapshotDetail(props: SnapshotDetailProps) {
  const { snapshot, snapshots, current, place, env, people, ownKey, onDone } = props;
  const local = useHydrated();
  const [against, setAgainst] = useState("now");
  const other = snapshots.find((one) => one.id === against && one.id !== snapshot.id);
  const { changes, problem, retry } = useChanges(place, snapshot.id, other?.id ?? null, current.id);
  const by = people.find((person) => person.id === snapshot.by);
  const isCurrent = snapshot.id === current.id;
  const others = snapshots.filter((one) => one.id !== snapshot.id && one.id !== current.id);

  const result = () => {
    if (!other && isCurrent) {
      return (
        <Note icon="Sync">
          This is what {env.name} runs on now. Pick an older snapshot to see the difference.
        </Note>
      );
    }
    if (problem) {
      return (
        <Note icon="Warn" tone="warn" action={<Button onClick={retry}>Try again</Button>}>
          The difference couldn't be loaded. {problem}
        </Note>
      );
    }
    if (!changes) return <Skeleton rows={3} />;
    if (!changes.length) {
      return (
        <Note icon="Sync">
          {other
            ? "Both moments hold the same values."
            : `It holds the same values as ${env.name} does now, so there is nothing to put back.`}
        </Note>
      );
    }
    return (
      <>
        <h3>
          {other
            ? `${count(changes.length, "key")} ${changes.length === 1 ? "is" : "are"} different between the two`
            : `Going back changes ${count(changes.length, "key")} in ${env.name}`}
        </h3>
        <KeyChanges changes={changes} place={place} fromNow={!other} ownKey={ownKey} />
        {!other && (
          <GoBack key={snapshot.id} snapshot={snapshot} current={current} place={place} env={env} onDone={onDone} />
        )}
      </>
    );
  };

  return (
    <section className="recovery-detail" aria-live="polite">
      <header>
        <h2>{snapshot.message}</h2>
        <p className="dim">
          {formatDay(snapshot.at, local)} at {formatClock(snapshot.at, local)} by {by?.name ?? "someone who left"}{" "}
          <button
            type="button"
            className="snap-id"
            title="Copy the snapshot ID"
            onClick={() => void copy(snapshot.id, "Snapshot ID")}
          >
            <code>{snapshot.id.slice(0, 8)}</code>
          </button>
        </p>
      </header>
      {snapshots.length > 1 && (
        <Field label="Compare with">
          <Pick
            label="Compare with"
            value={other?.id ?? "now"}
            onPick={setAgainst}
            options={[
              { value: "now", label: `${env.name} now` },
              ...others.map((one) => ({
                value: one.id,
                label: one.message,
                hint: formatMoment(one.at, local),
              })),
            ]}
          />
        </Field>
      )}
      {result()}
    </section>
  );
}

type GoBackProps = Omit<SnapshotDetailProps, "snapshots" | "people" | "ownKey">;

function GoBack({ snapshot, current, place, env, onDone }: GoBackProps) {
  const can = useAccess();
  const act = useAct();
  const project = useProject();
  const navigate = useNavigate();
  const [message, setMessage] = useState("");
  const [busy, run] = useBusy();
  const usual = `Back to “${snapshot.message}”`;

  if (!can.edit) return <p className="dim">You can look, but going back needs a role that can edit.</p>;
  if (env.isProtected) {
    const search = { create: true, env: env.id, kind: place.kind, snapshot: snapshot.id };
    return (
      <Note
        icon="Policy"
        action={
          can.requests && (
            <Button
              onClick={() => navigate({ to: projectPath(project.id, "approvals"), search: search as never })}
            >
              Write a request
            </Button>
          )
        }
      >
        {env.name} is protected, so EnvSync won't roll it back. Write a change request with the values you want,
        and an Org Admin decides.
      </Note>
    );
  }

  const goTo = async (id: string, words: string, undo?: () => void) => {
    const changed = await act(() => rollBack({ data: { ...place, snapshot: id, message: words } }), {
      failed: "Nothing was rolled back",
    });
    if (changed === false) return;
    toast.success(`Rolled back ${place.kind} to the selected snapshot`, {
      description: `${count(changed, "key")} changed in ${env.name}.`,
      action: undo && { label: "Undo", run: undo },
    });
    onDone();
  };
  const confirm = () =>
    run(() => {
      const words = message.trim() || usual;
      return goTo(snapshot.id, words, () => void goTo(current.id, `Undo: ${words}`));
    });

  return (
    <div className="recovery-act">
      <TextField label="Message" value={message} onChange={setMessage} placeholder={usual} />
      <HoldButton
        look="main"
        label={`Hold to roll back ${env.name}`}
        busy={busy && "Rolling back…"}
        onConfirm={() => void confirm()}
      />
    </div>
  );
}
