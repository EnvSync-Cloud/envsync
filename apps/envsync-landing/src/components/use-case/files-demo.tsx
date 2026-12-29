import { useState } from "react";

import { Agent, Bubble } from "@/components/drawings/agent";
import { Switch } from "@/components/ui/switch";
import { TabsList, TabsPanel, TabsRoot, TabsTab } from "@/components/ui/tabs";
import { flag } from "@/lib/cx";

type Files = Record<string, [text: string, secret?: string][]>;

const WITHOUT: Files = {
  ".env": [
    ["STRIPE_KEY=", "sk_live_51Nq…"],
    ["DATABASE_URL=", "postgres://shop:mango…"],
    ["GITHUB_TOKEN=", "ghp_7Qx2…"],
  ],
  ".mcp.json": [
    ['{ "mcpServers": {'],
    ['  "billing": { "env": {'],
    ['    "STRIPE_KEY": ', '"sk_live_51Nq…"'],
    ["  } }"],
    ["} }"],
  ],
};
const WITH: Files = {
  "envsyncrc.toml": [['app_name = "payments"'], ['env_type_name = "development"']],
  ".mcp.json": [
    ['{ "mcpServers": {'],
    ['  "envsync": {'],
    ['    "url": "https://mcp.envsync.cloud/mcp"'],
    ["  }"],
    ["} }"],
  ],
};

export function FilesDemo() {
  const [safe, setSafe] = useState(false);
  const [open, setOpen] = useState(".mcp.json");
  const files = safe ? WITH : WITHOUT;
  const names = Object.keys(files);
  const shown = names.includes(open) ? open : names[0];
  return (
    <div className="gap-8 grid-cols-[300px_minmax(0,1fr)] items-stretch grid max-lg:gap-6 max-lg:grid-cols-[220px_minmax(0,1fr)] max-md:grid-cols-1">
      <div className="px-0 pt-2 pb-1 flex-col justify-end items-center flex">
        <Bubble
          says={
            safe
              ? "I can see what’s set up. No keys in here."
              : "Found three keys. Want me to use them?"
          }
          className="mb-4 min-h-12 max-w-62.5 text-[16px]"
        />
        <Agent
          mood={safe ? "glad" : "type"}
          paper={!safe}
          className="w-62.5 max-lg:w-52.5 max-md:w-47.5"
        />
        <b className="mt-3 text-[15px] font-medium">Your agent</b>
      </div>
      <TabsRoot
        className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] flex-col flex overflow-hidden"
        value={shown}
        onValueChange={(value) => setOpen(value as string)}
      >
        <div className="justify-between items-center gap-y-1 gap-x-4 py-2 pr-4 pl-2 border-b border-b-draw flex-wrap flex max-md:pr-3">
          <TabsList
            label="Files in the project"
            className="flex"
            indicator="rounded-control bg-frame"
          >
            {names.map((name) => (
              <TabsTab
                key={name}
                value={name}
                className="min-h-10 py-0 px-3 rounded-control font-mono font-normal text-[14px]/[1] text-muted cursor-pointer aria-selected:text-ink hover:text-ink"
              >
                {name}
              </TabsTab>
            ))}
          </TabsList>
          <Switch label="With EnvSync" checked={safe} onChange={setSafe} className="max-md:pl-3" />
        </div>
        {names.map((name) => (
          <TabsPanel key={name} value={name}>
            <pre className="min-h-47.5 p-6 m-0 overflow-x-auto max-md:p-4 max-md:min-h-44">
              {files[name].map(([text, secret]) => (
                <code
                  key={text}
                  className="whitespace-pre animate-[say_0.25s_var(--ease-quint)] text-[15px] leading-[1.95] block max-md:text-[13px]"
                >
                  {text}
                  {secret && (
                    <mark className="py-0.5 px-1 rounded-mark bg-danger/9 text-danger">
                      {secret}
                    </mark>
                  )}
                </code>
              ))}
            </pre>
          </TabsPanel>
        ))}
        <p
          className="py-4 px-6 border-t border-t-draw font-display font-medium text-[21px]/[1.3] tracking-[-0.018em] text-accent-ink mt-auto max-md:px-4 data-bad:text-danger"
          data-bad={flag(!safe)}
          role="status"
        >
          {safe ? "0 keys your agent can read" : "3 keys your agent can read"}
        </p>
      </TabsRoot>
    </div>
  );
}
