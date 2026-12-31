import { Button } from "@shell/components/ui/button";
import { Badge, type Tone } from "@shell/components/ui/marks";
import { Facts, Note, Section } from "@shell/components/ui/states";
import { formatDay } from "@shell/lib/format";
import { useBusy } from "@shell/lib/use-busy";
import { useAct } from "@shell/lib/use-shell";

import { activateLicense, checkLicense, type License } from "../../data/plan.functions";

const STATES: Record<string, [name: string, tone: Tone, meaning: string]> = {
  unknown: ["Not activated", "plain", "No license is turned on yet"],
  active: ["Active", "good", "Everything in it works"],
  inactive: ["Inactive", "warn", "It was turned off"],
  expired: ["Expired", "bad", "Its end date has passed"],
  locked: ["Locked", "bad", "Paid features stop until it is fixed"],
  error: ["Error", "bad", "EnvSync couldn't check it"],
};

/** Only an EnvSync on someone's own servers has one. */
export function LicenseSection({ license }: { license: License }) {
  const act = useAct();
  const [busy, run] = useBusy();
  const [name, tone] = STATES[license.status] ?? STATES.unknown!;
  const active = license.status === "active";
  const refresh = () =>
    run(() =>
      active
        ? act(() => checkLicense(), { done: "The license is good" })
        : act(() => activateLicense(), { done: "The license is on" }),
    );
  return (
    <Section title="License">
      <div className="card">
        <Facts
          facts={[
            ["Status", <Badge tone={tone}>{name}</Badge>],
            ["Good until", license.until ? formatDay(license.until) : "Not set"],
          ]}
        />
        {license.problem && !active && (
          <Note icon="Warn" tone="warn">
            {license.problem}
          </Note>
        )}
        <p className="dim">
          The license is a file on the server, so there is nothing to paste here. Its status is one of those
          below.
        </p>
        {license.required && (
          <div className="card-foot">
            <Button icon={active ? "Sync" : undefined} busy={busy && "Checking…"} onClick={refresh}>
              {active ? "Check again" : "Activate license"}
            </Button>
          </div>
        )}
      </div>
      <div className="lines">
        {Object.entries(STATES).map(([status, [state, color, meaning]]) => (
          <div key={status}>
            <span className="grow">
              <span>{meaning}</span>
            </span>
            <Badge tone={color}>{state}</Badge>
          </div>
        ))}
      </div>
    </Section>
  );
}
