import { Button } from "@shell/components/ui/button";
import { Badge, Time } from "@shell/components/ui/marks";
import { Facts, Note, Skeleton } from "@shell/components/ui/states";
import type { Colleague } from "@shell/data/projects.functions";
import { count, DAY, formatMoment, HOUR } from "@shell/lib/format";
import { useLoaded } from "@shell/lib/use-loaded";
import { useShell } from "@shell/lib/use-shell";

import { loadValues } from "../../data/rotation.functions";
import { EnvName, environmentIn } from "../common/env-name";
import { engineName, howOften, isLate, minutesInWords, nextInWords, type Rotation, type Value } from "./rotations";
import type { RotationTools } from "./use-rotations";

type RotationDetailsProps = {
  rotation: Rotation;
  people: Colleague[];
  /** Left out for someone who may only look. */
  tools?: RotationTools;
  /** Names the project too. */
  both?: boolean;
};

export function RotationDetails({ rotation, people, tools, both }: RotationDetailsProps) {
  const { projects } = useShell();
  const { id, projectId, env, engine, schedule, overlap, nextAt } = rotation;
  const environment = environmentIn(projects, projectId, env);
  return (
    <>
      <div className="panel-part">
        {environment?.isProtected ? (
          <Note icon="Warn" tone="bad">
            {environment.name} is protected, so rotation can't write there.
          </Note>
        ) : (
          isLate(rotation) && (
            <Note icon="Warn" tone="bad">
              It was due <Time at={nextAt} />, so the old value is still in use. EnvSync keeps trying. Check that the
              source is up, that the admin user still works, and that a database's host is on Allowed Hosts.
            </Note>
          )
        )}
        <Facts
          facts={[
            ["Environment", <EnvName key="env" projectId={projectId} envId={env} both={both} />],
            ["Made by", engineName(engine)],
            ["How often", howOften(schedule)],
            ["Old value works for", minutesInWords(overlap)],
            ["Next", nextInWords(rotation)],
          ]}
        />
        {tools && rotation.on && (
          <Button icon="Rotate key" busy={tools.busyId === id && "Rotating…"} onClick={() => tools.rotate(rotation)}>
            Rotate now
          </Button>
        )}
      </div>
      <Values rotation={rotation} people={people} />
    </>
  );
}

function timeUntil(at: string) {
  const left = new Date(at).getTime() - Date.now();
  if (left <= HOUR) return count(Math.max(1, Math.ceil(left / 60_000)), "minute");
  return left <= 2 * DAY ? count(Math.ceil(left / HOUR), "hour") : count(Math.ceil(left / DAY), "day");
}

function StateOf({ value: { until, stopped } }: { value: Value }) {
  if (stopped) return <small>Stopped</small>;
  if (!until) return <Badge tone="good">In use</Badge>;
  return new Date(until).getTime() > Date.now() ? <small>Works for {timeUntil(until)} more</small> : <small>Stopping</small>;
}

function Values({ rotation: { id, lastAt }, people }: { rotation: Rotation; people: Colleague[] }) {
  const { data: values, problem } = useLoaded(id, lastAt, () => loadValues({ data: id }));
  const nameOf = (who: string) => people.find((person) => person.id === who)?.name ?? "someone who left";
  return (
    <div className="panel-part">
      <h3>Values</h3>
      {problem && <p className="dim">{problem}</p>}
      {!values && !problem && <Skeleton rows={2} />}
      {values?.map((value) => (
        <div className="mini-row" key={value.id}>
          <span className="two">
            <span title={formatMoment(value.at)}>
              Made <Time at={value.at} />
            </span>
            <small>{value.by ? `By ${nameOf(value.by)}` : "By the schedule"}</small>
          </span>
          <StateOf value={value} />
        </div>
      ))}
      {values && (
        <div className="mini-row">
          <span className="two">
            <span>Your own value</span>
            <small>There before it rotated</small>
          </span>
          {values.length ? <small>Remove it at the source</small> : <Badge tone="good">In use</Badge>}
        </div>
      )}
    </div>
  );
}
