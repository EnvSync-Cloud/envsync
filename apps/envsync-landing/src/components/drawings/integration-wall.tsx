import { type CSSProperties, type ReactNode, useState } from "react";

import { TabsList, TabsPanel, TabsRoot, TabsTab } from "@/components/ui/tabs";
import { type Integration, INTEGRATIONS } from "@/content/integrations";

const VERBS: Record<string, string> = { Sync: "Syncs", Alerts: "Sends" };

const hues = (hue?: [string, string]) =>
  hue && ({ "--hue": hue[0], "--hue-light": hue[1] } as CSSProperties);

/** Brand colors only show on the chosen one, so thirty logos stay calm. */
const lit =
  "transition-[fill] duration-150 group-hover/logo:[fill:var(--hue)] group-aria-selected/logo:[fill:var(--hue)] [[data-look=light]_&]:group-hover/logo:[fill:var(--hue-light)] [[data-look=light]_&]:group-aria-selected/logo:[fill:var(--hue-light)]";

function Mark({ name, path, hue, parts }: Integration) {
  if (!path) {
    return (
      <span aria-hidden="true" className="font-display text-[21px]/[1] font-medium">
        {name[0]}
      </span>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={hues(hue)}
      className={`size-[23px] fill-current ${hue ? lit : ""}`}
    >
      <path d={path} />
      {parts?.map(([part, dark, light]) => (
        <path key={part} d={part} style={hues([dark, light])} className={lit} />
      ))}
    </svg>
  );
}

export function IntegrationWall({ children }: { children: ReactNode }) {
  const [chosen, setChosen] = useState(INTEGRATIONS[6].name);
  return (
    <TabsRoot
      className="items-center gap-10 grid-cols-[minmax(0,250px)_minmax(0,1fr)] grid max-xl:gap-5 max-xl:grid-cols-1"
      value={chosen}
      onValueChange={(value) => setChosen(value as string)}
    >
      <div className="max-md:px-2">
        {children}
        {INTEGRATIONS.map(({ name, kind, what }) => (
          <TabsPanel
            key={name}
            value={name}
            className="min-h-18 mt-3 text-muted text-[15px] max-xl:min-h-13.5"
          >
            <b className="text-ink font-medium block">{name}</b>
            {VERBS[kind] ?? "Gets"} {what}.
          </TabsPanel>
        ))}
      </div>
      <TabsList
        label="Integrations"
        className="isolate relative gap-1 grid-cols-10 grid max-md:gap-0.5 max-md:grid-cols-6"
        indicator="rounded-card bg-surface"
      >
        {INTEGRATIONS.map((integration) => (
          <TabsTab
            key={integration.name}
            value={integration.name}
            aria-label={integration.name}
            onPointerEnter={(event) => event.pointerType === "mouse" && setChosen(integration.name)}
            className="group/logo rounded-card min-h-14 text-mark cursor-pointer place-items-center transition-[color] duration-150 ease-[ease] grid max-md:min-h-13.5 aria-selected:text-ink"
          >
            <Mark {...integration} />
          </TabsTab>
        ))}
      </TabsList>
    </TabsRoot>
  );
}
