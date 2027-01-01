import "@tanstack/react-start/server-only";

const MINUTES = 10;
const MOST_PEOPLE = 2_000;

type Kept = { until: number; answers: Map<string, { value: unknown }> };
const people = new Map<string, Kept>();

/**
 * Keeps an answer for one session, for a few minutes. Reading some things leaves a line in the
 * activity log, so asking on every visit would bury what people did. Never for secret values.
 *
 * Only the value is kept, and only after `ask` resolves. A Worker isolate handles the next
 * request on the same module. A promise still waiting on I/O belongs to the request that started
 * it. With `handle_cross_request_promise_resolution` that promise never settles, so the next
 * `loadShell` throws a plain error and the browser stops signing proofs.
 */
export async function remembered<T>(
  session: string,
  name: string,
  ask: () => Promise<T>,
  now = Date.now(),
): Promise<T> {
  let kept = people.get(session);
  if (!kept || kept.until < now) {
    for (const [id, { until }] of people) if (until < now) people.delete(id);
    if (people.size >= MOST_PEOPLE) people.delete(people.keys().next().value!);
    kept = { until: now + MINUTES * 60_000, answers: new Map() };
    people.set(session, kept);
  }
  const known = kept.answers.get(name) as { value: T } | undefined;
  if (known) return known.value;
  const value = await ask();
  // A change while this was in flight drops the session. Don't put the old answer back.
  // A rejection, including a proof challenge, never reaches this line.
  if (people.get(session) === kept) kept.answers.set(name, { value });
  return value;
}

const CHANGES = /rollback|approve|promotion/;

/** Someone who changes a thing expects to see it right away. */
export function forgetAfter(session: string, method: string, path: string) {
  if (["PUT", "PATCH", "DELETE"].includes(method) || CHANGES.test(path)) people.delete(session);
}
