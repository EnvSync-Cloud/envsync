import { useSearch } from "@tanstack/react-router";

import { useAccess, useProjectOrNull } from "@/lib/use-shell";

import type { IconName } from "./icon";
import { Search } from "./page";
import { Pick, Segments } from "./pick";

// Toolbars for `staticData.waiting`. `PagePending` makes them inert, and only the data knows the counts.

const nothing = () => {};

type Tab = { value: string; label: string; icon?: IconName };

export function WaitingTabs({ label = "Show", value, options }: { label?: string; value?: string; options: Tab[] }) {
  return <Segments label={label} value={value ?? options[0]!.value} onPick={nothing} options={options} />;
}

export const WaitingSearch = ({ label }: { label: string }) => <Search label={label} value="" onChange={nothing} />;

export const WaitingPick = ({ label, shows }: { label: string; shows: string }) => (
  <Pick label={label} value="all" onPick={nothing} options={[{ value: "all", label: shows }]} />
);

export function WaitingRequests({ agents }: { agents?: boolean }) {
  const can = useAccess();
  if (!can.requests) return null;
  return (
    <WaitingTabs
      options={[
        { value: "waiting", label: "Waiting" },
        { value: "done", label: "Decided" },
        { value: "all", label: "All" },
        ...(agents && can.has("mcp_server") ? [{ value: "agents", label: "Agent secret changes" }] : []),
      ]}
    />
  );
}

export function WaitingKeys({ kind }: { kind: "variables" | "secrets" }) {
  const { env: id, view } = useSearch({ strict: false }) as { env?: string; view?: string };
  const environments = useProjectOrNull()?.environments ?? [];
  const env = environments.find((one) => one.id === id) ?? environments.find((one) => one.isDefault) ?? environments[0];
  if (!env) return null;
  return (
    <>
      <WaitingTabs
        label="View"
        value={view === "compare" ? "compare" : "list"}
        options={[
          { value: "list", label: "One environment", icon: "List" },
          { value: "compare", label: "Compare", icon: "Compare" },
        ]}
      />
      {view !== "compare" && (
        <Pick
          label="Environment"
          value={env.id}
          onPick={nothing}
          options={[{ value: env.id, label: env.name, color: env.color, protected: env.isProtected }]}
        />
      )}
      <WaitingSearch label={`Search ${kind}`} />
    </>
  );
}
