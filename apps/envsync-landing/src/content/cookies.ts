/** Everything on this site that needs a yes first. The banner and the telemetry both read this list. */
export const COOKIE_SERVICES = [
  {
    id: "posthog",
    name: "PostHog",
    category: "analytics",
    text: "Counts visits and the steps of signing up.",
  },
  {
    id: "hyperdx",
    name: "HyperDX session replay",
    category: "analytics",
    text: "Records how a page is used, so we can see what went wrong. What you type is hidden.",
  },
  {
    id: "opentelemetry",
    name: "OpenTelemetry",
    category: "analytics",
    text: "Measures page speed, clicks and errors.",
  },
] as const;

export type CookieServiceId = (typeof COOKIE_SERVICES)[number]["id"];

export const COOKIE_TEXT = {
  title: "Cookie choices",
  description:
    "We’d like to count visits, replay sessions and catch errors. None of it starts unless you say yes.",
  acceptAll: "Accept all",
  rejectAll: "Reject all",
  customize: "Customize",
  save: "Save choices",
  required: "Always on",
  policyPrefix: "The companies we work with are on the",
  policy: { label: "trust page", href: "/trust" },
  categories: {
    essential: {
      name: "Essential",
      text: "Remembers your cookie choices and dark or light mode.",
    },
    analytics: {
      name: "Analytics",
      text: "Shows us what people use and what breaks.",
    },
  },
};
