import { lazy, Suspense } from "react";

import { button } from "@/components/ui/button";
import { SiteLink } from "@/components/ui/site-link";
import { COOKIE_TEXT } from "@/content/cookies";
import { useCookieConsent } from "@/components/cookies/consent-provider";

const loadSettings = () => import("@/components/cookies/cookie-settings");
const CookieSettings = lazy(loadSettings);

export function PolicyLink() {
  const { setSettingsOpen } = useCookieConsent();
  const { href, label } = COOKIE_TEXT.policy;
  return (
    <>
      {COOKIE_TEXT.policyPrefix}{" "}
      <SiteLink
        href={href}
        className="text-ink underline underline-offset-3 hover:text-muted"
        onClick={() => setSettingsOpen(false)}
      >
        {label}
      </SiteLink>
      .
    </>
  );
}

/** Based on github.com/vantezzen/react-cookie-banner. See "Cookies" in the README for what differs. */
export function CookieBanner() {
  const { needsChoice, settingsOpen, setSettingsOpen, acceptAll, rejectAll } = useCookieConsent();

  return (
    <>
      {needsChoice && (
        <section
          aria-labelledby="cookie-banner-title"
          className="fixed right-5 bottom-5 z-50 w-[420px] rounded-panel border border-line bg-frame p-5 text-[15px] shadow-[0_12px_40px_var(--window-shade)] [transition:opacity_0.3s,translate_0.4s_var(--ease-quint)] starting:translate-y-4 starting:opacity-0 max-sm:inset-x-3 max-sm:bottom-3 max-sm:w-auto"
        >
          <h2 id="cookie-banner-title" className="font-sans text-[17px] font-medium">
            {COOKIE_TEXT.title}
          </h2>
          <p className="mt-1.5 text-muted">
            {COOKIE_TEXT.description} <PolicyLink />
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2 max-xs:grid-cols-2">
            <button
              type="button"
              className={button("soft", "md", "px-3 max-xs:order-last max-xs:col-span-2")}
              onPointerEnter={() => void loadSettings()}
              onFocus={() => void loadSettings()}
              onClick={() => setSettingsOpen(true)}
            >
              {COOKIE_TEXT.customize}
            </button>
            <button type="button" className={button("main", "md", "px-3")} onClick={rejectAll}>
              {COOKIE_TEXT.rejectAll}
            </button>
            <button type="button" className={button("main", "md", "px-3")} onClick={acceptAll}>
              {COOKIE_TEXT.acceptAll}
            </button>
          </div>
        </section>
      )}
      {settingsOpen && (
        <Suspense>
          <CookieSettings />
        </Suspense>
      )}
    </>
  );
}
