import { useEffect, useState } from "react";

import { applyCookieChoice, OPEN_COOKIE_CHOICES_EVENT, requestCookieChoices, shelfShouldOpen } from "./consent-actions";
import { readConsentChoice, type ConsentChoice } from "./consent-cookie";

const choiceButtonClass =
  "inline-flex h-10 items-center justify-center rounded-md border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent-outline/35";

function choiceClass(tone: "primary" | "quiet", selected: boolean): string {
  const toneClass =
    tone === "primary"
      ? "border-primary bg-primary text-primary-foreground hover:opacity-95"
      : "border-border bg-background text-foreground hover:bg-muted";
  const selectedClass = selected ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : "";
  return `${choiceButtonClass} ${toneClass} ${selectedClass}`;
}

export function CookieConsent() {
  const [open, setOpen] = useState(() => shelfShouldOpen(readConsentChoice()));

  useEffect(() => {
    const reopen = () => setOpen(true);
    window.addEventListener(OPEN_COOKIE_CHOICES_EVENT, reopen);
    return () => window.removeEventListener(OPEN_COOKIE_CHOICES_EVENT, reopen);
  }, []);

  if (!open) return null;

  const stored = readConsentChoice();
  const selected: ConsentChoice | null = stored === "accept" || stored === "reject" ? stored : null;

  const choose = (choice: ConsentChoice) => {
    applyCookieChoice(choice);
    setOpen(false);
  };

  return (
    <section
      id="cookie-choices"
      data-testid="cookie-consent-shelf"
      data-consent={selected ?? "unset"}
      role="region"
      aria-label="Cookie choices"
      className="fixed inset-x-0 bottom-0 z-[70] border-t border-border bg-card text-card-foreground"
    >
      <div className="mx-auto flex max-w-[1480px] flex-col gap-4 px-4 py-4 sm:px-8 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <h2 className="text-sm font-medium text-foreground">Cookie choices</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Essential cookies stay on either way. Product analytics stays off until you accept.
          </p>
        </div>
        <div role="radiogroup" aria-label="Product analytics" className="flex flex-wrap gap-2">
          <button
            type="button"
            role="radio"
            data-testid="cookie-consent-accept"
            data-selected={selected === "accept" ? "true" : "false"}
            aria-checked={selected === "accept"}
            className={choiceClass("primary", selected === "accept")}
            onClick={() => choose("accept")}
          >
            Accept product analytics
          </button>
          <button
            type="button"
            role="radio"
            data-testid="cookie-consent-reject"
            data-selected={selected === "reject" ? "true" : "false"}
            aria-checked={selected === "reject"}
            className={choiceClass("quiet", selected === "reject")}
            onClick={() => choose("reject")}
          >
            Reject non-essential
          </button>
        </div>
      </div>
    </section>
  );
}

export function CookieChoicesLink({ className }: { className?: string }) {
  return (
    <a
      href="#cookie-choices"
      data-testid="cookie-choices"
      className={
        className ??
        "rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent-outline/35"
      }
      onClick={(event) => {
        event.preventDefault();
        requestCookieChoices();
      }}
    >
      Cookie choices
    </a>
  );
}

export function CookieConsentFooter() {
  return (
    <footer data-testid="cookie-consent-footer" className="border-t border-border bg-background">
      <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-4 px-5 py-3 md:px-6">
        <p className="text-sm text-muted-foreground">Essential cookies stay on.</p>
        <CookieChoicesLink />
      </div>
    </footer>
  );
}
