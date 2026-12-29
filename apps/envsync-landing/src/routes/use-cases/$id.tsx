import { createFileRoute, notFound } from "@tanstack/react-router";

import {
  Choices,
  DashboardSection,
  GoodToKnow,
  NextPages,
  StartActions,
  Steps,
} from "@/components/article-parts";
import { Haze } from "@/components/drawings/haze";
import { Dashboard, DEMOS } from "@/components/nearby-parts";
import { H2, Main, PageHead, Section } from "@/components/page";
import { isUseCaseId, USE_CASES, type UseCaseId } from "@/content/use-cases";
import { preloadAll } from "@/lib/nearby";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/use-cases/$id")({
  loader: async ({ params: { id } }) => {
    if (!isUseCaseId(id)) throw notFound();
    await preloadAll([DEMOS[id], Dashboard]);
    return id;
  },
  head: ({ loaderData: id }) => (id ? seo(`/use-cases/${id}`) : {}),
  component: UseCasePage,
});

const LABELS: Record<UseCaseId, string> = {
  "coding-agents": "What an agent can read in a project",
  "background-agents": "One job, minute by minute",
  "database-access": "Logins in a database",
  "model-spend": "A day of spending",
  "production-changes": "A request and its history",
  "leaked-key": "Handling a leaked key",
};

function UseCasePage() {
  const id = Route.useLoaderData();
  const { title, lead, proof, problem, steps, screen, choices, know, next } = USE_CASES[id];
  const Demo = DEMOS[id];
  return (
    <Main>
      <PageHead title={title} lead={lead} back={{ href: "/#use-cases", name: "Use cases" }}>
        <StartActions />
      </PageHead>
      <Section
        panel
        aria-label={LABELS[id]}
        className="case-stage p-8 relative overflow-hidden bg-haze-ground! max-md:p-3 mt-[clamp(40px,5.6vh,64px)]"
      >
        <Haze look="stage" />
        <Demo />
      </Section>
      <Section className="gap-y-8 gap-x-16 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start grid max-md:grid-cols-1 max-md:px-2">
        <figure>
          <blockquote className="m-0 text-pretty text-[20px] leading-[1.45] max-w-115">
            <b className="mb-4 font-display font-medium text-[clamp(64px,9vw,124px)]/[0.92] tracking-[-0.05em] whitespace-nowrap block max-w-none max-md:text-[min(96px,19vw)]">
              {proof.figure}
            </b>{" "}
            {proof.text}
          </blockquote>
          <figcaption className="mt-3 text-muted text-[15px] max-w-115">{proof.source}</figcaption>
        </figure>
        <div className="pt-3">
          <H2>{problem.title}</H2>
          {problem.text.map((text) => (
            <p key={text} className="mt-4 text-muted text-[18px]">
              {text}
            </p>
          ))}
        </div>
      </Section>
      <Steps steps={steps} />
      <DashboardSection {...screen} />
      <Choices title="What you decide" items={choices} />
      <GoodToKnow items={know} />
      <NextPages
        label="More use cases"
        pages={next.map((other) => ({ href: `/use-cases/${other}`, ...USE_CASES[other] }))}
      />
    </Main>
  );
}
