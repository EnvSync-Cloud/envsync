import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { TextArea } from "@/components/ui/fields";
import { Icon } from "@/components/ui/icon";
import { Avatar, EnvMark, Status, Time } from "@/components/ui/marks";
import { useForm } from "@/components/ui/quick-form";
import { Note } from "@/components/ui/states";
import type { Colleague } from "@/data/projects.functions";
import { loadRequestItems } from "@/data/requests.functions";
import type { Environment } from "@/data/session.functions";
import { count } from "@/lib/format";
import { useHotkey } from "@/lib/hotkeys";
import { projectPath } from "@/lib/nav";
import { type ChangeRequest, viewItems } from "@/lib/requests";
import { useBusy } from "@/lib/use-busy";
import { useLoaded } from "@/lib/use-loaded";
import { useAccess, useShell } from "@/lib/use-shell";

import { RequestItems } from "./request-items";
import { useRequestActions } from "./use-request-actions";

const DECIDED = { approved: "Approved", cancelled: "Cancelled", failed: "Failed", applying: "Applying" };

const EnvName = ({ env }: { env: Environment }) => (
  <>
    <EnvMark color={env.color} closed={env.isProtected} />
    {env.name}
  </>
);

type RequestDetailProps = {
  request: ChangeRequest;
  people: Colleague[];
  inProject: boolean;
  /** Before a decision, so the request stays open when it leaves the list. */
  onAct: () => void;
};

export function RequestDetail({ request, people, inProject, onAct }: RequestDetailProps) {
  const { me, projects } = useShell();
  const can = useAccess();
  const navigate = useNavigate();
  const actions = useRequestActions();
  const [deciding, decide] = useBusy();
  const [cancelling, cancel] = useBusy();
  const [rejecting, setRejecting] = useState(false);
  const { form, set, tried, setTried } = useForm(rejecting, () => ({ reason: "" }));
  const answer = useLoaded(request.id, request, () => loadRequestItems({ data: request.id }));

  const { status } = request;
  const project = projects.find((one) => one.id === request.projectId);
  const env = project?.environments.find((one) => one.id === request.envId);
  const from = project?.environments.find((one) => one.id === request.fromId);
  const nameOf = (id: string | null) => people.find((person) => person.id === id)?.name;
  const author = people.find((person) => person.id === request.by);
  const pending = status === "pending";
  const mine = request.by === me.id;
  const place = env?.name ?? "the environment";

  const items = answer.data && viewItems(answer.data.items, request.kind === "promotion", answer.data.live);
  const drifted = pending ? (items ?? []).filter((item) => item.drifted) : [];
  const approve = () =>
    decide(() => {
      onAct();
      const total = items ? items.filter((item) => !item.same).length : request.changes;
      return actions.approve(request.id, total ? `${count(total, "change")} applied to ${place}.` : "");
    });
  const reject = async () => {
    setTried(true);
    if (!form.reason.trim()) return false;
    onAct();
    return actions.reject(request.id, form.reason);
  };
  const decides = pending && can.admin;
  useHotkey("a", () => decides && void approve());
  useHotkey("r", () => decides && setRejecting(true));

  return (
    <article className="request" aria-label={request.title}>
      <header>
        <Status status={status} label />
        <h2>{request.title}</h2>
        <p className="request-by">
          <Avatar name={author?.name} picture={author?.picture} size="small" />
          <span>
            {author?.name ?? "Someone who left"} asked <Time at={request.at} />
          </span>
        </p>
        <p className="request-to">
          {!inProject && project && (
            <>
              <button
                type="button"
                className="link"
                onClick={() =>
                  void navigate({
                    to: projectPath(project.id, "approvals"),
                    search: { request: request.id } as never,
                  })
                }
              >
                {project.name}
              </button>
              <Icon name="Next" />
            </>
          )}
          {from && (
            <>
              <EnvName env={from} />
              <Icon name="Forward" />
            </>
          )}
          {env ? <EnvName env={env} /> : "An environment that was deleted"}
        </p>
      </header>
      {request.message && <p className="request-text">{request.message}</p>}
      {status === "rejected" && request.reason && (
        <Note tone="bad" icon="Denied">
          <b>{nameOf(request.decidedBy) ?? "Someone who left"} rejected this.</b> {request.reason}
        </Note>
      )}
      {status === "failed" && (
        <Note
          tone="bad"
          icon="Warn"
          action={
            can.admin && (
              <Button busy={deciding && "Applying…"} icon="Sync" onClick={approve}>
                Retry apply
              </Button>
            )
          }
        >
          It was approved but couldn't be applied. Keys are written one after another, so some of them may already
          be in {place}. Check it before you try again.
        </Note>
      )}
      {drifted.length > 0 && (
        <Note tone="warn" icon="Drift">
          {drifted
            .slice(0, 3)
            .map((item) => item.key)
            .join(", ")}
          {drifted.length > 3 && ` and ${drifted.length - 3} more`} changed in {place} after this was opened.
          Approving replaces what is there now.
        </Note>
      )}
      {request.kind === "certificate" ? (
        <p className="dim">This asks for a new certificate. No key changes.</p>
      ) : (
        <RequestItems request={request} project={project} answer={answer} />
      )}
      {request.decidedBy && !pending && status !== "rejected" && (
        <p className="dim">
          {DECIDED[status]} by {nameOf(request.decidedBy) ?? "someone who left"}, <Time at={request.decidedAt} />
        </p>
      )}
      {(pending || status === "applying") && (
        <footer>
          {can.admin ? (
            <>
              <Button
                look="main"
                icon="Approved"
                keys="a"
                busy={(deciding || status === "applying") && "Applying…"}
                onClick={approve}
              >
                Approve
              </Button>
              <Button icon="Denied" keys="r" disabled={!pending || deciding} onClick={() => setRejecting(true)}>
                Reject
              </Button>
            </>
          ) : (
            <p className="dim">
              {mine ? "Waiting for an Org Admin to decide." : "Only an Org Admin can decide on this."}
            </p>
          )}
          {mine && pending && (
            <Button
              look="ghost"
              busy={cancelling && "Cancelling…"}
              onClick={() =>
                cancel(() => {
                  onAct();
                  return actions.cancel(request.id);
                })
              }
            >
              Cancel request
            </Button>
          )}
        </footer>
      )}
      <FormDialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title="Reject this request?"
        note={`${author?.name ?? "The person who asked"} sees your reason. ${env?.name ?? "The environment"} stays as it is.`}
        submit="Reject"
        onSubmit={reject}
      >
        <TextArea
          label="Reason"
          autoFocus
          value={form.reason}
          onChange={(reason) => set({ reason })}
          error={tried && !form.reason.trim() && "Rejection reason is required."}
          placeholder="What should they do instead?"
        />
      </FormDialog>
    </article>
  );
}
