import { useState } from "react";

import { Button } from "@/components/primitives/Button";
import { copyAgentPrompt } from "@/content/agent-onboard-prompt";

export default function AgentOnboardPrompt() {
  const [copied, setCopied] = useState(false);

  return (
    <section id="agent-prompt" className="border-y border-border bg-background">
      <div className="mx-auto flex max-w-[1080px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-3">
        <p className="text-[15px] font-medium leading-5 tracking-[-0.3px] text-foreground">
          Are you a vibe coder?
        </p>
        <Button
          type="button"
          size="sm"
          className="shrink-0 text-[14px]"
          aria-live="polite"
          onClick={() => {
            void copyAgentPrompt().then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            });
          }}
        >
          {copied ? "Copied" : "Copy agent prompt"}
        </Button>
      </div>
    </section>
  );
}
