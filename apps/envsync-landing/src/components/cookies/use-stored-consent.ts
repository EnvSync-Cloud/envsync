import { useSyncExternalStore } from "react";

import { onConsentChange, readConsent, type StoredConsent } from "@/lib/consent";

/** `undefined` in the built page, which can't know the visitor. `null` means they haven't chosen. */
export const useStoredConsent = () =>
  useSyncExternalStore<StoredConsent | null | undefined>(
    onConsentChange,
    readConsent,
    () => undefined,
  );
