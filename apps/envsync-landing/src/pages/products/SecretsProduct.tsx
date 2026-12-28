import { useState } from "react";
import { Flow, ProductPage, Stage } from "@/pages/products/ProductPage";

const tabs = {
  pull: {
    file: "$ envsync pull --env staging",
    railTitle: "Staging lands in .env",
    railBody: "DATABASE_URL, STRIPE_SECRET_KEY, and REDIS_URL are written on the laptop. Production is not in this command.",
    rows: [
      ["DATABASE_URL", "written"],
      ["STRIPE_SECRET_KEY", "written"],
      ["REDIS_URL", "written"],
    ],
  },
  push: {
    file: "$ envsync request",
    railTitle: "Production did not change",
    railBody: "Protected production opens cr_9f2a. envsync push --env production writes immediately when the environment is not protected.",
    rows: [
      ["DATABASE_URL", "in cr_9f2a"],
      ["STRIPE_SECRET_KEY", "in cr_9f2a"],
      ["REDIS_URL", "unchanged"],
    ],
  },
  env: {
    file: ".env",
    railTitle: "Local file, staging values",
    railBody: "The file on disk matches staging. It does not contain the production host.",
    rows: [
      ["DATABASE_URL", "staging host"],
      ["STRIPE_SECRET_KEY", "test"],
      ["REDIS_URL", "staging"],
    ],
  },
} as const;

export function SecretsProduct() {
  const [tab, setTab] = useState<keyof typeof tabs>("pull");
  const current = tabs[tab];
  return (
    <ProductPage
      path="/product/secrets"
      chip="Environments & secrets"
      title="Staging writes locally. Production waits."
      lead="One project, three environments. A pull fills .env. Protected production writes go through a change request."
      points={[
        { title: "Projects and envs", body: "Dev, staging, and production are separate. Production can require a review." },
        { title: "Same CLI everywhere", body: "envsync pull and envsync push. CI uses the same commands as a laptop." },
        { title: "Encrypted before disk", body: "Values are sealed by miniKMS before they are stored." },
      ]}
      diagram={<Flow steps={[
        { label: "Laptop", detail: "envsync pull" },
        { label: "Staging", detail: "writes through" },
        { label: "Production", detail: "stops at cr_9f2a", hold: true },
      ]} />}
      stage={
        <Stage
          tabs={[
            { id: "pull", label: "pull" },
            { id: "push", label: "push" },
            { id: "env", label: ".env" },
          ]}
          active={tab}
          onSelect={(id) => setTab(id as keyof typeof tabs)}
          file={current.file}
          railTitle={current.railTitle}
          railBody={current.railBody}
        >
          <ul className="divide-y divide-border border-y border-border">
            {current.rows.map(([key, detail]) => (
              <li key={key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 py-2 font-mono text-[13px]">
                <span className="text-foreground">{key}</span>
                <span className={detail === "unchanged" ? "text-muted-foreground" : "text-accent-ink"}>{detail}</span>
              </li>
            ))}
          </ul>
        </Stage>
      }
      jobs={[
        { title: "Local development", body: "Pull staging onto the laptop. The production host never lands in that file." },
        { title: "CI", body: "The same pull in GitHub Actions. The API key is scoped to staging." },
        { title: "A gated release", body: "Use envsync request for protected production. The diff waits as cr_9f2a." },
        { title: "One project per app", body: "billing holds dev, staging, and production as environment types." },
      ]}
    />
  );
}
