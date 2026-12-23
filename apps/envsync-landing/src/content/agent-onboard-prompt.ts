export const AGENT_ONBOARD_PROMPT = `You are onboarding this repository to EnvSync. Follow https://envsync.cloud/llms.txt.

Install the EnvSync CLI, add the EnvSync MCP server by URL, sign the user in with envsync onboard, create a project, write envsyncrc.toml, and push local env files with the CLI.

Rules:
- Never put secret or env VALUES in MCP tool calls. Values move only through envsync push / envsync pull.
- Project file is envsyncrc.toml with app_name and env_type_name.
- MCP config is the server URL only. First tool call runs OAuth 2.1 + DCR + PKCE. Do not copy CLI tokens into MCP.

1) CLI
   If \`envsync version\` fails, install with \`curl -fsSL https://cli.envsync.cloud/install.sh | sh\` (Windows: scripts/install.ps1). Pin with ENVSYNC_VERSION. With no pin, the installer uses the newest published GitHub release, including rc tags (drafts skipped).

2) MCP
   Streamable HTTP, POST only, URL https://mcp.envsync.cloud, name envsync. No headers, no token, no command.

3) Account
   Ask if they already have an EnvSync account. Default: No.
   Run \`envsync onboard --json\` (\`--email\` if they gave one). The browser URL and pairing code print on stderr immediately; wait until stdout JSON reports success. Do not scrape browser tabs.
   Alternative: \`envsync onboard --no-wait --json\`, open browser_url, then \`envsync onboard complete\` with the returned session-id, poll-secret, and cli_login fields.
   They finish Email → OTP → organization in the browser. Do not ask them to sign in again.
   Exit 0: run \`envsync auth whoami\`. If that fails, run \`envsync auth login\`.

4) Project
   Propose a name from package.json / pyproject.toml / go.mod / Cargo.toml / composer.json / *.csproj.
   Environments default: Development, Staging, Production. create_project already creates Development.
   MCP: create_project, then create_environment for extras.
   If MCP OAuth is not done, finish it and retry. If MCP is unavailable: \`envsync app create --name <name> --json\`, then \`envsync init --app-id <id> --env-type-id <id> --json\`.

5) Secrets
   Write envsyncrc.toml:
     app_name = "<name>"
     env_type_name = "Development"
   If a local .env file exists, run \`envsync push\`. Never echo values.
   MCP reads return ciphertext plus \`envsync pull\` or \`envsync export\`.

Ask if they want to connect a sync provider. Default: skip. If yes, call list_providers and open setup_url. Never send provider tokens through MCP.

Report: whoami, project name, environments, envsyncrc.toml path, and whether push ran.`;

export async function copyAgentPrompt(
  writeText: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text),
): Promise<boolean> {
  try {
    await writeText(AGENT_ONBOARD_PROMPT);
    return true;
  } catch {
    return false;
  }
}
