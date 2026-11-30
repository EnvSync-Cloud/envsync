const envs = [
  {
    name: "dev",
    state: "open",
    rows: [
      ["DATABASE_URL", "local"],
      ["STRIPE_SECRET_KEY", "test"],
    ],
  },
  {
    name: "staging",
    state: "open",
    rows: [
      ["DATABASE_URL", "staging host"],
      ["STRIPE_SECRET_KEY", "test"],
      ["REDIS_URL", "staging"],
    ],
  },
  {
    name: "production",
    state: "protected",
    rows: [
      ["DATABASE_URL", "waiting on cr_9f2a"],
      ["STRIPE_SECRET_KEY", "waiting on cr_9f2a"],
    ],
  },
] as const;

export function SecretsSurface() {
  return (
    <div>
      <p className="font-mono text-[12px] uppercase tracking-[0.08em] text-muted-foreground">billing</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {envs.map((env) => (
          <section key={env.name} className="rounded-lg border border-border">
            <header className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2 className="font-mono text-[13px] text-foreground">{env.name}</h2>
              <span className={env.state === "protected" ? "text-[12px] text-accent-ink" : "text-[12px] text-muted-foreground"}>
                {env.state}
              </span>
            </header>
            <ul>
              {env.rows.map(([key, value]) => (
                <li key={key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-border px-4 py-2.5 font-mono text-[12px] last:border-b-0">
                  <span className="text-foreground">{key}</span>
                  <span className={env.state === "protected" ? "text-accent-ink" : "text-muted-foreground"}>{value}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="mt-4 font-mono text-[13px] text-muted-foreground">
        <span className="text-accent-ink">$ envsync pull --env staging</span> writes the staging column. Production stays on the change request.
      </p>
    </div>
  );
}
