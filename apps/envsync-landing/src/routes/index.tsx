import { createFileRoute } from "@tanstack/react-router";

import { button } from "@/components/ui/button";
import { CopyRow } from "@/components/ui/copy-row";
import { Dashboard } from "@/components/dashboard/dashboard";
import { Haze } from "@/components/drawings/haze";
import { OnboardPrompt } from "@/components/home/onboard-prompt";
import { ScrambleField } from "@/components/home/scramble-field";
import { SideRail } from "@/components/home/side-rail";
import { Arrow } from "@/components/ui/icon";
import {
  AgentStory,
  HOME_PARTS,
  IntegrationWall,
  KeyRings,
  Ripple,
  RuleCards,
  UseCaseList,
} from "@/components/nearby-parts";
import { Main, Section, SectionHead } from "@/components/page";
import { SiteLink } from "@/components/ui/site-link";
import { INTEGRATION_DETAIL, INTEGRATION_HEADING } from "@/content/integrations";
import { LINKS } from "@/content/links";
import { type ProductId, PRODUCTS } from "@/content/products";
import { preloadAll } from "@/lib/nearby";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/")({
  loader: () => preloadAll(HOME_PARTS),
  head: () => seo("/"),
  component: Home,
});

const MoreAbout = ({ product }: { product: ProductId }) => (
  <SiteLink
    href={`/products/${product}`}
    className="min-h-10 mt-2 text-accent-ink items-center text-[16px] font-medium inline-flex no-underline!"
  >
    More about {PRODUCTS[product].name}
    <Arrow />
  </SiteLink>
);

const KMS_FACTS = [
  {
    title: "Recovery takes more than one person",
    text: "The root key can be split, so a few people must agree to rebuild it.",
  },
  {
    title: "It keeps its own log",
    text: "Key use is written to a second chain, apart from the dashboard’s.",
  },
];

function Home() {
  return (
    <>
      <SideRail />
      <Main>
        <section
          data-fold-after
          className="isolate text-center pt-[calc(72px_+_clamp(64px,14vh_+_12px,200px))] relative max-md:pt-[calc(64px_+_48px)] has-[textarea]:z-6"
        >
          <ScrambleField />
          <h1
            tabIndex={-1}
            className="tracking-[-0.03em] whitespace-nowrap text-[min(54px,4.09836vw_-_1.96721px)] leading-[1.1] max-xl:whitespace-normal max-xl:text-balance max-xl:text-[min(60px,7.57576vw_-_3.63636px)] max-xl:leading-[1.07] max-md:text-[min(60px,10.8696vw_-_4.34783px)]"
          >
            The trust layer between your agents and your secrets.
          </h1>
          <p
            data-keep-clear
            className="text-muted mt-6 text-balance text-[20px] leading-[1.42] max-md:text-[18px] max-md:px-2"
          >
            Give agents access to your secrets, not the secrets themselves.
          </p>
          <div data-keep-clear className="justify-center gap-2 mt-8 flex max-md:gap-3 max-md:grid">
            <SiteLink href={LINKS.start} className={button("main", "lg")}>
              Start free
            </SiteLink>
            <OnboardPrompt />
          </div>
        </section>
        <div className="rounded-stage bg-frame max-md:rounded-panel mt-[clamp(40px,7.4vh,80px)] px-12 pt-12 pb-0 animate-[rise_0.7s_var(--ease-quint)_both] relative overflow-hidden max-md:px-3 max-md:pt-3 max-md:pb-0 max-md:mt-10">
          <Haze look="sky" />
          <Dashboard start="storefront-approvals" narrowStart="projects" />
        </div>

        <header
          id="products"
          className="max-w-160 mx-auto mt-(--section-gap) mb-0 text-center max-md:px-2"
        >
          <p className="text-[16px] font-medium text-accent-ink">Products</p>
          <h2 className="mt-3 tracking-[-0.028em] text-balance text-[clamp(32px,3.2vw,44px)] leading-[1.1]">
            Three products, one trust layer.
          </h2>
          <p className="mt-4 text-muted text-balance text-[17px]">
            Agent Access adds the keys, Zero Trust Secret Management sets the limits, and miniKMS
            holds the locks.
          </p>
        </header>

        <Section
          panel
          id="agent-calls"
          className="px-8 pt-10 pb-6 max-xl:px-5 max-xl:pt-8 max-xl:pb-4 max-md:px-3 max-md:pt-8 max-md:pb-3 mt-16! max-md:mt-12!"
        >
          <SectionHead
            className="text-center"
            title="Agent Access"
            text="Your agent makes the call. EnvSync adds the key on the way out."
          >
            <MoreAbout product="agent-access" />
          </SectionHead>
          <AgentStory />
          <div className="justify-between items-center gap-6 mt-4 pt-2 border-t border-t-line flex max-md:p-2 max-md:block">
            <CopyRow
              text="envsync broker --access payments --proxy localhost:13337 run -- claude"
              className="border-0"
            />
            <p className="text-muted text-[15px]">Switched on per organization for now.</p>
          </div>
        </Section>

        <Section id="secret-rules">
          <SectionHead
            className="text-center mb-10 max-md:px-2 max-md:mb-8"
            title="Zero Trust Secret Management"
            text="An agent gets the least it can work with, and nothing for good."
          >
            <MoreAbout product="secret-management" />
          </SectionHead>
          <RuleCards />
        </Section>

        <Section
          panel
          id="key-path"
          className="gap-12 p-10 grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] grid max-xl:gap-8 max-xl:py-8 max-xl:px-6 max-md:px-5 max-md:pt-8 max-md:pb-5 max-md:gap-8 max-md:grid-cols-1"
        >
          {/* `nearby()` adds a box around its part. This stretches that box to the panel's height. */}
          <div className="grid *:grid">
            <KeyRings />
          </div>
          <div className="self-center">
            <SectionHead
              title="miniKMS"
              text="The small service that holds your keys, one lock inside another."
            >
              <MoreAbout product="minikms" />
            </SectionHead>
            <dl className="mx-0 mt-6 mb-0">
              {KMS_FACTS.map(({ title, text }) => (
                <div key={title} className="py-3 px-0 border-t border-t-line text-[15px]">
                  <dt className="font-medium">{title}</dt>
                  <dd className="mx-0 mt-0.5 mb-0 text-pretty text-muted">{text}</dd>
                </div>
              ))}
              <div className="py-3 px-0 border-t border-t-line text-[15px]">
                <dt className="font-medium">You can read all of it</dt>
                <dd className="mx-0 mt-0.5 mb-0 text-pretty text-muted">
                  It’s open source, and <a href={LINKS.minikms}>the code is on GitHub</a>.
                </dd>
              </div>
            </dl>
          </div>
        </Section>

        <Section panel id="integrations" className="p-10 max-md:px-3 max-md:pt-8 max-md:pb-4">
          <IntegrationWall>
            <h2 className="tracking-[-0.028em] text-[clamp(24px,2.1vw,28px)] leading-[1.1]">
              {INTEGRATION_HEADING}
            </h2>
            <p className="mt-3 text-[15px] leading-[1.45] text-pretty text-muted">
              {INTEGRATION_DETAIL}
            </p>
          </IntegrationWall>
        </Section>

        <Section id="use-cases">
          <SectionHead
            className="text-center mb-10 max-md:px-2"
            title="What you can use it for"
            text="Six jobs that agents do now, and what keeps your keys out of each one."
          />
          <UseCaseList />
        </Section>

        <Section
          panel
          id="open-source"
          className="min-h-100 p-10 items-center flex relative overflow-hidden max-md:min-h-0 max-md:px-5 max-md:pt-8 max-md:pb-0 max-md:flex-col max-md:items-stretch"
        >
          {/* On phones the drawing goes below the words, so its box has to move and not just the canvas. */}
          <div className="contents max-md:*:order-1">
            <Ripple />
          </div>
          <div className="w-[min(450px,42%)] relative max-md:w-auto">
            <h2 className="tracking-[-0.028em] text-balance text-[clamp(28px,2.8vw,38px)] leading-[1.08]">
              Open source by heart and secure at scale
            </h2>
            <p className="mt-4 text-[17px] leading-[1.42] text-pretty text-muted">
              The API, dashboard, CLI, approvals and miniKMS are MIT. Read the code, change it, or{" "}
              <a href={LINKS.selfHost}>run it yourself</a>.
            </p>
            <a href={LINKS.github} className={button("main", "md", "mt-6 gap-2")}>
              View on GitHub <Arrow />
            </a>
            <p className="mt-6 text-muted text-[14px]">
              SOC 2, ISO 27001 and an outside penetration test are still to come.{" "}
              <SiteLink href={LINKS.trust}>See what’s in place</SiteLink>.
            </p>
          </div>
        </Section>
      </Main>
    </>
  );
}
