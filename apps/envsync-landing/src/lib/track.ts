type Attributes = Record<string, string | number | boolean | undefined>;

/** Reports a step of signing up. Telemetry is large, so pages never import it directly. */
export function trackOnboarding(name: string, success: boolean, attributes: Attributes = {}) {
  void import("@/telemetry").then(({ trackAction }) =>
    trackAction(name, {
      "envsync.event_name": name,
      "envsync.event_category": "onboarding",
      "envsync.surface": "landing",
      "envsync.success": success,
      ...attributes,
    }),
  );
}
