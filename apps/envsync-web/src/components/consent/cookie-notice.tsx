import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useConfig, useConsent } from "@/lib/use-shell";

import { type ConsentChoice, writeConsentChoice } from "./consent-cookie";

function Notice({ onAnswered }: { onAnswered: () => void }) {
  const config = useConfig();
  const choose = async (choice: ConsentChoice) => {
    writeConsentChoice(choice);
    onAnswered();
    const { initPostHog, optOutPostHog } = await import("@/telemetry/posthog");
    if (choice === "reject") optOutPostHog();
    else initPostHog(config, { pageview: true });
  };
  return (
    <aside className="cookies" aria-label="Cookies">
      <p>
        EnvSync keeps the cookies it needs to hold you signed in and remember how you like this
        dashboard. May it also count visits, so we know what to improve?
      </p>
      <div>
        <Button onClick={() => choose("reject")}>Only the needed ones</Button>
        <Button onClick={() => choose("accept")}>Allow both</Button>
      </div>
    </aside>
  );
}

export function CookieNotice() {
  const consent = useConsent();
  const [open, setOpen] = useState(consent !== undefined && consent !== "accept" && consent !== "reject");
  return open ? <Notice onAnswered={() => setOpen(false)} /> : null;
}
