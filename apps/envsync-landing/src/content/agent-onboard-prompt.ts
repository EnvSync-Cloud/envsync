export const AGENT_ONBOARD_PROMPT = `You are onboarding this repository to EnvSync. Follow https://envsync.cloud/llms.txt.

Do NOT inspect CLI source code, onboard.go, --help, or browser tabs.
Do NOT re-prompt the user to confirm when they finish in the browser.
Do NOT put secret or env VALUES in MCP tool calls. The user adds secrets on the Secrets page in the dashboard. envsync push is for variables: it saves every line of .env as a variable, secrets too.

Canonical command: \`envsync onboard --json\` is the only onboarding path.

Install the EnvSync CLI, sign the user in with that one command, then create a project, write envsyncrc.toml, get local env files in, and register MCP by URL.

Rules:
- Project file is envsyncrc.toml with app_name and env_type_name.
- CLI DPoP device tokens live in {os.UserConfigDir}/envsync/config.json and dpop-key.pem. They authenticate envsync push / pull / export.
- MCP is a separate OAuth 2.1 + DCR + PKCE Bearer plane. Config is the server URL only. First tool call reuses the browser's EnvSync sign-in session. Never copy CLI or dashboard tokens into MCP.

1) CLI
   If \`envsync --version\` fails, install with \`curl -fsSL https://cli.envsync.cloud/install.sh | sh\` (Windows: scripts/install.ps1). Pin with ENVSYNC_VERSION. With no pin, the installer uses the newest published GitHub release, including rc tags (drafts skipped).

2) Account
   Ask if they already have an EnvSync account. Default: No.
   Start one background process: \`envsync onboard --json\` (\`--email\` if they gave one).
   Read the immediate stderr NDJSON event \`session_started\`. Open \`browser_url\`. Say once: "Opening EnvSync in your browser — finish email OTP and org setup there; I'll continue automatically."
   \`user_code\` is a visual confirmation badge on the page. Do not ask the user to type it.
   Wait for that same process to exit 0. Do not ask whether they finished.

3) After exit 0
   Run \`envsync auth whoami\`. If that fails, run \`envsync auth login\`.
   Propose a project name from package.json / pyproject.toml / go.mod / Cargo.toml / composer.json / *.csproj.
   Environments default: Development, Staging, Production. create_project already creates Development.
   MCP: create_project, then create_environment for extras.
   If MCP OAuth is not done, finish it and retry. If MCP is unavailable: \`envsync app create --name <name> --enable-secret --json\`, then \`envsync init --app-id <id> --env-type-id <id> --json\`.
   Write envsyncrc.toml:
     app_name = "<name>"
     env_type_name = "Development"
   If a local .env file exists, look only at its key names. If any is a secret, like a password, token or key, do not push. Ask the user to open the project's Secrets page in https://app.envsync.cloud, choose Import from the menu with three dots, and paste the file there. If none is a secret, run \`envsync push\`. Never echo values.
   Register MCP by URL only: https://mcp.envsync.cloud/mcp (Streamable HTTP, POST only, name envsync. No headers, no token, no command).
   MCP reads return ciphertext plus \`envsync pull\` or \`envsync export\`.

Ask if they want to connect a sync provider. Default: skip. If yes, call list_providers and open setup_url. Never send provider tokens through MCP.

Report: whoami, project name, environments, envsyncrc.toml path, MCP URL, and how the .env keys went in or what is left for the user.`;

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
