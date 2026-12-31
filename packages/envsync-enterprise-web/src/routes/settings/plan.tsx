import { createFileRoute } from "@tanstack/react-router";

import { Icon } from "@shell/components/ui/icon";
import { Badge } from "@shell/components/ui/marks";
import { Page } from "@shell/components/ui/page";
import { Column, Section } from "@shell/components/ui/states";
import { accessOf } from "@shell/lib/access";
import { count, formatNumber } from "@shell/lib/format";
import { useAccess, useConfig, usePlanLimit, useShell } from "@shell/lib/use-shell";

import { LicenseSection } from "../../components/plan/license-section";
import { addOns, planFeatures, planName } from "../../components/plan/plans";
import { loadInstall } from "../../data/plan.functions";

export const Route = createFileRoute("/_app/settings/plan")({
  staticData: { title: "Plan and License" },
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.billing ? loadInstall() : null;
  },
  component: Plan,
});

function Plan() {
  const can = useAccess();
  const { plan, limits } = useShell();
  const { hosted } = useConfig();
  const install = Route.useLoaderData();
  return (
    <Page title="Plan and License" allowed={can.billing} needs="The plan is for Org Admins and Billing Admins.">
      <Column>
        <Section title={`${planName(plan)} plan`} note="What you use now, and where it ends.">
          <Limits
            maxOrganizations={install ? install.maxOrganizations : (limits.max_orgs as number | null)}
          />
        </Section>
        <Section title="Included" note="A feature on a higher plan stays closed until you move up.">
          <div className="lines">
            {planFeatures.map(({ name, note, plan: lowest, on }) => (
              <Feature key={name} name={name} note={note} on={on(can)}>
                {!on(can) && <Badge>{planName(lowest)}</Badge>}
              </Feature>
            ))}
          </div>
          {hosted && plan !== "enterprise" && (
            <div className="row-end">
              <a
                className="btn"
                data-look="main"
                href="https://envsync.cloud/pricing"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>
                  See plans and prices<span className="sr-only">, opens in a new tab</span>
                </span>
              </a>
            </div>
          )}
        </Section>
        <Section
          title="Add-ons"
          note={
            hosted
              ? "These don't come with a plan's name. The EnvSync team turns them on for you, one by one."
              : "On your own servers, an Enterprise license includes these."
          }
        >
          <div className="lines">
            {addOns.map(({ feature, name, note }) => (
              <Feature key={feature} name={name} note={note} on={can.has(feature)}>
                <Badge tone={can.has(feature) ? "good" : "plain"}>{can.has(feature) ? "On" : "Off"}</Badge>
              </Feature>
            ))}
          </div>
        </Section>
        {install && <LicenseSection license={install.license} />}
      </Column>
    </Page>
  );
}

type FeatureProps = { name: string; note: string; on: boolean; children: React.ReactNode };

const Feature = ({ name, note, on, children }: FeatureProps) => (
  <div>
    <Icon name={on ? "Check" : "Lock"} />
    <span className="grow">
      <span>{name}</span>
      <small>{note}</small>
    </span>
    {children}
  </div>
);

function Limits({ maxOrganizations }: { maxOrganizations: number | null }) {
  const { organizations, limits } = useShell();
  const days = limits.audit_retention_days;
  return (
    <div className="card">
      <div className="limits">
        <Limit name="Organizations" used={organizations.length} max={maxOrganizations} />
        <Limit name="Projects" {...usePlanLimit("projects")} />
        <Limit name="People" {...usePlanLimit("people")} />
        <Limit name="API keys" {...usePlanLimit("apiKeys")} />
        <Limit name="Webhooks" {...usePlanLimit("webhooks")} />
        <div>
          <span>Activity history</span>
          <span className="num">{typeof days === "number" ? count(days, "day") : "No limit"}</span>
        </div>
      </div>
    </div>
  );
}

function Limit({ name, used, max }: { name: string; used: number; max: number | null }) {
  const share = max ? used / max : 0;
  return (
    <div>
      <span>{name}</span>
      <span className="num">
        {formatNumber(used)}
        <span className="dim">{max === null ? ", no limit" : ` of ${formatNumber(max)}`}</span>
      </span>
      {max !== null && (
        <i className="meter" data-high={share >= 0.8 || undefined}>
          <i style={{ width: `${Math.min(100, share * 100)}%` }} />
        </i>
      )}
    </div>
  );
}
