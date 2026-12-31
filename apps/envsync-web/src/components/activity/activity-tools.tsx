import { extraPages } from "@enterprise-modules";
import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { IconButton } from "@/components/ui/button";
import { Search } from "@/components/ui/page";
import { Pick } from "@/components/ui/pick";
import { toast } from "@/components/ui/toast";
import type { ActivityFilters } from "@/data/activity.functions";
import type { Colleague } from "@/data/projects.functions";
import { planName } from "@/lib/plans";
import { useBusy } from "@/lib/use-busy";
import { useAccess, useShell } from "@/lib/use-shell";

const ANY = "all";

export const TIMES = {
  last_3_hours: "Last 3 hours",
  last_24_hours: "Last 24 hours",
  last_7_days: "Last 7 days",
  last_30_days: "Last 30 days",
  last_90_days: "Last 90 days",
  last_180_days: "Last 180 days",
  last_1_year: "Last year",
} satisfies Partial<Record<NonNullable<ActivityFilters["time"]>, string>>;

/** The kinds the API can look for. */
export const KINDS = {
  "env*": "Variables",
  "app*": "Projects",
  "user*": "People",
  "role*": "Roles",
  "service_token*": "Service tokens",
  "webhook*": "Webhooks",
  "cert*": "Certificates",
  "gpg_key*": "GPG keys",
  "org*": "Organization",
  "enterprise*": "Integrations",
  "cli*": "Command line",
} satisfies Partial<Record<NonNullable<ActivityFilters["about"]>, string>>;

const optionsOf = (names: Record<string, string>) =>
  Object.entries(names).map(([value, label]) => ({ value, label }));

const PLAN = "/settings/plan";

function PlanDays() {
  const { plan, limits } = useShell();
  const can = useAccess();
  if (!plan) return null;
  const name = planName(plan);
  const days = limits.audit_retention_days;
  if (typeof days !== "number") return <p className="page-note">Your {name} plan shows all of it.</p>;
  return (
    <p className="page-note">
      Your {name} plan shows the last {days} days.{" "}
      {can.billing && extraPages.some((page) => page.to === PLAN) && (
        <Link className="link" to={PLAN as string}>
          See your plan
        </Link>
      )}
    </p>
  );
}

/** Every search is a request to the API, so it waits until the typing stops. */
function useTyped(value: string, onChange: (value: string) => void) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  useEffect(() => {
    if (typed === value) return;
    const timer = setTimeout(() => onChange(typed), 350);
    return () => clearTimeout(timer);
  }, [typed]);
  return [typed, setTyped] as const;
}

type ActivityToolsProps = {
  filters: ActivityFilters;
  people: Colleague[];
  onChange: (change: ActivityFilters) => void;
};

export function ActivityTools({ filters, people, onChange }: ActivityToolsProps) {
  const router = useRouter();
  const [refreshing, run] = useBusy();
  const [typed, setTyped] = useTyped(filters.q ?? "", (q) => onChange({ q: q || undefined }));
  const pick = (name: keyof ActivityFilters) => (value: string) =>
    onChange({ [name]: value === ANY ? undefined : value });
  const refresh = () =>
    run(async () => {
      await router.invalidate();
      toast.success("Activity is up to date");
    });
  return (
    <>
      <PlanDays />
      <Search value={typed} onChange={setTyped} label="Search activity" />
      <Pick
        label="Time"
        value={filters.time ?? ANY}
        onPick={pick("time")}
        options={[...optionsOf(TIMES), { value: ANY, label: "All time" }]}
      />
      <Pick
        label="About"
        value={filters.about ?? ANY}
        onPick={pick("about")}
        options={[{ value: ANY, label: "Everything" }, ...optionsOf(KINDS)]}
      />
      <Pick
        label="Person"
        value={filters.person ?? ANY}
        onPick={pick("person")}
        options={[{ value: ANY, label: "Anyone" }, ...people.map(({ id, name }) => ({ value: id, label: name }))]}
      />
      <IconButton
        icon="Sync"
        label={refreshing ? "Refreshing" : "Refresh"}
        aria-disabled={refreshing || undefined}
        onClick={() => void refresh()}
      />
    </>
  );
}
