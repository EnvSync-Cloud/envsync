import { Link } from "react-router-dom";

const controls = [
  {
    title: "Encryption",
    body: "Secrets are encrypted at rest with miniKMS. Managed member private keys are wrapped. The API and miniKMS listen over TLS.",
  },
  {
    title: "Access",
    body: "Human login uses Atrium. Hosted human sessions are DPoP-bound. Product routes check OpenFGA. An organization is created through one endpoint.",
  },
  {
    title: "Change and audit",
    body: "Protected environments use change requests. The audit log is hash-chained.",
  },
  {
    title: "Vulnerability handling",
    body: "Pull requests run CodeQL and dependency scanning. Report a vulnerability to security@envsync.cloud.",
  },
];

export function TrustPage() {
  return (
    <main className="pt-16">
      <section className="border-b border-border bg-background">
        <div className="mx-auto max-w-[1280px] px-4 py-16 text-left sm:px-8 md:py-24">
          <p className="font-mono text-mono-label uppercase text-accent-ink">Trust</p>
          <h1 className="mt-4 max-w-3xl text-h1 font-medium text-balance text-foreground">
            EnvSync does not hold a SOC 2, ISO 27001, or similar certificate.
          </h1>
          <p className="mt-6 max-w-2xl text-lead text-muted-foreground">
            This page lists controls that the hosted product runs today. It is not an attestation.
          </p>
        </div>
      </section>

      <section className="border-b border-border">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-8">
          <ul className="divide-y divide-border border-y border-border">
            {controls.map((item) => (
              <li key={item.title} className="grid gap-3 py-8 md:grid-cols-[16rem_1fr] md:gap-12">
                <h2 className="text-h3 font-medium text-foreground">{item.title}</h2>
                <p className="max-w-2xl text-lead text-muted-foreground">{item.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-8">
          <h2 className="text-h3 font-medium text-foreground">What we do not claim</h2>
          <ul className="mt-6 max-w-2xl list-disc space-y-3 pl-5 text-lead text-muted-foreground">
            <li>No completed penetration-test report is published.</li>
            <li>No signed SOC report exists.</li>
            <li>Not every backup has been rehearsed. The production miniKMS database does not yet have an encrypted dump.</li>
          </ul>
          <p className="mt-8 text-sm text-muted-foreground">
            Product workflow, including change requests and rotation, is on{" "}
            <Link to="/product/security" className="text-foreground underline">
              Security & operations
            </Link>
            . Report a vulnerability to{" "}
            <a className="text-foreground underline" href="mailto:security@envsync.cloud">
              security@envsync.cloud
            </a>
            .
          </p>
        </div>
      </section>
    </main>
  );
}
