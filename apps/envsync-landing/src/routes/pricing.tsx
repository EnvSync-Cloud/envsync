import { createFileRoute } from "@tanstack/react-router";
import { type CSSProperties, useState } from "react";

import { button } from "@/components/ui/button";
import { Haze } from "@/components/drawings/haze";
import { Arrow, Icon } from "@/components/ui/icon";
import { H2, Main, PageHead, Section } from "@/components/page";
import { SiteLink } from "@/components/ui/site-link";
import { LINKS, mailto, TEAM_EMAIL } from "@/content/links";
import {
  COMPARISON,
  type Plan,
  PLAN_DETAILS,
  planFor,
  PLANS,
  PLUS,
  plusPrice,
  QUESTIONS,
  SLIDER_MOST,
} from "@/content/pricing";
import { cx, flag } from "@/lib/cx";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/pricing")({
  head: () =>
    seo("/pricing", [
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: QUESTIONS.map(({ ask, answer }) => ({
          "@type": "Question",
          name: ask,
          acceptedAnswer: { "@type": "Answer", text: answer },
        })),
      },
    ]),
  component: Pricing,
});

function plusSum(people: number) {
  if (people > PLUS.mostPeople) return `For ${PLUS.mostPeople} people, the most it holds`;
  if (people <= PLUS.included) return `Covers up to ${PLUS.included} people`;
  return `$${PLUS.base} for the first ${PLUS.included} people, then $${PLUS.extraPerPerson} for each of ${people - PLUS.included} more`;
}

/** The price line of a plan for a team of this size, and how it adds up. */
function priceOf(plan: Plan, people: number): { price: string; per?: string; sum: string } {
  if (plan === "Developer") return { price: "Free", sum: "Up to 3 people" };
  if (plan === "Enterprise") {
    return { price: "Let’s talk", sum: "You agree the price with the team" };
  }
  return {
    price: `$${plusPrice(Math.min(people, PLUS.mostPeople))}`,
    per: " a month",
    sum: plusSum(people),
  };
}

function Value({ value }: { value: string | boolean }) {
  if (typeof value === "string") return value;
  return value ? (
    <>
      <Icon name="Check" className="align-middle w-[21px] h-[21px] text-accent-ink inline-block" />
      <span className="sr-only">Included</span>
    </>
  ) : (
    <>
      <i aria-hidden="true" className="rounded-full bg-off align-middle w-3 h-0.5 inline-block" />
      <span className="sr-only">Not included</span>
    </>
  );
}

function Pricing() {
  const [people, setPeople] = useState(8);
  const fits = planFor(people);
  const count = people >= SLIDER_MOST ? `${SLIDER_MOST} or more` : `${people}`;

  return (
    <Main>
      <PageHead
        centered
        title="Free to start, and a clear price when your team grows."
        lead="How many people need your keys? Move the slider and see what it costs."
      >
        <label className="w-[min(100%,620px)] mx-auto mt-8 mb-0 block">
          <span className="mb-2 text-[19px] block">
            <b className="font-display font-medium text-[34px]/[1.2] tracking-[-0.03em] tabular-nums">
              {count}
            </b>{" "}
            {people === 1 ? "person" : "people"}
          </span>
          <input
            type="range"
            min={1}
            max={SLIDER_MOST}
            value={people}
            aria-valuetext={`${count} people. ${fits}${fits === "Plus+" ? `, $${plusPrice(people)} a month` : ""}.`}
            style={{ "--at": (people - 1) / (SLIDER_MOST - 1) } as CSSProperties}
            onChange={(event) => setPeople(Number(event.target.value))}
          />
        </label>
      </PageHead>

      <Section
        panel
        aria-label="Plans"
        className="gap-2 p-2 bg-haze-ground grid-cols-3 grid relative overflow-hidden max-md:grid-cols-1 mt-[clamp(40px,5.6vh,64px)]"
      >
        <Haze look="stage" />
        {PLANS.map((plan) => {
          const { text, items, action, href } = PLAN_DETAILS[plan];
          const { price, per, sum } = priceOf(plan, people);
          return (
            <article
              key={plan}
              data-fits={flag(plan === fits)}
              className="p-6 rounded-[calc(var(--radius-panel)_-_8px)] flex-col transition-[background-color,box-shadow] duration-300 ease-[ease] flex relative max-lg:py-5 max-lg:px-4 data-fits:bg-surface data-fits:shadow-[inset_0_0_0_2px_var(--color-accent)]"
            >
              <h2 className="tracking-[-0.016em] text-[20px]">{plan}</h2>
              <p className="mt-5 text-muted text-[17px]">
                <b className="mr-1 font-display font-medium text-[clamp(38px,4vw,52px)]/[1] tracking-[-0.04em] text-ink tabular-nums">
                  {price}
                </b>
                {per}
              </p>
              <p className="min-h-11.5 mx-0 mt-3 mb-5 text-muted text-[15px] max-md:min-h-0">
                {sum}
              </p>
              <SiteLink href={href} className={button(plan === fits ? "main" : "key", "lg")}>
                {action}
              </SiteLink>
              <p className="mt-6 font-medium">{text}</p>
              <ul className="gap-2 mx-0 mt-3 mb-0 p-0 list-none grid">
                {items.map((item) => (
                  <li key={item} className="gap-3 flex">
                    <Icon
                      name="Check"
                      strokeWidth={1.8}
                      className="w-4.5 h-4.5 mt-1 text-accent-ink"
                    />
                    {item}
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </Section>
      <p className="mt-4 text-center text-muted text-[16px]">
        Plus+ and Enterprise are set up with the team, at{" "}
        <a href={mailto("EnvSync plans")}>{TEAM_EMAIL}</a>.
      </p>

      <Section
        panel
        className="justify-between items-center gap-y-5 gap-x-10 mt-10 p-8 flex max-md:py-6 max-md:px-5 max-md:grid"
      >
        <div>
          <H2>Or run it yourself, free</H2>
          <p className="mt-2 text-muted text-[17px]">
            The open source version runs on your own servers for one organization, with change
            requests, history and miniKMS.
          </p>
        </div>
        <a href={LINKS.selfHost} className={button("soft", "md", "flex-none")}>
          Self-host <Arrow />
        </a>
      </Section>

      <Section className="max-md:px-2">
        <H2>Everything, side by side</H2>
        <table className="w-full mt-5 border-collapse table-fixed text-[17px] max-md:text-[15px]">
          <thead>
            <tr>
              <td className="w-[40%] max-md:w-[34%]" />
              {PLANS.map((plan) => (
                <th
                  key={plan}
                  scope="col"
                  className={cx(
                    "py-2 px-3 font-display font-medium text-[18px]/[1.2] text-center max-md:py-2 max-md:px-0.5 max-md:tracking-[-0.01em] max-md:text-[14px] data-fits:text-accent-ink",
                    plan === fits && "text-accent-ink",
                  )}
                >
                  {plan}
                </th>
              ))}
            </tr>
          </thead>
          {COMPARISON.map(({ title, rows }, at) => (
            <tbody key={title}>
              <tr className={cx("text-[15px] text-muted *:pb-3", at ? "*:pt-8" : "*:pt-4")}>
                <th scope="rowgroup" className="w-[40%] text-left font-normal max-md:w-[34%]">
                  {title}
                </th>
                {/* The plan names again, because the first ones have scrolled away by now. */}
                {PLANS.map((plan) => (
                  <td key={plan} aria-hidden="true" className="text-center max-md:text-[13px]">
                    {at > 0 && plan}
                  </td>
                ))}
              </tr>
              {rows.map(({ name, note, cells }) => (
                <tr key={name} className="border-t border-t-line">
                  <th scope="row" className="py-3 pr-3 pl-0 text-left font-medium">
                    {name}
                    {note && (
                      <small className="text-muted text-[15px] font-normal block max-md:text-[13px]">
                        {note}
                      </small>
                    )}
                  </th>
                  {cells.map((value, index) => (
                    <td
                      key={PLANS[index]}
                      className={cx(
                        "px-2 py-3 text-center max-md:px-0.5",
                        PLANS[index] === fits && "bg-accent/7",
                      )}
                    >
                      <Value value={value} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </Section>

      <Section className="gap-y-5 gap-x-12 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] grid max-md:grid-cols-1 max-md:px-2">
        <H2>Before you choose</H2>
        <dl>
          {QUESTIONS.map(({ ask, answer }) => (
            <div key={ask} className="px-0 pt-5 pb-6 border-t border-t-line">
              <dt className="text-[18px] font-medium leading-[1.35]">{ask}</dt>
              <dd className="mx-0 mt-2 mb-0 text-muted text-pretty wrap-anywhere text-[17px]">
                {answer}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    </Main>
  );
}
