import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, Time } from "@/components/ui/marks";
import { Empty, Section } from "@/components/ui/states";
import type { Call, ProvidersPage } from "@/data/ai-providers.functions";
import { count, formatDay, formatNumber } from "@/lib/format";
import { useShell } from "@/lib/use-shell";

import { daysUpTo, type GroupBy, groupCalls, type UsageRow } from "./usage-groups";
import { dollars, reasonOf } from "./words";

const FIRST_COLUMN: Record<GroupBy, string> = { model: "Model", day: "Day", who: "Caller", project: "Project" };
/** The API counts in UTC days. */
const dayName = (day: string) => formatDay(day, false);

type Props = { page: ProvidersPage; by: GroupBy; length: number };

export function Usage({ page, by, length }: Props) {
  const { calls, policies, more } = page;
  const { projects } = useShell();
  const days = daysUpTo(Date.now(), length, page.days);
  const first = days[0]?.day ?? "";
  const rows: UsageRow[] =
    by === "day"
      ? days.filter((one) => one.calls).map(({ day, ...counts }) => ({ id: day, ...counts })).reverse()
      : groupCalls(calls, by, first);
  if (!calls.length) {
    return (
      <Empty sketch="log" title="No calls yet">
        Calls, tokens and cost show here by model, agent and project once a provider is in use.
      </Empty>
    );
  }

  const cost = days.reduce((sum, one) => sum + one.cost, 0);
  const total = days.reduce((sum, one) => sum + one.calls, 0);
  const costs = days.map((one) => one.cost);
  const top = Math.max(...costs, 0.01);
  const shared = rows.reduce((sum, row) => sum + row.cost, 0);
  // The API lists the latest calls only, so a busy organization's groups can start later than its days.
  const oldest = calls.at(-1)?.at ?? "";
  const partial = more && by !== "day" && oldest.slice(0, 10) > first;

  const nameOf = ({ id }: UsageRow) => {
    if (by === "day") return dayName(id);
    if (by !== "project") return id;
    return id ? (projects.find((one) => one.id === id)?.name ?? "A deleted project") : "No project";
  };
  const columns: GridColumn<UsageRow>[] = [
    {
      id: "name",
      label: FIRST_COLUMN[by],
      width: "minmax(140px, 1.3fr)",
      phone: "title",
      cell: (row) => <span className="cut">{nameOf(row)}</span>,
    },
    {
      id: "calls",
      label: "Calls",
      width: "80px",
      align: "end",
      sort: (a, b) => a.calls - b.calls,
      cell: (row) => <span className="num dim">{formatNumber(row.calls)}</span>,
    },
    {
      id: "tokens",
      label: "Tokens",
      width: "110px",
      align: "end",
      sort: (a, b) => a.tokens - b.tokens,
      cell: (row) => <span className="num dim">{formatNumber(row.tokens)}</span>,
    },
    {
      id: "share",
      label: "Share",
      width: "minmax(80px, 0.6fr)",
      phone: "meta",
      cell: (row) => (
        <i className="meter">
          <i style={{ width: `${shared ? (row.cost / shared) * 100 : 0}%` }} />
        </i>
      ),
    },
    {
      id: "cost",
      label: "Cost",
      width: "90px",
      align: "end",
      phone: "side",
      sort: (a, b) => a.cost - b.cost,
      cell: (row) => <span className="num">{dollars(row.cost)}</span>,
    },
  ];

  return (
    <div className="column" data-wide>
      <section className="card usage" aria-label="Spending by day">
        <div className="usage-top">
          <span className="two">
            <b className="big-num">{dollars(cost)}</b>
            <small>
              {count(total, "call")} in {length} days. This is an estimate, not a bill.
            </small>
          </span>
          <small className="dim">
            {policies.some((one) => one.on && one.keepsPrompts)
              ? "A policy keeps some prompts for a while. Everything else is only counted."
              : "What people wrote in code and what models answered isn't kept."}
          </small>
        </div>
        <div
          className="bars"
          role="img"
          aria-label={`Spending each day, from ${dollars(Math.min(...costs))} to ${dollars(Math.max(...costs))}`}
        >
          {days.map((one, index) => (
            <div key={one.day} title={`${dayName(one.day)}: ${dollars(one.cost)}, ${count(one.calls, "call")}`}>
              <i style={{ height: `${Math.max(2, (one.cost / top) * 100)}%` }} />
              <small>{index % (length > 7 ? 3 : 1) === 0 && dayName(one.day)}</small>
            </div>
          ))}
        </div>
      </section>
      {partial && <p className="dim">The list below counts the latest {formatNumber(calls.length)} calls.</p>}
      <div className="lines table">
        <Grid label="Usage" rows={rows} id={(row) => row.id} nameOf={nameOf} columns={columns} />
      </div>
      <Section title="Latest calls">
        <div className="lines table">
          <LatestCalls page={page} />
        </div>
      </Section>
    </div>
  );
}

const SHOWN = 20;

function LatestCalls({ page }: { page: ProvidersPage }) {
  // A call loses its provider when that one is deleted.
  const modelOf = ({ model, provider }: Call) =>
    [model, page.providers.find(({ id }) => id === provider)?.name].filter(Boolean).join(", ");
  const columns: GridColumn<Call>[] = [
    {
      id: "who",
      label: "Who",
      width: "minmax(140px, 1fr)",
      phone: "title",
      cell: ({ who }) => <span className="cut">{who}</span>,
    },
    {
      id: "model",
      label: "Model",
      width: "minmax(140px, 1fr)",
      phone: "meta",
      cell: (call) => (
        <span className="cut dim" title={modelOf(call)}>
          {modelOf(call)}
        </span>
      ),
    },
    {
      id: "tokens",
      label: "Tokens in and out",
      width: "130px",
      cell: ({ tokensIn, tokensOut }) => (
        <span className="num dim">
          {tokensIn + tokensOut ? `${formatNumber(tokensIn)} and ${formatNumber(tokensOut)}` : "None"}
        </span>
      ),
    },
    {
      id: "cost",
      label: "Cost",
      width: "70px",
      align: "end",
      cell: ({ cost, status }) => <span className="num dim">{status === "denied" ? "" : dollars(cost)}</span>,
    },
    {
      id: "at",
      label: "When",
      width: "90px",
      cell: ({ at }) => (
        <span className="dim">
          <Time at={at} />
        </span>
      ),
    },
    {
      id: "answer",
      label: "Answer",
      width: "minmax(110px, 1fr)",
      phone: "side",
      cell: ({ status, reason }) =>
        status === "ok" ? <Badge tone="good">Allowed</Badge> : <Badge tone="bad">{reasonOf(reason)}</Badge>,
    },
  ];
  return (
    <Grid
      label="Latest calls"
      rows={page.calls.slice(0, SHOWN)}
      id={({ id }) => id}
      nameOf={({ who }) => who}
      columns={columns}
    />
  );
}
