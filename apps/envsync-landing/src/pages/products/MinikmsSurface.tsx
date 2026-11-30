const steps = [
  { label: "In", body: "DATABASE_URL" },
  { label: "Envelope", body: "sealed for billing" },
  { label: "Out", body: "decrypt needs the org session" },
];

export function MinikmsSurface() {
  return (
    <ol className="grid gap-4 md:grid-cols-3">
      {steps.map((step, index) => (
        <li key={step.label} className="rounded-lg border border-border p-5">
          <p className="font-mono text-[12px] text-muted-foreground">0{index + 1} {step.label}</p>
          <p className="mt-3 font-mono text-[14px] text-foreground">{step.body}</p>
        </li>
      ))}
    </ol>
  );
}
