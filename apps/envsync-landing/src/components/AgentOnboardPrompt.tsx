import { useState } from "react";

import { AGENT_ONBOARD_PROMPT, copyAgentPrompt } from "@/content/agent-onboard-prompt";

export default function AgentOnboardPrompt() {
  const [copied, setCopied] = useState(false);

  return (
    <section id="agent-prompt" className="mx-auto max-w-[920px] px-6 py-16">
      <h2 className="text-[28px] font-medium leading-[1.1] tracking-[-0.6px] text-foreground md:text-[32px]">
        Onboard with an agent
      </h2>
      <p className="mt-3 text-[15px] leading-6 text-muted-foreground">
        Paste this into Cursor, Claude Code, Grok, or Codex.
      </p>
      <pre className="mt-6 max-h-[360px] overflow-auto whitespace-pre-wrap rounded-md border border-border bg-card p-4 font-mono text-[13px] leading-5 text-foreground">
        {AGENT_ONBOARD_PROMPT}
      </pre>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="inline-flex h-10 items-center rounded-full bg-primary px-4 text-[15px] font-medium text-primary-foreground hover:opacity-95"
          onClick={() => {
            void copyAgentPrompt().then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            });
          }}
        >
          {copied ? "Copied" : "Copy agent prompt"}
        </button>
        <a
          href="/llms.txt"
          className="text-[14px] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-foreground"
        >
          llms.txt
        </a>
      </div>
    </section>
  );
}
