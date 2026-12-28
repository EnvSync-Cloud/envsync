/** Placeholder command shown on the empty Agent Access state. */
export const BROKER_AGENT_COMMAND = "envsync broker --access <group-name> run -- <command>";

/** HTTP-inject form. The copy control on Group detail copies this line. */
export const BROKER_AGENT_PROXY_COMMAND =
  "envsync broker --access <group-name> --proxy localhost:13337 run -- <command>";

export function quoteBrokerAccess(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "<group-name>";
  if (/^[A-Za-z0-9._-]+$/.test(trimmed)) return trimmed;
  // POSIX single quotes keep $(), backticks, and double quotes literal.
  return `'${trimmed.replace(/'/g, `'\\''`)}'`;
}

export function brokerRunCommand(groupName: string): string {
  return `envsync broker --access ${quoteBrokerAccess(groupName)} run -- <command>`;
}

export function brokerProxyCommand(groupName: string): string {
  return `envsync broker --access ${quoteBrokerAccess(groupName)} --proxy localhost:13337 run -- <command>`;
}
