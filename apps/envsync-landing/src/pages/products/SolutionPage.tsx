import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import Footer from "@/components/Footer";
import Header from "@/components/Header";
import { buttonVariants } from "@/components/primitives/Button";
import { Stage } from "@/pages/products/ProductPage";

export function SolutionPage({
  chip,
  title,
  lead,
  action,
  path,
  levers,
  stage,
}: {
  chip: string;
  title: string;
  lead: string;
  action?: { label: string; href: string };
  path: { label: string; detail: string }[];
  levers: { name: string; line: string; href: string }[];
  stage: ReactNode;
}) {
  const actionClass = `${buttonVariants({ variant: "primary", size: "lg" })} mt-8`;
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-16">
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 py-16 sm:px-8">
            <p className="inline-flex rounded-md border border-border px-2 py-1 font-mono text-[12px] text-accent-ink">{chip}</p>
            <h1 className="mt-6 max-w-3xl text-h1 font-medium text-balance text-foreground">{title}</h1>
            <p className="mt-5 max-w-2xl text-lead text-muted-foreground">{lead}</p>
            {action ? (
              action.href.startsWith("/") ? (
                <Link to={action.href} className={actionClass}>{action.label}</Link>
              ) : (
                <a href={action.href} className={actionClass}>{action.label}</a>
              )
            ) : null}
          </div>
        </section>
        <section className="border-b border-border">
          <ol className="mx-auto grid max-w-[1100px] gap-3 px-4 py-12 sm:px-8 md:grid-cols-4">
            {path.map((step, index) => (
              <li key={step.label} className="rounded-lg border border-border px-4 py-4">
                <p className="font-mono text-[12px] text-muted-foreground">0{index + 1}</p>
                <p className="mt-2 text-[15px] font-medium text-foreground">{step.label}</p>
                <p className="mt-1 text-[13px] text-muted-foreground">{step.detail}</p>
              </li>
            ))}
          </ol>
        </section>
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8">
            <h2 className="text-h3 font-medium text-foreground">What you touch</h2>
            <ul className="mt-4 divide-y divide-border border-y border-border">
              {levers.map((lever) => (
                <li key={lever.href}>
                  <Link to={lever.href} className="grid gap-1 py-4 md:grid-cols-[16rem_1fr]">
                    <span className="text-foreground">{lever.name}</span>
                    <span className="text-[14px] text-muted-foreground">{lever.line}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section>
          <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8">{stage}</div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

export function CommandStage({ command, railTitle, railBody }: { command: string; railTitle: string; railBody: string }) {
  return (
    <Stage
      tabs={[{ id: "cmd", label: "command" }]}
      active="cmd"
      onSelect={() => undefined}
      file="shell"
      railTitle={railTitle}
      railBody={railBody}
    >
      <p className="whitespace-nowrap font-mono text-[13px] text-accent-ink">$ {command}</p>
    </Stage>
  );
}
