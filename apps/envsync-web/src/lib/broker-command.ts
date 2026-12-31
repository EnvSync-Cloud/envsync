export const STARTERS = [
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "Codex" },
  { value: "gemini", label: "Gemini" },
  { value: "other", label: "Other" },
];

/** Safe to paste into a shell, whatever the name is. */
export const quoted = (text: string) => (/^[\w.-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`);

/** What someone types to start an agent with a group. `proxy` adds keys to web calls instead. */
export function brokerCommand(group: string, starter: string, proxy: boolean) {
  const parts = ["envsync broker --access", quoted(group)];
  if (proxy) parts.push("--proxy localhost:13337");
  parts.push("run --", starter === "other" ? "your-command" : starter);
  return parts.join(" ");
}
