import { createContext, type ReactNode, use, useEffect, useMemo, useState } from "react";

import type { CookieServiceId } from "@/content/cookies";
import {
  FULL_CONSENT,
  isServiceGranted,
  NO_CONSENT,
  saveConsent,
  type StoredConsent,
} from "@/lib/consent";
import { useStoredConsent } from "@/components/cookies/use-stored-consent";

const OPEN_EVENT = "envsync:cookie-settings";

export const openCookieSettings = () => dispatchEvent(new Event(OPEN_EVENT));

type CookieConsent = {
  consent: StoredConsent | null | undefined;
  /** True only once the browser has looked and found no choice. */
  needsChoice: boolean;
  isServiceEnabled: (id: CookieServiceId) => boolean;
  save: typeof saveConsent;
  acceptAll: () => void;
  rejectAll: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
};

const Context = createContext<CookieConsent | null>(null);

export function useCookieConsent() {
  const context = use(Context);
  if (!context) throw new Error("useCookieConsent needs a <CookieConsentProvider> around it");
  return context;
}

/**
 * Keep this beside the page and not around it. A context that changes above a part that is
 * still loading makes React throw that part's HTML away.
 */
export function CookieConsentProvider({ children }: { children: ReactNode }) {
  const consent = useStoredConsent();
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const open = () => setSettingsOpen(true);
    addEventListener(OPEN_EVENT, open);
    return () => removeEventListener(OPEN_EVENT, open);
  }, []);

  const value = useMemo<CookieConsent>(
    () => ({
      consent,
      needsChoice: consent === null,
      isServiceEnabled: (id) => isServiceGranted(id, consent),
      save: saveConsent,
      acceptAll: () => saveConsent({ categories: FULL_CONSENT, services: {} }),
      rejectAll: () => saveConsent({ categories: NO_CONSENT, services: {} }),
      settingsOpen,
      setSettingsOpen,
    }),
    [consent, settingsOpen],
  );

  return <Context value={value}>{children}</Context>;
}
