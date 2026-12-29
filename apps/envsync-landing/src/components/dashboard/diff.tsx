import { Peek } from "@/components/dashboard/parts/peek";
import { CODE, SMALL } from "@/components/dashboard/parts/styles";
import type { Change } from "@/content/dashboard";
import { cx } from "@/lib/cx";

export const count = (changes: Change[]) =>
  `${changes.length} ${changes.length === 1 ? "change" : "changes"}`;

const SIGNS = {
  Added: { sign: "+", color: "bg-dash-good-wash text-dash-good" },
  Changed: { sign: "~", color: "bg-dash-warn-wash text-dash-warn" },
  Deleted: { sign: "−", color: "bg-dash-bad-wash text-dash-bad" },
};

const Sign = ({ what }: { what: Change["what"] }) => (
  <span
    role="img"
    aria-label={what}
    className={`inline-grid size-4.5 flex-none place-items-center rounded-mark font-mono text-[13px]/none font-medium ${SIGNS[what].color}`}
  >
    {SIGNS[what].sign}
  </span>
);

function Value({
  label,
  of,
  value,
  old,
}: {
  label: string;
  of: Change;
  value?: string;
  old?: boolean;
}) {
  return (
    <p className="ml-6.5 grid min-h-5.5 grid-cols-[38px_minmax(0,1fr)] items-start gap-2 wrap-anywhere">
      <span className="text-[12px] leading-5 text-dash-soft">{label}</span>
      {of.kind === "Secret" ? (
        <Peek of={`${of.key} ${label.toLowerCase()}`} small />
      ) : (
        <code className={cx(CODE, old && "text-dash-soft")}>{value}</code>
      )}
    </p>
  );
}

export function Diff({ changes, kinds = true }: { changes: Change[]; kinds?: boolean }) {
  return (
    <ul className="overflow-hidden [&>*+*]:border-t [&>*+*]:border-dash-line rounded-control inset-ring inset-ring-dash-line">
      {changes.map((change) => (
        <li key={change.key} className="grid gap-1 p-3">
          <div className="flex min-w-0 items-center gap-2">
            <Sign what={change.what} />
            <code className={`${CODE} truncate font-medium`}>{change.key}</code>
            {kinds && <span className={`${SMALL} ml-auto`}>{change.kind}</span>}
          </div>
          {change.what !== "Added" && <Value label="Now" of={change} value={change.before} old />}
          {change.what !== "Deleted" && (
            <Value
              label={change.what === "Added" ? "New" : "After"}
              of={change}
              value={change.after}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
