import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { HoldButton } from "@/components/ui/hold-button";
import { Icon } from "@/components/ui/icon";
import { SecretValue } from "@/components/ui/secret-value";
import { Note, Skeleton } from "@/components/ui/states";
import type { Version } from "@/data/keys.functions";
import type { Colleague } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { timeAgo, useHydrated } from "@/lib/format";
import type { KeyKind } from "@/lib/keys";
import { projectPath } from "@/lib/nav";
import { useBusy } from "@/lib/use-busy";
import { useAccess, useProject } from "@/lib/use-shell";

import { LockedValue } from "./own-key";
import { useKeyActions } from "./use-key-actions";

const DID = { CREATE: "Created", UPDATE: "Updated", DELETE: "Deleted" };

type KeyVersionsProps = {
  name: string;
  kind: KeyKind;
  env: Environment;
  people: Colleague[];
  versions: Version[] | undefined;
  problem: string | undefined;
  onRetry: () => void;
};

export function KeyVersions(props: KeyVersionsProps) {
  const { name, kind, env, people, versions, problem, onRetry } = props;
  const local = useHydrated();
  const [open, setOpen] = useState<string | null>(null);
  if (problem) {
    return (
      <Note icon="Warn" tone="warn" action={<Button onClick={onRetry}>Try again</Button>}>
        The history couldn't be loaded. {problem}
      </Note>
    );
  }
  if (!versions) return <Skeleton rows={2} />;
  if (!versions.length) return <p className="dim">No changes in {env.name} yet.</p>;
  return (
    <ol className="versions">
      {versions.map((version, index) => {
        const current = index === 0;
        const by = people.find((person) => person.id === version.by)?.name ?? "someone who left";
        return (
          <li key={version.id} data-current={current || undefined}>
            <button
              type="button"
              aria-expanded={open === version.id}
              onClick={() => setOpen(open === version.id ? null : version.id)}
            >
              <i aria-hidden="true" />
              <span>
                <span>{version.message}</span>
                <small suppressHydrationWarning>
                  {DID[version.operation]} by {by}, {timeAgo(version.at, local)}
                </small>
              </span>
              {current ? <small>Current</small> : <Icon name="Down" />}
            </button>
            {open === version.id && (
              <VersionDetail name={name} kind={kind} env={env} version={version} current={current} />
            )}
          </li>
        );
      })}
    </ol>
  );
}

type VersionDetailProps = {
  name: string;
  kind: KeyKind;
  env: Environment;
  version: Version;
  current: boolean;
};

function VersionDetail({ name, kind, env, version, current }: VersionDetailProps) {
  const project = useProject();
  const can = useAccess();
  const navigate = useNavigate();
  const { reveal, rollBack } = useKeyActions();
  const [busy, run] = useBusy();
  if (version.operation === "DELETE") {
    return (
      <div>
        <p className="dim">It was deleted here.</p>
      </div>
    );
  }
  const value = () => {
    if (kind === "variables") return <code className="old hdx-mask">{version.value}</code>;
    if (!project.managed) return <LockedValue />;
    if (current) return <SecretValue name={name} wrap load={() => reveal(env, name)} />;
    // The API opens the value a secret has now, and never one from its past.
    return (
      <span className="locked-value" title="EnvSync doesn't show values from the past">
        <Icon name="Lock" />
        Older value, kept hidden
      </span>
    );
  };
  const request = () =>
    void navigate({
      to: projectPath(project.id, "approvals"),
      search: { create: true, env: env.id, kind, key: name, snapshot: version.id } as never,
    });
  const returns = can.edit && !current;
  return (
    <div>
      {value()}
      {returns && env.isProtected && (
        <Note
          icon="Policy"
          action={can.requests && <Button onClick={request}>Write a request</Button>}
        >
          {env.name} is protected, so EnvSync won't roll it back. Ask for this value in a change request instead.
        </Note>
      )}
      {returns && !env.isProtected && can.recovery && (
        <HoldButton
          label="Hold to roll back"
          busy={busy && "Rolling back…"}
          onConfirm={() => void run(() => rollBack(env, kind, name, version.id))}
        />
      )}
    </div>
  );
}
