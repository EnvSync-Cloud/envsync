import type { Option } from "@shell/components/ui/pick";
import { count, DAY, HOUR, timeLeft } from "@shell/lib/format";

export type Engine = "postgres" | "mysql" | "mongodb" | "aws-iam";
export const engines: readonly Option<Engine>[] = [
  { value: "postgres", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL" },
  { value: "mongodb", label: "MongoDB" },
  { value: "aws-iam", label: "AWS access key" },
];
export const ports: Partial<Record<Engine, string>> = { postgres: "5432", mysql: "3306", mongodb: "27017" };

/** Cron counts in months, so "every 30 days" can't be asked for exactly. */
const schedules: readonly Option[] = [
  { value: "0 3 * * *", label: "Every day" },
  { value: "0 3 * * 1", label: "Every week" },
  { value: "0 3 1 * *", label: "Every month" },
  { value: "0 3 1 */2 *", label: "Every 2 months" },
  { value: "0 3 1 */3 *", label: "Every 3 months" },
];
export const MONTHLY = "0 3 1 * *";

const overlaps: readonly Option[] = [
  { value: "1", label: "1 minute" },
  { value: "60", label: "1 hour" },
  { value: "1440", label: "1 day" },
  { value: "10080", label: "1 week" },
];

export type Rotation = {
  id: string;
  projectId: string;
  env: string;
  key: string;
  engine: Engine;
  schedule: string;
  overlap: number;
  on: boolean;
  lastAt: string | null;
  nextAt: string | null;
};

export const engineName = (engine: Engine) => engines.find(({ value }) => value === engine)?.label ?? engine;
export const howOften = (schedule: string) => schedules.find(({ value }) => value === schedule)?.label ?? schedule;

/** A length in the biggest unit that says it exactly. */
export function minutesInWords(minutes: number) {
  const known = overlaps.find(({ value }) => value === String(minutes));
  if (known) return known.label;
  if (minutes % 1440 === 0) return count(minutes / 1440, "day");
  return minutes % 60 === 0 ? count(minutes / 60, "hour") : count(minutes, "minute");
}

/** One set outside the dashboard stays pickable, so saving something else doesn't change it. */
const withCurrent = (options: readonly Option[], value: string | undefined, label: (value: string) => string) =>
  value === undefined || options.some((option) => option.value === value)
    ? options
    : [...options, { value, label: label(value) }];

export const scheduleOptions = (current?: string) => withCurrent(schedules, current, howOften);
export const overlapOptions = (current?: number) =>
  withCurrent(overlaps, current?.toString(), (value) => minutesInWords(Number(value)));

/**
 * The API tries again every 30 seconds and doesn't say why a try failed. A time that has gone by
 * for good is the only sign.
 */
export const isLate = ({ on, nextAt }: Rotation, now = Date.now()) =>
  on && nextAt !== null && now - new Date(nextAt).getTime() > 5 * 60_000;

export function nextInWords({ on, nextAt }: Rotation, now = Date.now()) {
  if (!on) return "Paused";
  if (!nextAt) return "Not set";
  const left = new Date(nextAt).getTime() - now;
  if (left <= 0) return "Now";
  return left < DAY ? `in ${count(Math.ceil(left / HOUR), "hour")}` : timeLeft(nextAt);
}

export type Version = { version: number; created_at: string; actor: string };
export type State = {
  rotated_at: string;
  old_credential_expires_at?: string | null;
  old_credential_revoked: boolean;
};
export type Value = {
  id: number;
  at: string;
  /** A person's id, or null for the schedule. */
  by: string | null;
  /** When it stops, or null for the one in use. */
  until: string | null;
  stopped: boolean;
};

/** Newest first. Each rotation says when the value before it stops. */
export function valuesOf(versions: readonly Version[], states: readonly State[]): Value[] {
  const newest = [...versions].sort((a, b) => b.version - a.version);
  return newest.map(({ version, created_at: at, actor }, index) => {
    const after = newest[index - 1];
    const ended = after && states.find((state) => state.rotated_at === after.created_at);
    return {
      id: version,
      at,
      by: actor === "scheduler" ? null : actor,
      until: ended?.old_credential_expires_at ?? null,
      // Only the newest rotations come back, so an old value without one has long stopped.
      stopped: !!after && (ended ? ended.old_credential_revoked : true),
    };
  });
}
