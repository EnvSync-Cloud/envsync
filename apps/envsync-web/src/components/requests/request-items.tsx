import { LockedValue, OwnKeyNote } from "@/components/keys/own-key";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Sign } from "@/components/ui/marks";
import { SecretValue } from "@/components/ui/secret-value";
import { Note, Skeleton } from "@/components/ui/states";
import { revealCurrentSecret } from "@/data/recovery.functions";
import type { loadRequestItems } from "@/data/requests.functions";
import type { Project } from "@/data/session.functions";
import { count } from "@/lib/format";
import { type ChangeRequest, viewItems, type ViewedItem } from "@/lib/requests";

type Answer = Awaited<ReturnType<typeof loadRequestItems>>;

type RequestItemsProps = {
  request: ChangeRequest;
  project: Project | undefined;
  /** What was found so far, with what went wrong if it wasn't. */
  answer: { data?: Answer; problem?: string; retry: () => void };
};

/** What would change, or did. */
export function RequestItems({ request, project, answer }: RequestItemsProps) {
  const { data, problem, retry } = answer;
  if (problem) {
    return (
      <Note icon="Warn" tone="warn" action={<Button onClick={retry}>Try again</Button>}>
        The changes couldn't be loaded. {problem}
      </Note>
    );
  }
  if (!data) return <Skeleton rows={3} />;
  const promotion = request.kind === "promotion";
  const items = viewItems(data.items, promotion, data.live);
  const shown = items.filter((item) => !item.same);
  const same = items.length - shown.length;
  const ownKey = !!project && !project.managed;
  return (
    <section>
      <h3>{count(shown.length, "change")}</h3>
      <ul className="diff">
        {shown.map((item) => (
          <li key={`${item.kind}/${item.key}`}>
            <div>
              <Sign of={item.operation} />
              <code title={item.key}>{item.key}</code>
              <small>{item.kind === "secrets" ? "Secret" : "Variable"}</small>
            </div>
            <Values item={item} request={request} ownKey={ownKey} live={data.live?.secrets ?? null} />
          </li>
        ))}
      </ul>
      {same > 0 && (
        <p className="dim">
          {shown.length ? `${count(same, "more variable")} already ` : `${count(same, "variable")} already `}
          {same === 1 ? "has" : "have"} the same value there.
        </p>
      )}
      {ownKey && shown.some((item) => item.kind === "secrets") && <OwnKeyNote />}
    </section>
  );
}

type ValuesProps = {
  item: ViewedItem;
  request: ChangeRequest;
  ownKey: boolean;
  /** The secrets the environment has now, while the request waits. */
  live: string[] | null;
};

function Values({ item, request, ownKey, live }: ValuesProps) {
  const { key, kind, operation, before, after } = item;
  const secret = kind === "secrets";
  const now = live ? "Now" : "Before";
  const was = () => {
    if (!secret) return before !== null && <code className="hdx-mask">{before}</code>;
    if (!live?.includes(key)) return null;
    if (ownKey) return <LockedValue />;
    const where = { projectId: request.projectId, envId: request.envId };
    return <SecretValue name={`${key} now`} wrap load={() => revealCurrentSecret({ data: { ...where, key } })} />;
  };
  const next = () => {
    if (!secret) return <code className="hdx-mask">{after}</code>;
    if (ownKey) return <LockedValue />;
    return (
      <span className="locked-value" title="EnvSync doesn't show the new value of a secret in a request">
        <Icon name="Lock" />
        New value, kept hidden
      </span>
    );
  };
  const old = was();
  return (
    <>
      {old && (
        <p data-was="">
          <span>{now}</span>
          {old}
        </p>
      )}
      {operation !== "DELETE" && (
        <p>
          <span>{operation === "CREATE" ? "New" : "After"}</span>
          {next()}
        </p>
      )}
    </>
  );
}
