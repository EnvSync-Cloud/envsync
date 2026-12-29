export const cx = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(" ");

/** `data-x={flag(on)}` writes a bare attribute or none, which is what `data-x:` variants match. */
export const flag = (on: unknown) => (on ? "" : undefined);
