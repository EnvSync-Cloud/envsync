import type { BrowserAnalyticsEvent } from "envsync-analytics";

type Properties = Record<string, string | number | boolean | undefined>;

/** Reports what someone set out to do. What came of it is reported by the API. */
export const track = (event: BrowserAnalyticsEvent, properties?: Properties) =>
  void import("./posthog").then(({ capturePostHogEvent }) => capturePostHogEvent(event, properties));
