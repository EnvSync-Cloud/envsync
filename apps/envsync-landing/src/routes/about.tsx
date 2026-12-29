import { createFileRoute } from "@tanstack/react-router";

import { Choices, StartActions } from "@/components/article-parts";
import { H2, Main, PageHead, Section } from "@/components/page";
import { PRINCIPLES, TEAM } from "@/content/company";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/about")({
  head: () => seo("/about"),
  component: About,
});

function About() {
  return (
    <Main>
      <PageHead
        title="We build one safe place for the keys a team shares."
        lead="EnvSync keeps secrets and settings reliable, secure, and quick enough to use every day."
      >
        <StartActions />
      </PageHead>

      <Section className="max-md:px-2">
        <H2>Why we built EnvSync</H2>
        <div className="mt-4 grid grid-cols-2 gap-x-12 gap-y-4 text-[18px] text-pretty text-muted max-md:grid-cols-1">
          <p>
            Secrets end up in chat messages, on laptops and in build settings. Copies drift apart,
            someone updates one by hand, and a release waits while people work out which is right.
          </p>
          <p>
            EnvSync puts them in one system, with an API, a CLI and a dashboard. A team can ship
            quickly and still know who changed what, and when.
          </p>
        </div>
      </Section>

      <Choices title="What we go by" items={PRINCIPLES} />

      <Section>
        <H2 className="max-md:px-2">The team</H2>
        <ul className="m-0 mt-8 grid list-none grid-cols-3 gap-3 p-0 max-lg:grid-cols-1">
          {TEAM.map(({ name, role, github, photo, bio }) => (
            <li
              key={github}
              className="rounded-panel bg-frame p-6 inset-ring inset-ring-line max-lg:grid max-lg:grid-cols-[80px_minmax(0,1fr)] max-lg:gap-x-5"
            >
              <img
                src={photo}
                alt=""
                width={80}
                height={80}
                loading="lazy"
                className="size-20 rounded-card bg-surface object-cover"
              />
              <div className="mt-5 max-lg:mt-0">
                <h3 className="text-[20px] leading-[1.3] tracking-[-0.012em]">{name}</h3>
                <p className="text-[15px] text-accent-ink">{role}</p>
                <p className="mt-3 text-[16px] text-pretty text-muted">{bio}</p>
                <a
                  href={`https://github.com/${github}`}
                  className="mt-2 inline-flex min-h-11 items-center text-[15px]"
                >
                  {github} on GitHub
                </a>
              </div>
            </li>
          ))}
        </ul>
      </Section>
    </Main>
  );
}
