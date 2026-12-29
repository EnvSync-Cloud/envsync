import type { ReactNode } from "react";

import { button } from "@/components/ui/button";
import { CopyRow } from "@/components/ui/copy-row";
import { OnboardPrompt } from "@/components/home/onboard-prompt";
import { Haze } from "@/components/drawings/haze";
import { Arrow, Icon } from "@/components/ui/icon";
import type { IconName } from "@/components/ui/icon-paths";
import { Dashboard } from "@/components/nearby-parts";
import { H2, Section } from "@/components/page";
import { ringPath } from "@/components/drawings/rings";
import { SiteLink } from "@/components/ui/site-link";
import type { DashboardView } from "@/components/dashboard/views";
import { LINKS } from "@/content/links";
import type { Titled } from "@/content/use-cases";
import { cx, flag } from "@/lib/cx";

export const StartActions = ({ second = <OnboardPrompt /> }: { second?: ReactNode }) => (
  <div className="justify-start gap-2 mt-6 flex-wrap flex max-md:grid">
    <SiteLink href={LINKS.start} className={button("main", "lg", "max-md:w-full")}>
      Start free
    </SiteLink>
    {second}
  </div>
);

const StepRings = ({ lit }: { lit: number }) => (
  <svg viewBox="0 0 200 200" aria-hidden="true">
    {[84, 58, 32].map((radius, at) => (
      <path key={radius} d={ringPath(radius)} data-lit={flag(2 - at < lit)} />
    ))}
  </svg>
);

export type Step = Titled & {
  code?: string;
  /** Without one, the step lights a ring for each step so far. */
  icon?: IconName;
};

export function Steps({
  title = "How it works",
  lead,
  steps,
  code,
}: {
  title?: string;
  lead?: string;
  steps: Step[];
  code?: string;
}) {
  const commands = [...steps.map((step) => step.code), code].filter(
    (command) => command !== undefined,
  );
  return (
    <Section className="case-how max-md:px-2">
      <H2>{title}</H2>
      {lead && <p className="max-w-180 mt-3 text-muted text-pretty text-[18px]">{lead}</p>}
      <ol className="gap-10 mx-0 mt-8 mb-0 grid-cols-3 p-0 list-none grid max-md:grid-cols-1 max-md:gap-8">
        {steps.map(({ title: name, text, icon }, at) => (
          <li
            key={name}
            className="max-md:gap-y-0 max-md:gap-x-4 max-md:grid-cols-[52px_minmax(0,1fr)] max-md:grid"
          >
            {icon ? (
              <Icon
                name={icon}
                strokeWidth={1.5}
                className="size-10! stroke-accent-ink! stroke-[1.5px]! max-md:size-9.5!"
              />
            ) : (
              <StepRings lit={at + 1} />
            )}
            <h3 className="mt-5 tracking-[-0.012em] text-[19px] leading-[1.3] max-md:mt-0.5 max-md:col-start-2">
              {name}
            </h3>
            <p className="mt-2 text-muted text-[17px] max-md:col-start-2">{text}</p>
          </li>
        ))}
      </ol>
      {commands.map((command) => (
        <CopyRow key={command} panel text={command} className="mt-8" />
      ))}
    </Section>
  );
}

export function Duo({
  title,
  text,
  flip,
  children,
}: {
  title: string;
  text: string[];
  flip?: boolean;
  children: ReactNode;
}) {
  return (
    <Section
      className={
        flip
          ? "gap-y-8 gap-x-16 items-center grid data-flip:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] max-xl:data-flip:grid-cols-1 grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] max-xl:grid-cols-1"
          : "gap-y-8 gap-x-16 grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center grid max-xl:grid-cols-1 data-flip:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] max-xl:data-flip:grid-cols-1"
      }
    >
      <div
        className={
          flip
            ? "order-1 max-xl:order-0 max-xl:max-w-180 max-md:px-2"
            : "max-xl:max-w-180 max-md:px-2"
        }
      >
        <H2>{title}</H2>
        {text.map((paragraph) => (
          <p key={paragraph} className="mt-4 text-muted text-[18px]">
            {paragraph}
          </p>
        ))}
      </div>
      <div className="duo-try p-6 bg-haze-ground relative overflow-hidden rounded-panel! max-md:py-4 max-md:px-3">
        <Haze look="stage" />
        {children}
      </div>
    </Section>
  );
}

export function DashboardSection({
  title,
  text,
  start,
}: {
  title: string;
  text: string;
  start: DashboardView;
}) {
  return (
    <Section>
      <H2 className="max-md:px-2">{title}</H2>
      <p className="mt-2 text-[18px] text-muted max-md:px-2">{text}</p>
      <DashboardStage start={start} className="mt-6 max-md:mt-5" />
    </Section>
  );
}

export function DashboardStage({ start, className }: { start: DashboardView; className?: string }) {
  return (
    <div
      className={cx(
        "relative overflow-hidden rounded-stage bg-frame px-10 pt-10 max-md:rounded-panel max-md:px-3 max-md:pt-3",
        className,
      )}
    >
      <Haze look="sky" />
      <Dashboard start={start} className="h-140!" />
    </div>
  );
}

export type Fact = { title: string; text: ReactNode };

const DT = "text-[18px] leading-[1.35] font-medium";
const DD = "mt-2 text-[17px] text-pretty wrap-anywhere text-muted";

export function Choices({ title, items }: { title: string; items: Fact[] }) {
  return (
    <Section className="gap-y-6 gap-x-12 grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)] grid max-lg:grid-cols-1 max-md:px-2">
      <H2>{title}</H2>
      <dl className="gap-y-0 gap-x-12 grid-cols-[1fr_1fr] grid max-md:grid-cols-1">
        {items.map(({ title: name, text }) => (
          <div key={name} className="px-0 pt-5 pb-6 border-t border-t-line">
            <dt className={DT}>{name}</dt>
            <dd className={DD}>{text}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

/** The limits of what the page promises. Every use case and product page ends with them. */
export function GoodToKnow({ items }: { items: Fact[] }) {
  return (
    <Section panel className="px-10 pt-10 pb-8 max-md:px-5 max-md:pt-6 max-md:pb-4">
      <H2>Good to know before you start</H2>
      <dl className="gap-y-6 gap-x-10 mx-0 mt-6 mb-4 grid-cols-3 grid max-md:grid-cols-1">
        {items.map(({ title, text }) => (
          <div key={title}>
            <dt className={`${DT} text-[16px]!`}>{title}</dt>
            <dd className={`${DD} text-[16px]!`}>{text}</dd>
          </div>
        ))}
      </dl>
      <SiteLink
        href={LINKS.pricing}
        className="items-center min-h-11 font-medium decoration-transparent inline-flex"
      >
        Compare the plans <Arrow />
      </SiteLink>
    </Section>
  );
}

export function NextPages({
  label,
  pages,
}: {
  label: string;
  pages: { href: string; name: string; short: string }[];
}) {
  return (
    <nav
      className="gap-3 w-[min(100%,1120px)] mx-auto mt-3 mb-0 grid-cols-[1fr_1fr] grid max-md:grid-cols-1"
      aria-label={label}
    >
      {pages.map(({ href, name, short }) => (
        <SiteLink
          key={href}
          href={href}
          className="gap-1 p-6 border border-line rounded-panel transition-[border-color,background-color] duration-150 ease-[ease] grid no-underline! hover:border-draw hover:bg-frame"
        >
          <b className="font-display font-medium text-[22px]/[1.3] tracking-[-0.02em] items-center flex">
            {name} <Arrow />
          </b>
          <span className="text-muted text-[16px]">{short}</span>
        </SiteLink>
      ))}
    </nav>
  );
}
