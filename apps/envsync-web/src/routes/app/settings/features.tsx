import { createFileRoute } from "@tanstack/react-router";

import { useFeatureSwitches } from "@/components/settings/use-feature-switches";
import { Choice } from "@/components/ui/check";
import { Icon } from "@/components/ui/icon";
import { Page } from "@/components/ui/page";
import { Column } from "@/components/ui/states";
import { loadSwitches } from "@/data/features.functions";
import { accessOf } from "@/lib/access";
import { FEATURE_SWITCHES } from "@/lib/feature-switches";
import { useShell } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/settings/features")({
  staticData: { title: "Features" },
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    if (!can.admin) return null;
    return loadSwitches({ data: { agents: can.has("mcp_server"), vault: can.has("agentic_vault") } });
  },
  component: Features,
});

function Features() {
  const { org } = useShell();
  const switches = Route.useLoaderData();
  const { flip, question } = useFeatureSwitches();
  return (
    <Page title="Features" allowed={switches !== null} needs="Features are for Org Admins.">
      <Column>
        <div className="section">
          <p className="dim">
            Turn a whole feature on or off for everyone in {org.name}. Each change is written in Activity.
          </p>
          <div className="lines">
            {FEATURE_SWITCHES.map((feature) => {
              const on = switches?.[feature.id];
              return (
                on !== undefined && (
                  <div className="line-choice" key={feature.id}>
                    <Choice
                      as="switch"
                      mark={<Icon name={feature.icon} />}
                      checked={on}
                      onChange={(next) => flip(feature, next)}
                      label={feature.name}
                      hint={feature.about}
                    />
                  </div>
                )
              );
            })}
          </div>
        </div>
      </Column>
      {question}
    </Page>
  );
}
