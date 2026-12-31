import "@tanstack/react-start/server-only";

const BROWSERS: [RegExp, string][] = [
  // Edge and Chrome both name the browsers they descend from, so the order matters.
  [/Edg\//, "Edge"],
  [/Chrome\//, "Chrome"],
  [/Firefox\//, "Firefox"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad/, "iOS"],
  [/Android/, "Android"],
  [/Mac/, "macOS"],
  [/Windows/, "Windows"],
  [/Linux/, "Linux"],
];

const find = (list: [RegExp, string][], agent: string) =>
  list.find(([pattern]) => pattern.test(agent))?.[1];

/** What the list of signed-in devices calls this browser. */
export function deviceName(agent = "") {
  const browser = find(BROWSERS, agent);
  const system = find(SYSTEMS, agent);
  if (!browser) return "Browser";
  return system ? `${browser} on ${system}` : browser;
}
