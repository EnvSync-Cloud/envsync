import { COOKIE_SERVICES, type CookieServiceId } from "@/content/cookies";

/** The groups a visitor can switch. Essential storage is always on, so it isn't one of them. */
export const OPTIONAL_CATEGORIES = ["analytics"] as const;
type OptionalCategory = (typeof OPTIONAL_CATEGORIES)[number];
type CategoryConsent = Record<OptionalCategory, boolean>;

/** Raise this when a service is added or starts doing something new. Everyone is asked again. */
const CONSENT_VERSION = 1;

export type StoredConsent = {
  version: typeof CONSENT_VERSION;
  updatedAt: string;
  categories: CategoryConsent;
  /** A choice for one service. Without one it follows its category. */
  services: Record<string, boolean>;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isBoolean = (value: unknown) => typeof value === "boolean";

/** By hand, because this is on every page and ArkType would add two thirds to what each one loads. */
function isStoredConsent(value: unknown): value is StoredConsent {
  if (!isObject(value) || value.version !== CONSENT_VERSION) return false;
  const { updatedAt, categories, services } = value;
  return (
    typeof updatedAt === "string" &&
    isObject(categories) &&
    OPTIONAL_CATEGORIES.every((category) => isBoolean(categories[category])) &&
    isObject(services) &&
    Object.values(services).every(isBoolean)
  );
}

export const NO_CONSENT: CategoryConsent = { analytics: false };
export const FULL_CONSENT: CategoryConsent = { analytics: true };

/** The one rule for whether a service may run. The banner, its settings and the telemetry all use it. */
export function isServiceGranted(
  id: CookieServiceId,
  consent: Pick<StoredConsent, "categories" | "services"> | null | undefined,
): boolean {
  const service = COOKIE_SERVICES.find((entry) => entry.id === id);
  if (!service || !consent) return false;
  return consent.services[id] ?? consent.categories[service.category];
}

const CONSENT_COOKIE = "envsync_consent";
const ONE_YEAR = 60 * 60 * 24 * 365;

const listeners = new Set<() => void>();
let cache: { raw: string | undefined; value: StoredConsent | null } | null = null;
/** Holds the choice for this visit when the browser refuses the cookie. */
let unsaved: StoredConsent | null = null;

const record = (services: Record<string, boolean> = {}): StoredConsent => ({
  version: CONSENT_VERSION,
  updatedAt: "",
  categories: NO_CONSENT,
  services,
});

/** What the earlier banner wrote. It only ever asked about PostHog. */
const EARLIER: Record<string, StoredConsent> = {
  accept: record({ posthog: true }),
  reject: record(),
};

/** Anyone can edit a cookie, so a value that doesn't fit counts as no choice. */
export function parseConsent(raw: string): StoredConsent | null {
  if (Object.hasOwn(EARLIER, raw)) return EARLIER[raw];
  try {
    const value: unknown = JSON.parse(decodeURIComponent(raw));
    return isStoredConsent(value) ? value : null;
  } catch {
    return null;
  }
}

export function consentCookie(value: StoredConsent, secure: boolean): string {
  const text = encodeURIComponent(JSON.stringify(value));
  return `${CONSENT_COOKIE}=${text}; path=/; max-age=${ONE_YEAR}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** `null` until the visitor has chosen. */
export function readConsent(): StoredConsent | null {
  const raw = document.cookie
    .split("; ")
    .find((part) => part.startsWith(`${CONSENT_COOKIE}=`))
    ?.slice(CONSENT_COOKIE.length + 1);
  // React compares by identity, so the same cookie has to give the same object.
  if (!cache || cache.raw !== raw) cache = { raw, value: raw ? parseConsent(raw) : null };
  return cache.value ?? unsaved;
}

/** For code outside React. It reads the cookie each time, so it is right in every open tab. */
export const isServiceAllowed = (id: CookieServiceId) => isServiceGranted(id, readConsent());

const announce = () => listeners.forEach((listener) => listener());
let channel: BroadcastChannel | undefined;

export function saveConsent(choice: Pick<StoredConsent, "categories" | "services">) {
  const value: StoredConsent = {
    version: CONSENT_VERSION,
    updatedAt: new Date().toISOString(),
    ...choice,
  };
  unsaved = null;
  document.cookie = consentCookie(value, location.protocol === "https:");
  if (!readConsent()) unsaved = value;
  channel?.postMessage(null);
  announce();
}

/** Cookies have no change event in every browser, so tabs tell each other. */
export function onConsentChange(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    channel = new BroadcastChannel(CONSENT_COOKIE);
    channel.onmessage = () => {
      unsaved = null;
      announce();
    };
    addEventListener("pageshow", announce);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    channel?.close();
    channel = undefined;
    removeEventListener("pageshow", announce);
  };
}
