import { WebTracerProvider } from "@opentelemetry/sdk-trace-web";
import { BatchSpanProcessor, SamplingDecision } from "@opentelemetry/sdk-trace-base";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { DocumentLoadInstrumentation } from "@opentelemetry/instrumentation-document-load";
import { FetchInstrumentation } from "@opentelemetry/instrumentation-fetch";
import { XMLHttpRequestInstrumentation } from "@opentelemetry/instrumentation-xml-http-request";
import { UserInteractionInstrumentation } from "@opentelemetry/instrumentation-user-interaction";
import { trace } from "@opentelemetry/api";
import type { TelemetryConfig } from "./config";

let provider: WebTracerProvider | null = null;

export function initTracing(config: TelemetryConfig): WebTracerProvider {
  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: config.serviceName,
    "service.version": import.meta.env.VITE_APP_VERSION || "unknown",
    "deployment.environment": import.meta.env.MODE || "production",
  });

  const exporter = new OTLPTraceExporter({
    url: `${config.endpoint}/v1/traces`,
    headers: config.apiKey ? { Authorization: config.apiKey } : undefined,
  });

  provider = new WebTracerProvider({
    resource,
    spanProcessors: [new BatchSpanProcessor(exporter)],
    sampler: {
      shouldSample: () => ({
        decision: Math.random() < config.sampleRate
          ? SamplingDecision.RECORD_AND_SAMPLED
          : SamplingDecision.NOT_RECORD,
        attributes: {},
      }),
    },
  });

  // The zone context manager would replace the browser's Promise, and every server function call
  // that carries data would then arrive empty.
  provider.register();

  registerInstrumentations({
    instrumentations: [
      new DocumentLoadInstrumentation(),
      new FetchInstrumentation({ clearTimingResources: true }),
      new XMLHttpRequestInstrumentation(),
      new UserInteractionInstrumentation(),
    ],
  });

  return provider;
}

export function getTracer() {
  return trace.getTracer("envsync-web");
}

export function getTracerProvider(): WebTracerProvider | null {
  return provider;
}
