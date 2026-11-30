import { useState } from "react";

const diff = [
  { key: "DATABASE_URL", detail: "staging host → production host" },
  { key: "STRIPE_SECRET_KEY", detail: "added" },
  { key: "REDIS_URL", detail: "unchanged" },
];

const history = [
  { when: "now", value: "production host", current: true },
  { when: "yesterday", value: "staging host", current: false },
];

export function SecuritySurface() {
  const [decision, setDecision] = useState<"open" | "applied" | "rejected">("open");
  const [rollback, setRollback] = useState(false);
  const audit =
    decision === "applied"
      ? "audit · cr_9f2a applied to production"
      : decision === "rejected"
        ? "audit · cr_9f2a rejected"
        : "audit · cr_9f2a waiting";

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_0.6fr]">
      <section className="rounded-lg border border-border">
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="font-mono text-[13px] text-foreground">cr_9f2a · billing</h2>
          <span className="text-[12px] text-accent-ink">{decision}</span>
        </header>
        <ul>
          {diff.map((row) => (
            <li key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-border px-4 py-2.5 font-mono text-[12px] last:border-b-0">
              <span className="text-foreground">{row.key}</span>
              <span className={row.detail === "unchanged" ? "text-muted-foreground" : "text-accent-ink"}>{row.detail}</span>
            </li>
          ))}
        </ul>
        <p className="px-4 py-3 font-mono text-[12px] text-muted-foreground">{audit}</p>
      </section>
      <div className="flex flex-col gap-3">
        <button type="button" className="rounded-md bg-primary px-4 py-3 text-left text-[14px] font-medium text-primary-foreground" onClick={() => setDecision("applied")}>
          Apply
        </button>
        <button type="button" className="rounded-md border border-border px-4 py-3 text-left text-[14px] font-medium text-foreground" onClick={() => setDecision("rejected")}>
          Reject
        </button>
      </div>
      <section className="rounded-lg border border-border lg:col-span-2">
        <header className="border-b border-border px-4 py-3">
          <h2 className="text-[15px] font-medium text-foreground">DATABASE_URL</h2>
        </header>
        <ul>
          {history.map((row) => (
            <li key={row.when} className="flex items-center justify-between border-b border-border px-4 py-2.5 font-mono text-[12px] last:border-b-0">
              <span className="text-muted-foreground">{row.when}</span>
              <span className={rollback && !row.current ? "text-accent-ink" : "text-foreground"}>{row.value}</span>
            </li>
          ))}
        </ul>
        <button type="button" className="px-4 py-3 text-left text-[14px] text-foreground underline" onClick={() => setRollback(true)}>
          Roll back to yesterday’s push
        </button>
      </section>
    </div>
  );
}
