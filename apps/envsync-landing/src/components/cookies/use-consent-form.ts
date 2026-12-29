import { useState } from "react";

import { COOKIE_SERVICES } from "@/content/cookies";
import { useCookieConsent } from "@/components/cookies/consent-provider";
import {
  isServiceGranted,
  NO_CONSENT,
  OPTIONAL_CATEGORIES,
  type StoredConsent,
} from "@/lib/consent";

type Draft = Pick<StoredConsent, "categories" | "services">;

/** The unsaved choices in the settings. They start from what is saved, and nothing is ticked in advance. */
export function useConsentForm() {
  const { consent, save } = useCookieConsent();
  const [draft, setDraft] = useState<Draft>(() => ({
    categories: consent?.categories ?? NO_CONSENT,
    services: consent?.services ?? {},
  }));

  const categories = OPTIONAL_CATEGORIES.map((category) => {
    const members = COOKIE_SERVICES.filter((service) => service.category === category);
    const services = members.map((service) => ({
      ...service,
      checked: isServiceGranted(service.id, draft),
      toggle: (checked: boolean) =>
        setDraft((now) => ({ ...now, services: { ...now.services, [service.id]: checked } })),
    }));
    const on = services.filter(({ checked }) => checked).length;
    return {
      category,
      services,
      checked: on === services.length,
      some: on > 0 && on < services.length,
      /** Also drops the choices under it, so the category decides for all of them again. */
      toggle: (checked: boolean) =>
        setDraft((now) => ({
          categories: { ...now.categories, [category]: checked },
          services: Object.fromEntries(
            Object.entries(now.services).filter(([id]) => !members.some((one) => one.id === id)),
          ),
        })),
    };
  });

  return { categories, submit: () => save(draft) };
}
