import { DashIcon, EnvMark, Status } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Badge, Letter } from "@/components/dashboard/parts/badges";
import { Btn, IconBtn } from "@/components/dashboard/parts/buttons";
import { Line, Lines, Next, Section } from "@/components/dashboard/parts/layout";
import { Avatar, People } from "@/components/dashboard/parts/people";
import { CARD, SMALL } from "@/components/dashboard/parts/styles";
import { requestsOf } from "@/components/dashboard/views";
import { ENVIRONMENTS, PEOPLE, RECENT } from "@/content/dashboard";

export function Overview() {
  const { go, later, statuses } = useDashboard();
  const waiting = requestsOf("storefront").filter(({ id }) => statuses[id] === "pending");

  return (
    <div className="mx-auto grid w-full max-w-245 content-start gap-8 px-5 pt-6 pb-16 phone:px-4 phone:pt-4">
      <header className="flex min-w-0 items-center gap-4">
        <Letter className="size-11 rounded-card text-[18px] font-medium">storefront</Letter>
        <div className="grid min-w-0 flex-1">
          <h4 className="font-medium truncate text-[20px] leading-[1.3] tracking-[-0.012em]">
            storefront
          </h4>
          <p className="truncate text-dash-soft">The shop, the cart and the checkout</p>
        </div>
        <p className="flex-none text-dash-soft phone:hidden">49 keys in 3 environments</p>
      </header>

      <Section
        title="Environments"
        action={
          <Btn look="ghost" icon="missing" onClick={later}>
            Compare
          </Btn>
        }
      >
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(250px,100%),1fr))] gap-4">
          {ENVIRONMENTS.map(({ name, secrets, variables, badge, last, who, missing }) => (
            <li key={name} className={`${CARD} relative flex min-w-0 flex-col gap-4 p-4`}>
              <header className="flex min-h-7 min-w-0 items-center gap-2">
                <EnvMark env={name} />
                <h5 className="min-w-0 truncate text-[14px] font-medium">{name}</h5>
                {badge && <Badge tone={badge.tone}>{badge.text}</Badge>}
                <IconBtn
                  icon="more"
                  label={`More for ${name}`}
                  onClick={later}
                  className="-mr-2 ml-auto"
                />
              </header>
              <div className="-mx-2 grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-2">
                {(
                  [
                    [secrets, "secrets", "storefront-secrets"],
                    [variables, "variables", "storefront-variables"],
                  ] as const
                ).map(([count, what, view]) => (
                  <button
                    key={what}
                    type="button"
                    onClick={() => go(view)}
                    className="min-h-11 cursor-pointer rounded-control p-2 text-left hover:bg-dash-hover"
                  >
                    <b className="mr-1 text-[22px] leading-[1.2] font-medium tracking-[-0.02em] tabular-nums">
                      {count}
                    </b>{" "}
                    <span className="text-dash-soft">{what}</span>
                  </button>
                ))}
              </div>
              <footer className="mt-auto grid flex-1 content-start justify-items-start gap-0.5 border-t border-dash-line pt-3">
                <p className="max-w-full truncate">{last}</p>
                <span className={SMALL}>{who}</span>
                {missing && (
                  <button
                    type="button"
                    onClick={later}
                    className="mt-2 inline-flex min-h-6 cursor-pointer items-center gap-2 text-[12px] text-dash-warn underline-offset-3 hover:underline phone:min-h-10"
                  >
                    <DashIcon name="missing" className="size-[15px]" />
                    {missing} keys missing here
                  </button>
                )}
              </footer>
            </li>
          ))}
        </ul>
      </Section>

      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-start gap-x-6 gap-y-8 slim:grid-cols-[minmax(0,1fr)]">
        <Section
          title="Recent changes"
          action={
            <Btn look="ghost" onClick={() => go("activity")}>
              See all
            </Btn>
          }
        >
          <Lines>
            {RECENT.map(({ who, what, where, when }) => (
              <Line
                key={what + where}
                start={<Avatar name={who} />}
                title={what}
                small={where}
                end={<span className={`${SMALL} tabular-nums`}>{when}</span>}
                onClick={() => go("activity")}
              />
            ))}
          </Lines>
        </Section>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
          <Section title="Waiting for a decision">
            <Lines>
              {waiting.length === 0 && (
                <Line
                  title="Nothing is waiting."
                  small="Changes to protected environments show up here."
                  wraps
                />
              )}
              {waiting.map(({ id, title, by, through }) => (
                <Line
                  key={id}
                  start={<Status status="pending" />}
                  title={title}
                  small={through ? `${by} through ${through}` : by}
                  end={<Next />}
                  onClick={() => go("storefront-approvals")}
                />
              ))}
            </Lines>
          </Section>
          <Section title="Worth a look">
            <Lines>
              {["Preview deploys expires in 9 days", "Old build server has expired"].map(
                (title) => (
                  <Line
                    key={title}
                    start={<DashIcon name="token" className="size-4 text-dash-soft" />}
                    title={title}
                    small="Service token"
                    end={<Next />}
                    wraps
                    onClick={() => go("storefront-settings")}
                  />
                ),
              )}
            </Lines>
          </Section>
          <Section
            title="Access"
            action={
              <Btn look="ghost" onClick={() => go("storefront-access")}>
                Manage
              </Btn>
            }
          >
            <Lines>
              <Line
                start={<People names={[PEOPLE.meera, PEOPLE.ravi]} />}
                title="2 people and 2 teams"
                small="Given access here"
                end={<Next />}
                wraps
                onClick={() => go("storefront-access")}
              />
            </Lines>
          </Section>
        </div>
      </div>
    </div>
  );
}
