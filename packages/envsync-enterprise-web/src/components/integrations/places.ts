import { count } from "@shell/lib/format";

import { serviceName } from "./services";

/** Where one environment's keys go. */
export type Place = {
  id: string;
  bindingId: string;
  connectionId: string;
  service: string;
  env: string;
  target: string;
  remote: string;
  folder: string;
  prefix: string;
  on: boolean;
};

export type SentPlace = Pick<Place, "id" | "env" | "target" | "remote">;

/** One send covers every place of one service in one project. */
export type Send = {
  id: string;
  /** Null when it covered every project. */
  projectId: string | null;
  service: string;
  state: "running" | "failed" | "done";
  at: string;
  seconds: number | null;
  by: string | null;
  error: string | null;
  keys: number | null;
  /** Empty when it was started outside the dashboard. */
  places: SentPlace[];
};

export type Step = { text: string; bad?: boolean };

export const whereTo = (service: string, remote?: string) =>
  [serviceName(service), remote].filter(Boolean).join(", ");

export const placeName = ({ target, remote }: { target: string; remote?: string }) =>
  [target, remote].filter(Boolean).join(", ");

/** The part of a send worth reading first: the place, or the service when there are more. */
export function sendTitle({ places, service }: Send) {
  const [first] = places;
  if (!first) return serviceName(service);
  return places.length === 1 ? first.target : count(places.length, "place");
}

export const sendDetail = ({ places, service }: Send) =>
  places.length > 1
    ? `${serviceName(service)}: ${places.map((place) => place.target).join(", ")}`
    : whereTo(service, places[0]?.remote);

export function whatHappened({ state, keys }: Send) {
  if (state === "running") return "Sending now";
  if (state === "failed") return "Failed";
  return keys === null ? "Sent" : `${count(keys, "key")} sent`;
}

/** What the API makes of a prefix and a key, in the order it does it. */
export const arrivesAs = (prefix: string, key: string) =>
  `${prefix.trim() ? `${prefix.trim()}_` : ""}${key}`
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .toUpperCase();

export type SyncEvent = { action: string; result: string; details: Record<string, unknown> };

export function stepsOf(events: readonly SyncEvent[], service: string): Step[] {
  const steps: Step[] = [];
  const names = new Map<unknown, string>();
  for (const { action, details } of events) {
    if (action === "payload_compiled") {
      const env = String(details.env_type_name ?? "an environment");
      const keys = Number(details.env_count ?? 0) + Number(details.secret_count ?? 0);
      names.set(details.mapping_id, env);
      steps.push({ text: `Read ${count(keys, "key")} in ${env}` });
    } else if (action === "provider_sync_applied") {
      const from = names.get(details.mapping_id);
      const keys = count(Number(details.written_count ?? 0), "key");
      steps.push({ text: `Sent ${keys} to ${serviceName(service)}${from ? ` from ${from}` : ""}` });
    } else if (action === "sync_run_failed") {
      const reading = steps.at(-1)?.text.startsWith("Read ");
      steps.push({
        text: reading ? `Couldn't send them to ${serviceName(service)}` : "Stopped before sending any more",
        bad: true,
      });
    }
  }
  if (steps.length === 1 && steps[0]!.bad) return [{ text: "Stopped before anything was sent", bad: true }];
  return steps;
}
