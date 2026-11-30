const rows = [
  { who: "Ava", kind: "Member", scope: "Admin · billing" },
  { who: "Noah", kind: "Member", scope: "Developer · billing" },
  { who: "ci-staging", kind: "API key", scope: "pull staging" },
  { who: "OIDC", kind: "SSO", scope: "roles map onto OpenFGA" },
];

export function AccessSurface() {
  return (
    <div>
      <ul className="overflow-hidden rounded-lg border border-border">
        {rows.map((row) => (
          <li key={row.who} className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-b border-border px-4 py-3 last:border-b-0 md:grid-cols-[10rem_8rem_1fr]">
            <span className="text-[14px] text-foreground">{row.who}</span>
            <span className="font-mono text-[12px] text-accent-ink">{row.kind}</span>
            <span className="text-[13px] text-muted-foreground md:text-right">{row.scope}</span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[14px] text-muted-foreground">Noah’s role cannot see production values. That row is not in this list.</p>
    </div>
  );
}
