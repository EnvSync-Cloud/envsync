const states = [
  { where: "At rest", detail: "envelope" },
  { where: "Member key", detail: "wrapped" },
  { where: "On the wire", detail: "TLS" },
];

export function EncryptionSurface() {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <p className="border-b border-border px-4 py-3 font-mono text-[13px] text-foreground">DATABASE_URL</p>
      <ul>
        {states.map((state) => (
          <li key={state.where} className="grid grid-cols-2 border-b border-border px-4 py-3 last:border-b-0">
            <span className="text-[14px] text-muted-foreground">{state.where}</span>
            <span className="text-right font-mono text-[13px] text-accent-ink">{state.detail}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
