import z from "zod";
import "zod-openapi/extend";

const providerType = z.enum(["datadog", "splunk", "sumo-logic", "logstash", "fluentd", "otlp"]);

const datadogConfigSchema = z.object({
    api_key: z.string().min(1).openapi({ example: "abc123" }),
    site: z.string().default("datadoghq.com").openapi({ example: "datadoghq.com" }),
    service: z.string().optional().openapi({ example: "envsync" }),
    source: z.string().optional().openapi({ example: "envsync-api" }),
});

const splunkConfigSchema = z.object({
    token: z.string().min(1).openapi({ example: "splunk-hec-token" }),
    endpoint: z.string().url().openapi({ example: "https://splunk.example.com:8088/services/collector" }),
    source: z.string().optional().openapi({ example: "envsync" }),
    index: z.string().optional().openapi({ example: "main" }),
});

const sumoLogicConfigSchema = z.object({
    url: z.string().url().openapi({ example: "https://collectors.sumologic.com/receiver/v1/http/..." }),
});

const headerMap = z.record(z.string()).optional().openapi({
    example: { Authorization: "Basic …", "stream-name": "default" },
});

const logstashConfigSchema = z.object({
    endpoint: z.string().url().openapi({ example: "http://logstash.example.com:8080" }),
    username: z.string().optional(),
    password: z.string().optional(),
    headers: headerMap,
    json_batch: z.boolean().optional().openapi({ example: true }),
});

const fluentdConfigSchema = z
    .object({
        protocol: z.enum(["forward", "http"]).optional().openapi({ example: "forward" }),
        host: z.string().optional().openapi({ example: "127.0.0.1" }),
        port: z.coerce.number().int().positive().optional().openapi({ example: 24224 }),
        tag: z.string().optional().openapi({ example: "envsync.audit" }),
        endpoint: z.string().url().optional().openapi({ example: "http://fluentd.example.com:8888" }),
        username: z.string().optional(),
        password: z.string().optional(),
        headers: headerMap,
        json_array: z.boolean().optional(),
    })
    .refine(config => Boolean(config.host) || Boolean(config.endpoint), {
        message: "Fluentd requires host (forward protocol) or endpoint (HTTP)",
    });

const otlpConfigSchema = z.object({
    endpoint: z.string().url().openapi({ example: "http://collector.example.com:4318/api/default" }),
    authorization: z.string().optional(),
    headers: headerMap,
});

const providerConfigSchema = z.discriminatedUnion("provider_type", [
    z.object({ provider_type: z.literal("datadog"), config: datadogConfigSchema }),
    z.object({ provider_type: z.literal("splunk"), config: splunkConfigSchema }),
    z.object({ provider_type: z.literal("sumo-logic"), config: sumoLogicConfigSchema }),
    z.object({ provider_type: z.literal("logstash"), config: logstashConfigSchema }),
    z.object({ provider_type: z.literal("fluentd"), config: fluentdConfigSchema }),
    z.object({ provider_type: z.literal("otlp"), config: otlpConfigSchema }),
]);

export const createLogForwardingRequestSchema = z
    .object({
        name: z.string().min(1).openapi({ example: "Production Datadog" }),
        provider_type: providerType.openapi({ example: "datadog" }),
        config: z.record(z.unknown()).openapi({ example: { api_key: "abc123", site: "datadoghq.com" } }),
        enabled: z.boolean().default(true).openapi({ example: true }),
    })
    .refine(
        (data) => {
            const result = providerConfigSchema.safeParse({
                provider_type: data.provider_type,
                config: data.config,
            });
            return result.success;
        },
        { message: "Invalid config for the specified provider_type" },
    )
    .openapi({ ref: "CreateLogForwardingRequest" });

export const logForwardingResponseSchema = z
    .object({
        id: z.string().openapi({ example: "lf_123" }),
        org_id: z.string().openapi({ example: "org_123" }),
        name: z.string().openapi({ example: "Production Datadog" }),
        provider_type: providerType.openapi({ example: "datadog" }),
        config: z.record(z.unknown()).openapi({ example: { site: "datadoghq.com", service: "envsync" } }),
        enabled: z.boolean().openapi({ example: true }),
        created_at: z.string().openapi({ example: "2023-01-01T00:00:00Z" }),
        updated_at: z.string().openapi({ example: "2023-01-01T00:00:00Z" }),
    })
    .openapi({ ref: "LogForwardingResponse" });

export const logForwardingsResponseSchema = z
    .array(logForwardingResponseSchema)
    .openapi({ ref: "LogForwardingsResponse" });

export const updateLogForwardingRequestSchema = z
    .object({
        name: z.string().min(1).optional().openapi({ example: "Production Datadog" }),
        enabled: z.boolean().optional().openapi({ example: false }),
    })
    .refine((data) => data.name !== undefined || data.enabled !== undefined, {
        message: "At least one of name or enabled is required",
    })
    .openapi({ ref: "UpdateLogForwardingRequest" });

export const logForwardingTestResponseSchema = z
    .object({
        ok: z.boolean().openapi({ example: true }),
        error: z.string().optional().openapi({ example: "Datadog logs intake returned 403" }),
    })
    .openapi({ ref: "LogForwardingTestResponse" });
