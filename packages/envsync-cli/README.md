# EnvSync CLI

Go CLI in this monorepo at `packages/envsync-cli`. It talks to one API origin through `sdks/envsync-go-sdk`. Product routes are `/api/...`. Enterprise manage routes are `/api/v1/manage/...` on that same origin.

Sign-in is Atrium, through `envsync auth login`.

## Install

```bash
curl -fsSL https://cli.envsync.cloud/install.sh | sh
```

Pin a tag with `ENVSYNC_VERSION=v0.27.0-rc.94`. With no pin, the installer uses the newest published GitHub release, including rc tags (drafts skipped). Windows: `scripts/install.ps1`. After install, `envsync upgrade` replaces this binary in place (rc tags included; `--check` to preview).

Release binaries are also published from this monorepo. From a clone:

```bash
cd packages/envsync-cli
make build BACKEND_URL=http://api.lvh.me:4000
sudo cp bin/envsync /usr/local/bin/envsync
envsync --help
```

`make build` defaults `BACKEND_URL` to `http://localhost:8600`. Local Compose serves the API at `http://api.lvh.me:4000`, so pass that URL when you build for this repo. You can also set `ENVSYNC_API_URL` at runtime.

Go 1.26 or newer. See [AGENTS.md](./AGENTS.md) for the internal layout.

## Commands

| Command | What it does |
|---------|----------------|
| `envsync upgrade` | Replace this binary with a GitHub release. `--check`, `--version`, `--force` |
| `envsync onboard` | Hosted signup or sign-in. `--email`, `--json`, `--no-wait`, `--no-browser` |
| `envsync auth login` | Device-flow sign-in. `--no-browser`, `--no-wait` |
| `envsync auth whoami` | Print the signed-in identity |
| `envsync auth switch` | List organizations or persist the active org (`--list`, `--org-id`). Bearer requests send `X-EnvSync-Org-Id` |
| `envsync auth logout` | Revoke the directory refresh token and session device, then clear local credentials |
| `envsync init` | Write `envsyncrc.toml`. `--app-id` / `-a`, `--env-type-id` / `-e` |
| `envsync app create` | Create a project. `--name` is required unless a TTY can prompt |
| `envsync pull` | Pull the environment named in `envsyncrc.toml`. `--env` overrides it for one run |
| `envsync push` | Push local values for that same config. `--env` overrides the environment |
| `envsync export` | CI export. `--app`, `--env`, `--format dotenv\|json` |
| `envsync run --command "..."` | Run a command with the synced environment. Alias `-c` |
| `envsync broker` | Run a command with secrets from an access tree. `--access NAME [--proxy host:port] run -- command` |
| `envsync model` | Model Proxy: `list` configured providers; `up --provider NAME` runs a local HTTPS proxy (`--proxy`, `--no-trust`) |
| `envsync app` | `create`, `list`, `delete` |
| `envsync env` | `list`, `switch`, `create`, `update`, `delete` (`environment` is the long name) |
| `envsync config` | `get`, `set`, `reset` |
| `envsync request` | Change requests: `create-direct` (repeatable `--env`/`--secret` or `--from-file`), `create-promotion`, list, get, approve, reject, cancel |
| `envsync team` | Teams and membership |
| `envsync access` | Project grants (`access app`) and environment-type grants (`access env grant\|revoke\|grants`) |
| `envsync pit` | Point-in-time `history`, `diff`, and `rollback` for `--kind env\|secret` |
| `envsync mcp` | MCP admin: `agent-access list\|approve\|revoke`, `agent-dcr get\|update` |
| `envsync token-vault` | Token Vault admin: `settings`, `enable`, `access list\|get\|create\|inject\|env`, `integration delete`. Execution runs on the API host; there is no laptop `exec` command |
| `envsync access-group` | Machine-vault Access Group CRUD (`list`, `get`, `create`, `update`, `delete`) |
| `envsync identity` | Machine identities: `list`, `create`, `rotate`, `revoke` |
| `envsync api-key` | Organization API keys: `list`, `create`, `revoke` |
| `envsync service-token` | Service tokens, including `rotate` |
| `envsync webhook` | `test --id` sends a test webhook payload |
| `envsync cert` | Organization CA and certificates |
| `envsync gpg` | GPG keys, including `import` and `trust` |
| `envsync rotation` | Rotation policies: `list`, `get`, `create`, `update`, `delete`, `trigger`, `states` |
| `envsync dynamic-secret` | Dynamic secret engines |
| `envsync gen-pem` | Generate a managed-secret key pair |

Global flag: `--json` / `-j`.

`envsync pull` and `envsync push` use the environment in `envsyncrc.toml`; set it with `envsync init` or `envsync env switch`, or pass `--env <name>` for a single run. `envsync export` names both the app (`--app`) and the environment (`--env`) on the command.

```bash
envsync onboard --json
envsync app create --name my-app --json
envsync init --app-id "<app-id>" --env-type-id "<env-type-id>" --json
envsync push
envsync pull
envsync export --app my-app --env production --format dotenv
envsync run --command "bun run start"
```

## Config

Project file, written by `envsync init`:

```toml
app_name = "<app-name>"
env_type_name = "<env-type-name>"
```

User tokens live in `{os.UserConfigDir}/envsync/config.json` (mode 0600) and `dpop-key.pem`. MCP config is the server URL only; do not copy CLI tokens into it.

For CI, set `API_KEY`. That skips interactive login. `ENVSYNC_API_URL` overrides the API origin baked in at build time.

## License

The CLI is part of the public monorepo. See the root [LICENSE](../../LICENSE) and [EDITIONING.md](../../EDITIONING.md).
