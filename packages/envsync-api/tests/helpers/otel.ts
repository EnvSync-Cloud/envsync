/**
 * In-process tracer for mock tests that assert span attributes.
 * Registers once; later calls reset the exporter.
 */
import { SpanKind, type Attributes } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import {
	InMemoryLogRecordExporter,
	LoggerProvider,
	SimpleLogRecordProcessor,
	type ReadableLogRecord,
} from "@opentelemetry/sdk-logs";
import {
	InMemorySpanExporter,
	SimpleSpanProcessor,
	type ReadableSpan,
} from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";

let exporter: InMemorySpanExporter | null = null;
let registered = false;
let logExporter: InMemoryLogRecordExporter | null = null;
let logsRegistered = false;

export function ensureTestTracer(): InMemorySpanExporter {
	if (!exporter) {
		exporter = new InMemorySpanExporter();
	}
	if (!registered) {
		const provider = new NodeTracerProvider({
			spanProcessors: [new SimpleSpanProcessor(exporter)],
		});
		provider.register();
		registered = true;
	}
	return exporter;
}

export function ensureTestOtelLogs(): InMemoryLogRecordExporter {
	if (!logExporter) {
		logExporter = new InMemoryLogRecordExporter();
	}
	if (!logsRegistered) {
		const provider = new LoggerProvider({
			processors: [new SimpleLogRecordProcessor({ exporter: logExporter })],
		});
		logs.setGlobalLoggerProvider(provider);
		logsRegistered = true;
	}
	return logExporter;
}

export function resetTestSpans(): void {
	exporter?.reset();
}

export function resetTestLogs(): void {
	logExporter?.reset();
}

export function finishedLogRecords(): ReadableLogRecord[] {
	return logExporter?.getFinishedLogRecords() ?? [];
}

export function finishedSpans(): ReadableSpan[] {
	return exporter?.getFinishedSpans() ?? [];
}

export function serverSpanForPath(path: string): ReadableSpan | undefined {
	const spans = finishedSpans().filter(span => span.kind === SpanKind.SERVER);
	return (
		spans.find(span => {
			const urlPath = span.attributes["url.path"];
			const httpUrl = span.attributes["http.url"];
			const name = span.name;
			return (
				urlPath === path ||
				(typeof httpUrl === "string" && httpUrl.includes(path)) ||
				name.includes(path)
			);
		}) ?? spans.at(-1)
	);
}

export function attributionOf(span: ReadableSpan | undefined): Attributes {
	if (!span) return {};
	const keys = [
		"enduser.id",
		"envsync.user_id",
		"envsync.actor_type",
		"envsync.api_key_id",
		"envsync.agent_id",
		"envsync.org_id",
		"envsync.actor_org_id",
		"envsync.target_org_id",
		"envsync.auth_type",
	];
	const out: Attributes = {};
	for (const key of keys) {
		if (span.attributes[key] !== undefined) {
			out[key] = span.attributes[key];
		}
	}
	return out;
}

export function hasAttribution(span: ReadableSpan | undefined): boolean {
	if (!span) return false;
	return (
		span.attributes["enduser.id"] !== undefined ||
		span.attributes["envsync.user_id"] !== undefined ||
		span.attributes["envsync.actor_type"] !== undefined ||
		span.attributes["envsync.org_id"] !== undefined
	);
}
