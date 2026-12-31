import { Pick, Segments } from "@/components/ui/pick";
import type { Environment } from "@/data/session.functions";
import { useHydrated } from "@/lib/format";
import type { KeyKind } from "@/server/keys.server";

const RANGES = ["24h", "7d", "30d", "all", "custom"] as const;
export type RangeName = (typeof RANGES)[number];
const DAYS: Partial<Record<RangeName, number>> = { "24h": 1, "7d": 7, "30d": 30 };

export type RecoverySearch = {
  kind?: KeyKind;
  env?: string;
  snapshot?: string;
  range?: Exclude<RangeName, "all">;
  /** Instants, since the server doesn't know which time zone a day belongs to. */
  from?: string;
  to?: string;
};

export const isRange = (name: unknown): name is RangeName => RANGES.includes(name as RangeName);

export const rangeOf = ({ range, from, to }: RecoverySearch) =>
  range === "custom" ? { from, to } : { days: range && DAYS[range] };

const dayOf = (at: string | undefined, local: boolean) => {
  if (!at) return "";
  if (!local) return at.slice(0, 10);
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const instant = (day: string, clock: string) => (day ? new Date(`${day}T${clock}`).toISOString() : undefined);

type HistoryToolsProps = {
  search: RecoverySearch;
  kind: KeyKind;
  env: Environment;
  environments: Environment[];
  hasSecrets: boolean;
  onChange: (change: RecoverySearch) => void;
};

export function HistoryTools({ search, kind, env, environments, hasSecrets, onChange }: HistoryToolsProps) {
  const local = useHydrated();
  const from = dayOf(search.from, local);
  const to = dayOf(search.to, local);
  return (
    <>
      {hasSecrets && (
        <Segments
          label="Kind"
          value={kind}
          onPick={(next) => onChange({ kind: next })}
          options={[
            { value: "secrets", label: "Secrets" },
            { value: "variables", label: "Variables" },
          ]}
        />
      )}
      <Pick
        label="Environment"
        value={env.id}
        onPick={(id) => onChange({ env: id })}
        options={environments.map((one) => ({
          value: one.id,
          label: one.name,
          color: one.color,
          protected: one.isProtected,
          hint: one.isProtected ? "Protected" : undefined,
        }))}
      />
      <Segments
        label="Time range"
        value={search.range ?? "all"}
        onPick={(range) => onChange({ range: range === "all" ? undefined : range })}
        options={[
          { value: "24h", label: "24h" },
          { value: "7d", label: "7d" },
          { value: "30d", label: "30d" },
          { value: "all", label: "All" },
          { value: "custom", label: "Custom" },
        ]}
      />
      {search.range === "custom" && (
        <span className="dates">
          <input
            type="date"
            className="input"
            aria-label="From"
            value={from}
            max={to || undefined}
            onChange={(event) => onChange({ from: instant(event.target.value, "00:00") })}
          />
          <span className="dim">to</span>
          <input
            type="date"
            className="input"
            aria-label="To"
            value={to}
            min={from || undefined}
            onChange={(event) => onChange({ to: instant(event.target.value, "23:59:59.999") })}
          />
        </span>
      )}
    </>
  );
}
