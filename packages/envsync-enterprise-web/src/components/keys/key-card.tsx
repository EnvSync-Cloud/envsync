import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "@shell/components/ui/button";
import type { Question } from "@shell/components/ui/dialog";
import { Icon } from "@shell/components/ui/icon";
import { Badge, Time } from "@shell/components/ui/marks";
import { Facts, Note } from "@shell/components/ui/states";
import { formatDay } from "@shell/lib/format";
import { useBusy } from "@shell/lib/use-busy";
import { useAct, useConfig } from "@shell/lib/use-shell";

import { type Keys, runKeyAction, stopKeySetup } from "../../data/key-management.functions";
import { EditKeyForm, OwnKeyForm } from "./key-forms";
import { keyOwner, type KeyStage } from "./key-setup";

const BADGES = {
  pointed: <Badge tone="warn">Setting up</Badge>,
  checked: <Badge tone="warn">Setting up</Badge>,
  "in-use": <Badge tone="good">In use</Badge>,
  broken: <Badge tone="bad">Not working</Badge>,
};

function summary({ stage, since }: Keys) {
  if (stage === "broken") return "EnvSync can't use this key, so nothing locked with it opens.";
  if (stage !== "in-use") return "Not in use yet. The old key still works.";
  return since ? `Since ${formatDay(since)}` : "It locks every project";
}

type Props = { keys: Keys; ask: (question: Question) => void };

export function KeyCard({ keys, ask }: Props) {
  const { source, stage, ref, region, version, checkedAt, problem, job } = keys;
  const own = source !== "managed";
  const running = !!job?.running;
  useReloadWhile(running);
  return (
    <div className="card">
      <div className="key-now">
        <span className="key-disc">
          <Icon name={own ? "Cloud" : "Lock"} />
        </span>
        <span className="two">
          <b>{keyOwner(source)}</b>
          <small>{summary(keys)}</small>
        </span>
        {BADGES[stage]}
      </div>
      <Facts
        facts={[
          ...(ref ? ([["Key", <code>{ref}</code>]] as [string, ReactNode][]) : []),
          ...(region ? ([["Region", region]] as [string, ReactNode][]) : []),
          ["Version", String(version)],
          ...(own ? [checkedFact(checkedAt, stage)] : []),
        ]}
      />
      {stage === "broken" && problem && (
        <Note icon="Warn" tone="bad">
          {problem}
        </Note>
      )}
      {job?.problem && !running && (
        <Note icon="Warn" tone="warn">
          Locking the projects again didn't finish. {job.problem}
        </Note>
      )}
      {running && (
        <div className="job" role="status">
          <span>Locking projects again</span>
          <small className="dim">Everything keeps working while this runs.</small>
        </div>
      )}
      {(stage === "pointed" || stage === "checked") && <Steps done={stage === "pointed" ? 1 : 2} />}
      <Actions keys={keys} ask={ask} disabled={running} />
    </div>
  );
}

function useReloadWhile(running: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void router.invalidate(), 3000);
    return () => clearInterval(timer);
  }, [running, router]);
}

const checkedFact = (at: string | null, stage: KeyStage): [string, ReactNode] => [
  "Last checked",
  <>
    <Time at={stage === "pointed" ? null : at} />
    {stage === "in-use" && <CheckNow />}
  </>,
];

function CheckNow() {
  const act = useAct();
  const [busy, run] = useBusy();
  const check = () => run(() => act(() => runKeyAction({ data: "check" }), { done: "EnvSync can use the key" }));
  return (
    <Button look="ghost" busy={busy && "Checking…"} onClick={check}>
      Check now
    </Button>
  );
}

const STEPS = ["Point EnvSync at your key", "Check that EnvSync may use it", "Lock every project with it"];

const Steps = ({ done }: { done: number }) => (
  <ol className="key-steps">
    {STEPS.map((step, index) => (
      <li
        key={step}
        data-done={index < done || undefined}
        data-now={index === done || undefined}
        aria-current={index === done ? "step" : undefined}
      >
        <i>{index < done ? <Icon name="Check" /> : index + 1}</i>
        {step}
      </li>
    ))}
  </ol>
);

function Actions({ keys, ask, disabled }: Props & { disabled: boolean }) {
  const { hosted } = useConfig();
  const [pointing, setPointing] = useState(false);
  const [editing, setEditing] = useState(false);
  if (keys.stage === "pointed" || keys.stage === "checked") {
    return <SetupActions checked={keys.stage === "checked"} />;
  }
  if (keys.source === "managed") {
    // Keys in someone's own cloud work on the hosted EnvSync only.
    if (!hosted) return null;
    return (
      <div className="card-foot">
        <Button look="main" disabled={disabled} onClick={() => setPointing(true)}>
          Use your own key
        </Button>
        <OwnKeyForm open={pointing} onClose={() => setPointing(false)} />
      </div>
    );
  }
  return (
    <div className="card-foot">
      {keys.stage === "in-use" && (
        <>
          <RotateButton ask={ask} disabled={disabled} />
          <Button icon="Edit" disabled={disabled} onClick={() => setEditing(true)}>
            Edit
          </Button>
        </>
      )}
      <HandBackButton ask={ask} disabled={disabled} />
      <EditKeyForm open={editing} onClose={() => setEditing(false)} keys={keys} />
    </div>
  );
}

function SetupActions({ checked }: { checked: boolean }) {
  const act = useAct();
  const [busy, run] = useBusy();
  const next = () =>
    run(() =>
      checked
        ? act(() => runKeyAction({ data: "use" }), { done: "Locking every project with your key" })
        : act(() => runKeyAction({ data: "check" }), {
            done: "EnvSync can use your key",
            failed: "EnvSync can't use this key",
          }),
    );
  return (
    <div className="card-foot">
      <Button
        look="ghost"
        disabled={busy}
        onClick={() => run(() => act(() => stopKeySetup(), { done: "The old key stays" }))}
      >
        Stop
      </Button>
      <Button look="main" busy={busy && "Working…"} onClick={next}>
        {checked ? "Start using it" : "Check it"}
      </Button>
    </div>
  );
}

type ActionProps = Pick<Props, "ask"> & { disabled: boolean };

function RotateButton({ ask, disabled }: ActionProps) {
  const act = useAct();
  const rotate = () =>
    ask({
      title: "Rotate the organization key?",
      body: "Your cloud locks it again with the newest version of your key there. Nothing goes offline and no value changes.",
      action: "Rotate",
      calm: true,
      run: () => act(() => runKeyAction({ data: "rotate" }), { done: "The organization key is locked again" }),
    });
  return (
    <Button icon="Rotate key" disabled={disabled} onClick={rotate}>
      Rotate
    </Button>
  );
}

function HandBackButton({ ask, disabled }: ActionProps) {
  const act = useAct();
  const handBack = () =>
    ask({
      title: "Hand the key back to EnvSync?",
      body: "Every project is locked again with a key EnvSync looks after. Do this before you delete your own key, or nobody can open anything.",
      action: "Hand it back",
      run: () =>
        act(() => runKeyAction({ data: "handBack" }), { done: "Locking every project with EnvSync's key" }),
    });
  return (
    <Button disabled={disabled} onClick={handBack}>
      Hand back to EnvSync
    </Button>
  );
}
