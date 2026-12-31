import HyperDX from "@hyperdx/browser";

import type { PublicConfig, TelemetryConfig } from "./config";
import { identifyPostHogUser } from "./posthog";

let active = false;

export function initSessionReplay({ endpoint, apiKey, serviceName }: TelemetryConfig, page: PublicConfig) {
  if (!apiKey) return;
  HyperDX.init({
    apiKey,
    service: serviceName,
    url: endpoint,
    consoleCapture: true,
    // Values someone asks to see arrive in the answers to this app's own requests.
    advancedNetworkCapture: false,
    maskAllInputs: true,
    maskClass: "hdx-mask",
    blockClass: "hdx-block",
    tracePropagationTargets: [new RegExp(`^${RegExp.escape(location.origin)}`)],
    otelResourceAttributes: {
      "deployment.environment": import.meta.env.MODE || "production",
      "service.version": page.release,
    },
  });
  active = true;
}

export type Identity = { userId: string; name: string; email: string; orgId: string; org: string; roleName: string };

export function identifyUser({ userId, ...person }: Identity) {
  identifyPostHogUser(userId, person);
  if (!active) return;
  HyperDX.setGlobalAttributes({
    userId,
    userName: person.name,
    "envsync.user_id": userId,
    "envsync.org_id": person.orgId,
    "envsync.role_name": person.roleName,
  });
}
