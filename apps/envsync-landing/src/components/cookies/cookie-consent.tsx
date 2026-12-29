import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import {
  CookieConsentProvider,
  openCookieSettings,
  useCookieConsent,
} from "@/components/cookies/consent-provider";
import { CookieBanner } from "@/components/cookies/cookie-banner";
import { COOKIE_SERVICES, COOKIE_TEXT } from "@/content/cookies";
import { whenIdle } from "@/lib/when-idle";

export function CookieConsent() {
  return (
    <CookieConsentProvider>
      <CookieBanner />
      <Telemetry />
      <ReplayCookie />
    </CookieConsentProvider>
  );
}

/** Telemetry is larger than the page itself, so it waits until the browser is idle. */
function Telemetry() {
  const router = useRouter();
  const { isServiceEnabled } = useCookieConsent();
  const allowed = COOKIE_SERVICES.filter(({ id }) => isServiceEnabled(id))
    .map(({ id }) => id)
    .join();

  useEffect(() => {
    if (!allowed) return;
    let gone = false;
    let stop: (() => void) | undefined;
    const cancel = whenIdle(() => {
      void import("@/telemetry").then(({ startServices, stopServices }) => {
        if (gone) return;
        startServices(router);
        stop = () => {
          stopServices();
          // A script that has run can't be taken back, so the page starts again with the new choice.
          window.location.reload();
        };
      });
    });
    // Runs when the choice changes, here or in another tab.
    return () => {
      gone = true;
      cancel();
      stop?.();
    };
  }, [allowed, router]);
  return null;
}

/**
 * HyperDX never removes its cookie, and writes it again for as long as it runs. So it goes at
 * the start of any visit where session replay is not allowed.
 */
function ReplayCookie() {
  const { consent, isServiceEnabled } = useCookieConsent();
  const remove = consent !== undefined && !isServiceEnabled("hyperdx");
  useEffect(() => {
    if (remove) document.cookie = "__rum_sid=; path=/; max-age=0";
  }, [remove]);
  return null;
}

export function CookieChoicesLink({ className }: { className?: string }) {
  return (
    <button
      type="button"
      className={`cursor-pointer ${className ?? ""}`}
      onClick={openCookieSettings}
    >
      {COOKIE_TEXT.title}
    </button>
  );
}
