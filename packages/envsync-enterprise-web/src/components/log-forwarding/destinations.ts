import { linesOf } from "../security/oidc";

export const tools = [
  { value: "datadog", label: "Datadog" },
  { value: "splunk", label: "Splunk" },
  { value: "sumo-logic", label: "Sumo Logic" },
  { value: "logstash", label: "Logstash" },
  { value: "fluentd", label: "Fluentd" },
  { value: "otlp", label: "OpenTelemetry" },
];

export const toolLabel = (kind: string) => tools.find((tool) => tool.value === kind)?.label ?? kind;

export const blankDestination = {
  kind: "datadog",
  name: "",
  url: "",
  key: "",
  site: "datadoghq.com",
  user: "",
  password: "",
  headers: "",
  list: true,
  how: "forward",
  host: "",
  port: "24224",
  tag: "envsync.audit",
};
export type DestinationForm = typeof blankDestination;

export const usesForward = ({ kind, how }: DestinationForm) => kind === "fluentd" && how === "forward";
export const usesHttp = ({ kind, how }: DestinationForm) =>
  kind === "logstash" || (kind === "fluentd" && how === "http");

/** These three often run inside the same network, without a certificate. */
const PLAIN_ALLOWED = ["logstash", "fluentd", "otlp"];

export function addressProblem({ kind, url }: DestinationForm) {
  const text = url.trim();
  const protocol = URL.canParse(text) ? new URL(text).protocol : "";
  if (protocol === "https:" || (protocol === "http:" && PLAIN_ALLOWED.includes(kind))) return null;
  return "Use a full address that starts with https://";
}

export const headersProblem = (text: string) =>
  linesOf(text).some((line) => line.indexOf(":") < 1) ? "Write each one as Name: value." : null;

function readHeaders(text: string) {
  const headers = linesOf(text).map((line) => {
    const colon = line.indexOf(":");
    return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
  });
  return headers.length ? (Object.fromEntries(headers) as Record<string, string>) : undefined;
}

/** The settings in the shape the API keeps for each tool. */
export function configOf(form: DestinationForm): Record<string, unknown> {
  const endpoint = form.url.trim();
  const key = form.key.trim();
  const http = {
    endpoint,
    username: form.user.trim() || undefined,
    password: form.password || undefined,
    headers: readHeaders(form.headers),
  };
  switch (form.kind) {
    case "datadog":
      return { api_key: key, site: form.site.trim() };
    case "splunk":
      return { token: key, endpoint };
    case "sumo-logic":
      return { url: endpoint };
    case "logstash":
      return { ...http, json_batch: form.list };
    case "fluentd": {
      const tag = form.tag.trim();
      if (!usesForward(form)) return { protocol: "http", tag, ...http, json_array: form.list };
      return { protocol: "forward", host: form.host.trim(), port: Number(form.port), tag };
    }
    default:
      return { endpoint, authorization: key || undefined, headers: http.headers };
  }
}

/** Where a destination sends, without the parts of the address that could hold a key. */
export function addressOf(kind: string, config: Record<string, unknown>) {
  if (kind === "datadog") return `http-intake.logs.${config.site ?? "datadoghq.com"}`;
  if (typeof config.endpoint === "string" && URL.canParse(config.endpoint)) {
    const { protocol, host, pathname } = new URL(config.endpoint);
    return `${protocol === "https:" ? "" : `${protocol}//`}${host}${pathname === "/" ? "" : pathname}`;
  }
  if (config.host) return `${config.host}:${config.port ?? 24224}`;
  return null;
}
