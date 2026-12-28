import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import Footer from "@/components/Footer";
import Header from "@/components/Header";
import { buttonVariants } from "@/components/primitives/Button";
import { runtimeConfig } from "@/utils/runtime-config";
import { surfaces } from "@/pages/products/surfaces";

export function ProductPage({
  path,
  chip,
  title,
  lead,
  points,
  diagram,
  stage,
  jobs,
}: {
  path: string;
  chip: string;
  title: string;
  lead: string;
  points: { title: string; body: string }[];
  diagram: ReactNode;
  stage: ReactNode;
  jobs: { title: string; body: string }[];
}) {
  const others = surfaces.filter((item) => item.href !== path);
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-16">
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 py-16 text-left sm:px-8">
            <p className="inline-flex rounded-md border border-border px-2 py-1 font-mono text-[12px] text-accent-ink">{chip}</p>
            <h1 className="mt-6 max-w-3xl text-h1 font-medium text-balance text-foreground">{title}</h1>
            <p className="mt-5 max-w-2xl text-lead text-muted-foreground">{lead}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/onboarding" className={buttonVariants({ variant: "primary", size: "lg" })}>Start free</Link>
              <a href={runtimeConfig.docsUrl} className={buttonVariants({ variant: "outline", size: "lg" })} target="_blank" rel="noopener noreferrer">View docs</a>
            </div>
          </div>
        </section>
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 sm:px-8">
            <ul className="grid md:grid-cols-3 md:divide-x md:divide-border">
              {points.map((point) => (
                <li key={point.title} className="border-b border-border py-8 last:border-b-0 md:border-b-0 md:px-6 md:first:pl-0 md:last:pr-0">
                  <h2 className="text-[15px] font-medium text-foreground">{point.title}</h2>
                  <p className="mt-2 text-[14px] leading-6 text-muted-foreground">{point.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8">{diagram}</div>
        </section>
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8">{stage}</div>
        </section>
        {jobs.length > 0 ? (
          <section className="border-b border-border">
            <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8">
              <h2 className="text-h3 font-medium text-foreground">You can use this to</h2>
              <ul className="mt-6 grid gap-4 md:grid-cols-2">
                {jobs.map((job) => (
                  <li key={job.title} className="rounded-lg border border-border p-5">
                    <h3 className="text-[15px] font-medium text-foreground">{job.title}</h3>
                    <p className="mt-2 text-[14px] leading-6 text-muted-foreground">{job.body}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}
        <section>
          <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8">
            <h2 className="text-h3 font-medium text-foreground">Other pages</h2>
            <ul className="mt-4 divide-y divide-border border-y border-border">
              {others.map((item) => (
                <li key={item.href}>
                  <Link to={item.href} className="grid gap-1 py-4 md:grid-cols-[16rem_1fr]">
                    <span className="text-foreground">{item.name}</span>
                    <span className="text-[14px] text-muted-foreground">{item.line}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

export function Flow({ steps }: { steps: { label: string; detail: string; hold?: boolean }[] }) {
  return (
    <ol className="flex flex-col gap-3 md:flex-row md:items-center">
      {steps.map((step, index) => (
        <li key={step.label} className="flex flex-1 items-center gap-3">
          {index > 0 ? (
            <span
              aria-hidden
              className={`hidden h-px w-8 shrink-0 md:block ${step.hold ? "border-t border-dashed border-accent-ink" : "bg-border"}`}
            />
          ) : null}
          <div className={`min-w-0 flex-1 rounded-lg border px-4 py-4 ${step.hold ? "border-accent-ink" : "border-border"}`}>
            <p className="font-mono text-[12px] text-muted-foreground">0{index + 1}</p>
            <p className="mt-2 text-[15px] font-medium text-foreground">{step.label}</p>
            <p className="mt-1 text-[13px] text-muted-foreground">{step.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Stage({
  tabs,
  active,
  onSelect,
  file,
  children,
  railTitle,
  railBody,
}: {
  tabs: { id: string; label: string }[];
  active: string;
  onSelect: (id: string) => void;
  file: string;
  children: ReactNode;
  railTitle: string;
  railBody: string;
}) {
  return (
    <div className="grid overflow-hidden rounded-lg border border-border lg:grid-cols-[1.4fr_0.6fr]">
      <div className="bg-background p-4">
        <div className="flex gap-4 font-mono text-[13px]">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={tab.id === active}
              className={`border-b-2 pb-2 ${tab.id === active ? "border-accent-ink text-foreground" : "border-transparent text-muted-foreground"}`}
              onClick={() => onSelect(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <p className="mt-4 overflow-x-auto font-mono text-[12px] text-muted-foreground">{file}</p>
        <div className="mt-3 overflow-x-auto">{children}</div>
      </div>
      <aside className="border-t border-border p-5 lg:border-l lg:border-t-0">
        <div className="border-l-2 border-accent-ink pl-4">
          <h2 className="text-[15px] font-medium text-foreground">{railTitle}</h2>
          <p className="mt-2 text-[14px] leading-6 text-muted-foreground">{railBody}</p>
        </div>
      </aside>
    </div>
  );
}
