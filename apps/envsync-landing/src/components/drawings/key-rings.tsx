import { useState } from "react";

import { ringPath } from "@/components/drawings/rings";
import { TabsList, TabsPanel, TabsRoot, TabsTab } from "@/components/ui/tabs";
import { flag } from "@/lib/cx";

const LOCKS = [
  { name: "Root key", text: "Kept in memory, never in the database." },
  {
    name: "Organization key",
    text: "Worked out from the root key when it’s needed, so there’s no copy to steal.",
  },
  { name: "Project key", text: "Random for every project, and only ever stored locked." },
  {
    name: "Your secret",
    text: "Locked with AES-256-GCM. It opens only when every ring lines up.",
  },
];
const RADII = [84, 61, 38];

export function KeyRings() {
  const [at, setAt] = useState(0);
  return (
    <TabsRoot
      className="justify-items-center gap-6 grid-cols-1 grid"
      orientation="vertical"
      value={at}
      onValueChange={(value) => setAt(value as number)}
    >
      <svg
        viewBox="0 0 200 200"
        aria-hidden="true"
        className="keys-rings"
        data-open={flag(at === LOCKS.length - 1)}
      >
        {RADII.map((radius, ring) => (
          <path
            key={radius}
            d={ringPath(radius)}
            data-lit={flag(ring <= at)}
            style={{ transitionDelay: ring <= at ? `${ring * 90}ms` : "0ms" }}
          />
        ))}
        <circle cx="100" cy="100" r="13" />
        {/* The rings are thin, so wider unseen circles take the pointer. */}
        {[...RADII, 13].map((radius, ring) => (
          <circle
            key={radius}
            className="keys-hit"
            cx="100"
            cy="100"
            r={radius + 9}
            onPointerDown={() => setAt(ring)}
            onPointerEnter={(event) => event.pointerType === "mouse" && setAt(ring)}
          />
        ))}
      </svg>
      <div className="w-full">
        <TabsList
          label="The path to a secret"
          className="justify-center gap-0.5 grid-cols-[repeat(4,auto)] grid isolate relative max-md:grid-cols-[1fr_1fr] max-md:justify-stretch"
          indicator="rounded-control bg-surface"
        >
          {LOCKS.map(({ name }, index) => (
            <TabsTab
              key={name}
              value={index}
              className="min-h-10 py-0 px-3 rounded-control text-muted whitespace-nowrap cursor-pointer text-[15px] font-medium pointer-coarse:min-h-11 aria-selected:text-ink hover:text-ink"
            >
              {name}
            </TabsTab>
          ))}
        </TabsList>
        {LOCKS.map(({ name, text }, index) => (
          <TabsPanel
            key={name}
            value={index}
            className="min-h-14 mt-3 text-center text-muted text-balance"
          >
            {text}
          </TabsPanel>
        ))}
      </div>
    </TabsRoot>
  );
}
