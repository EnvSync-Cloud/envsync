import type { PublicConfig } from "@/server/env.server";

import { firstPartyOtelUrl } from "./first-party-otel";

export type { PublicConfig };

export interface TelemetryConfig {
  endpoint: string;
  serviceName: string;
  sampleRate: number;
  apiKey: string;
  surface: "dashboard";
}

export const telemetryConfig = ({ telemetry }: PublicConfig): TelemetryConfig => ({
  endpoint: firstPartyOtelUrl(telemetry.url) ?? telemetry.url,
  serviceName: import.meta.env.VITE_OTEL_SERVICE_NAME || "envsync-web",
  sampleRate: Number.parseFloat(import.meta.env.VITE_OTEL_TRACE_SAMPLE_RATE || "1.0"),
  apiKey: telemetry.key,
  surface: "dashboard",
});
