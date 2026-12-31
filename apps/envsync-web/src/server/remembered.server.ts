import "@tanstack/react-start/server-only";

const MINUTES = 10;
const MOST_PEOPLE = 2_000;

type Kept = { until: number; answers: Map<string, Promise<unknown>> };
const people = new Map<string, Kept>();

/**
 * Keeps an answer for one session, for a few minutes. Reading some things leaves a line in the
 * activity log, so asking on every visit would bury what people did. Never for secret values.
 */
export function remembered<T>(session: string, name: string, ask: () => Promise<T>, now = Date.now()): Promise<T> {
  let kept = people.get(session);
  if (!kept || kept.until < now) {
    for (const [id, { until }] of people) if (until < now) people.delete(id);
    if (people.size >= MOST_PEOPLE) people.delete(people.keys().next().value!);
    kept = { until: now + MINUTES * 60_000, answers: new Map() };
    people.set(session, kept);
  }
  const { answers } = kept;
  const known = answers.get(name) as Promise<T> | undefined;
  if (known) return known;
  const answer = ask();
  answers.set(name, answer);
  answer.catch(() => answers.delete(name));
  return answer;
}

const CHANGES = /rollback|approve|promotion/;

/** Someone who changes a thing expects to see it right away. */
export function forgetAfter(session: string, method: string, path: string) {
  if (["PUT", "PATCH", "DELETE"].includes(method) || CHANGES.test(path)) people.delete(session);
}
