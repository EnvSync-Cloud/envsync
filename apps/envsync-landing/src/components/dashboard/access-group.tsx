import { ServiceMark } from "@/components/dashboard/icons";
import { Badge, Letter } from "@/components/dashboard/parts/badges";
import { Btn } from "@/components/dashboard/parts/buttons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Line, Lines, Section, Tools } from "@/components/dashboard/parts/layout";
import { CARD, CODE } from "@/components/dashboard/parts/styles";
import type { ACCESS_GROUPS } from "@/content/dashboard";

type Group = (typeof ACCESS_GROUPS)[number];

/** One group: how to start an agent with it, what that agent reaches, and who is running one. */
export function AccessGroup({ group, onBack }: { group: Group; onBack: () => void }) {
  const { later } = useDashboard();
  const { name, connectors, running } = group;

  return (
    <>
      <Tools>
        {/* The row that was pressed is gone, so a keyboard user carries on from here. */}
        <Btn icon="back" autoFocus onClick={onBack}>
          All groups
        </Btn>
        <h4 className="min-w-0 truncate text-[14px] font-medium">{name}</h4>
      </Tools>
      <div className="grid max-w-180 gap-8 px-5 pt-2 pb-8 phone:px-4">
        <Section
          title="Start an agent"
          text="It gets only what’s on this page, for 15 minutes at a time."
        >
          <code className={`${CARD} ${CODE} block overflow-x-auto px-4 py-3 whitespace-nowrap`}>
            envsync broker --access '{name}' --proxy localhost:13337 run -- claude
          </code>
        </Section>
        <Section
          title="What it can reach"
          action={
            <Btn icon="add" onClick={later}>
              Add connector
            </Btn>
          }
        >
          <Lines>
            {connectors.map(({ name: connector, host, service, waiting }) => (
              <Line
                key={connector}
                start={
                  service ? (
                    <ServiceMark name={service} />
                  ) : (
                    <Letter className="size-7 rounded-control text-[13px]">{connector}</Letter>
                  )
                }
                title={connector}
                small={host}
                end={
                  <Badge tone={waiting ? "warn" : "good"}>
                    {waiting ? "Needs a sign-in" : "Ready"}
                  </Badge>
                }
              />
            ))}
          </Lines>
        </Section>
        <Section title="Running now">
          {running.length ? (
            <Lines>
              {running.map(({ who, device, left }) => (
                <Line
                  key={device}
                  title={who}
                  small={device}
                  end={<Badge tone="good">{left}</Badge>}
                />
              ))}
            </Lines>
          ) : (
            <p className="text-dash-soft">Nobody has an agent running with this group.</p>
          )}
        </Section>
      </div>
    </>
  );
}
