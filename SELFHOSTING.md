# Self-Hosting EnvSync (OSS)

> **Full multi-edition guide:** [DEPLOY.md](./DEPLOY.md) (Hosted + self-host OSS + self-host Enterprise).

## Who this is for

This guide is for operators deploying **OSS** EnvSync on a single Ubuntu or Debian Docker Swarm host.

For **Enterprise** self-host, use the private package `@envsync-cloud/deploy-enterprise` (`envsync-deploy-enterprise`) from GitHub Packages — not this public flow. See [DEPLOY.md § Self-host Enterprise](./DEPLOY.md#3-self-host-enterprise).

## Requirements

- one public Linux host with root or sudo access
- Docker Swarm manager node
- public DNS for the app/api/auth (and optional obs/s3) subdomains
- ports `80` and `443` available on the host
- exact EnvSync release version to deploy

## DNS / hostnames

Recommended public hosts:

- `app.<root-domain>` for the dashboard
- `api.<root-domain>` for the API (product **and** Enterprise manage at `/api/v1/manage/...`)
- `mcp.<root-domain>` for MCP (`POST /` and `POST /mcp`; Token Vault MCP at `POST /token_vault` and `POST /token_vault/mcp`)
- `auth.<root-domain>` for Atrium
- `obs.<root-domain>` for ClickStack (if observability enabled)
- `t.<root-domain>` for first-party analytics (`/ph` → PostHog, `/obs` → OTLP)
- `s3.<root-domain>` for the S3-compatible API
- `console.s3.<root-domain>` for the object storage console

There is **no** separate `manage-api.<root-domain>` service. Enterprise self-host uses the enterprise API image (`envsync-api-enterprise`) with manage routes on the same API host.

MCP can run as its own Swarm service (`envsync_mcp`) from that same API image (`bun run src/entrypoint.mcp.ts`). Traefik routes `mcp.<root-domain>` to it. The API service still serves `/api/mcp` and `/api/token_vault/mcp` unless `MCP_API_ALIASES=false`. Leaving the MCP service off does not remove those API paths. Both processes read `MCP_ALLOWED_ORIGINS`. Configured origins are added to the built-in loopback and MCP Inspector defaults.

Both processes also read `MCP_DCR_ENABLED`. The default is on. An unset value, and the value `renderAtriumConfig` writes, enables open registration. A present value stays on only when it is the exact string `true`. `false` turns it off. That same value is written to Atrium as `registration.dcr_enabled`, so an upgrade does not leave discovery and Atrium registration on different settings. While it is off, authorization-server metadata omits `registration_endpoint`. `MCP_DCR_REDIRECT_ALLOWLIST` is a comma-separated list of exact https callbacks, written to `registration.dcr_redirect_allowlist`. Loopback `http://localhost`, `http://127.0.0.1`, and `http://[::1]` (and the https forms of those hosts) are allowed on any port without an entry. `MCP_DCR_RATE_LIMIT_MAX` and `MCP_DCR_RATE_LIMIT_WINDOW_MS` bound registration attempts per address and are written to `registration.dcr_rate_limit_max` and `registration.dcr_rate_limit_window_ms`. The defaults are 10 attempts per 60000 milliseconds. Render rejects a max outside 1–10000 or a window outside 1000–86400000. The window is a millisecond count.

Self-host does **not** require a marketing landing host. Public signup is Hosted-only.

Product analytics (PostHog) is optional. If `POSTHOG_KEY` / `VITE_POSTHOG_KEY` are set, the API and dashboard send **non-secret** product events (creates, invites, SSO, KMS attach — never env/secret values). Set `ENVSYNC_POSTHOG_DISABLED=true` to turn this off.

## Deploy CLI flow (OSS)

Prepare the host:

```bash
npx @envsync-cloud/deploy preinstall
```

Create `/etc/envsync/deploy.yaml`:

```bash
npx @envsync-cloud/deploy setup
```

Bootstrap the managed infra:

```bash
npx @envsync-cloud/deploy bootstrap
```

Deploy the pinned release:

```bash
npx @envsync-cloud/deploy deploy
```

### First organization (required)

Self-host has **no public signup** and **no dashboard “create organization”**.  
Create the first org with the operator CLI (setup token under `/etc/envsync/setup.token`):

```bash
# Interactive (TTY)
envsync-deploy org create --interactive

# Non-interactive
envsync-deploy org create \
  --name "Acme" \
  --email "admin@example.com" \
  --password 'Str0ng!Pass'

# Status
envsync-deploy org status
envsync-deploy health --json   # includes first_org.ready
```

- OSS: at most one organization.
- Enterprise self-host: one org by default; further orgs only via `org create` when license/`ENVSYNC_MAX_ORGS` allows (not via web). Use `envsync-deploy-enterprise`.

Important facts:

- `setup` writes the desired self-host config (edition **oss** for this package).
- `bootstrap` is destructive and rebuilds the managed EnvSync infra.
- `bootstrap` / deploy may prompt for the first org when a TTY is available.
- An empty self-host install can also create that first organization from the dashboard at `/setup`, or with `bun run scripts/bootstrap-first-org.ts`. This path closes after the first organization exists.
- `deploy` performs the release rollout.
- running `envsync-deploy` with no subcommand shows the current status and the recommended next step.

## Swarm service topology

Swarm self-host runs two miniKMS tasks. Both tasks share one Postgres service and one Redis service. Each of those database services is one container with a data volume.

miniKMS and Atrium update start-first: Swarm starts the replacement task, waits for its healthcheck, and then stops the previous task. A failed healthcheck rolls that service back to the previous task. miniKMS checks TCP port 50051. Atrium checks HTTP `GET /health` and stays at one task. API blue/green is the API slot pair (`envsync_api_blue` and `envsync_api_green`).

Postgres is pinned to `postgres:17.12`. Redis is pinned to `redis:7.4.12`. The same tags are used for `postgres`, `atrium_db`, `openfga_db`, `minikms_db`, Redis, and the CLI helpers that wait on or migrate those databases. Digests are recorded in [packages/deploy/versions.lock.json](./packages/deploy/versions.lock.json) and written to the host `versions.lock.json` during deploy.

miniKMS schema changes run once, as a CLI job (`001` through `007`). They are not part of the miniKMS service command. Atrium applies its database migrations when the task starts (`database.migrations: true`).

The Atrium image has no shell. Deploy copies a static BusyBox binary from `busybox:1.36.1-musl` into the host deploy directory and mounts it at `/busybox` so the `/health` check can run. The copy matches the architecture of the Swarm node that runs deploy.

`docker compose` uses the same Postgres and Redis tags. Compose files do not set Swarm replica counts or rolling-update policy.

## Upgrade / rollback

Upgrade to the running deploy package version:

```bash
bunx @envsync-cloud/deploy@<version> upgrade
```

Upgrade to an exact target:

```bash
bunx @envsync-cloud/deploy@<version> upgrade <version>
```

Blue/green behavior:

- the inactive API slot is updated first
- traffic promotes only after the candidate slot is ready
- the previous API slot stays available for rollback

Manual slot control:

```bash
envsync-deploy promote
envsync-deploy rollback
```

## Backup / restore

Create an encrypted data backup. The default is age. The archive is `envsync-backup-<time>.tar.gz.age`. The identity file is written beside it as `envsync-backup-<time>.identity` and is not inside the archive. Keep that identity file with your other operator secrets. The file mode is `0600`.

A data backup does not include the miniKMS root key, session-signing key, or private PEMs. Those stay in a separate key bundle. The archive manifest records that keys were excluded.

```bash
envsync-deploy backup
envsync-deploy export-keys
```

`export-keys` writes `envsync-keys-<time>.tar.gz.age` (mode `0600`) and a separate identity file (mode `0600`). Store the bundle and its identity offline, apart from the data backup. Optional `backup.recipients` in the deploy config adds extra age recipients. Pass `--output` and `--identity` to choose the paths. `--dry-run` prints paths only.

To put keys inside a data backup anyway, pass `--include-keys`. That still requires age encryption.

`backup.encrypted` defaults to `true`. An unencrypted `.tar.gz` is refused. To write one anyway, set `backup.encrypted: false` in the deploy config and pass the insecure flag:

```bash
envsync-deploy backup --insecure-unencrypted
```

A normal backup also encrypts any older `envsync-backup-*.tar.gz` files in the output directory and removes the unencrypted copies. Each of those gets its own `.identity` file beside the new `.age` archive. The same run seals unencrypted `envsync-db-preupgrade-*.dump` files and deletes upgrade snapshots older than `upgrade.snapshot_retention_days` (default 7).

Upgrade snapshots are age-encrypted after `pg_dump` (file mode `0600`, directory mode `0700`). A successful upgrade deletes the snapshot and its identity.

Restore an encrypted archive. If the identity file is next to the archive, you can omit `--identity`. When the data backup excluded keys, pass the export-keys bundle. Restore fails if those keys are in neither the archive nor the bundle.

```bash
envsync-deploy restore /path/to/envsync-backup.tar.gz.age \
  --identity /path/to/envsync-backup.identity \
  --keys /path/to/envsync-keys.tar.gz.age \
  --keys-identity /path/to/envsync-keys.identity
```

Restore and start services immediately:

```bash
envsync-deploy restore /path/to/envsync-backup.tar.gz.age --keys /path/to/envsync-keys.tar.gz.age --deploy
```

## Troubleshooting / health

Human-friendly health view:

```bash
envsync-deploy health
```

Machine-readable health:

```bash
envsync-deploy health --json
```

The health output shows:

- bootstrap state
- active and rollback API slots
- service health for API, web, and observability
- first organization readiness
- public URLs

## Local smoke for maintainers

Before publishing deploy package changes from the monorepo:

```bash
bun run selfhost:smoke:oss
```

## Related paths

- [packages/deploy](./packages/deploy) — public OSS CLI (`@envsync-cloud/deploy`)
- [packages/deploy-cli](./packages/deploy-cli) — enterprise sources published as `@envsync-cloud/deploy-enterprise`
- [docker/atrium](./docker/atrium) — Atrium config, clients, and branding

## Atrium tenant backfill

EnvSync is the source of truth for tenants and memberships. Sync runs from EnvSync to Atrium. The backfill links each existing tenant, then each active member who already has a directory user id (`users.auth_service_id`). It does not create directory users. A member with no directory id is counted as a skip. People get that id when EnvSync creates their account. An inactive member who is still listed in Atrium is counted as a removal. A listed role that does not match EnvSync is counted as a role update. Run the backfill from `packages/envsync-api`, with the API process environment already loaded. Do not put secrets on the command line.

The default is a dry-run. It prints counts and hashed ids. It does not write the EnvSync database and it does not create or update Atrium organizations or memberships. It may `POST /oauth/token` so those reads can authenticate.

```bash
cd packages/envsync-api
bun run atrium:backfill
bun run atrium:backfill -- --org <tenant-id>
bun run atrium:backfill -- --batch-size 25 --delay-ms 200
```

On a production host, read the dry-run counts before any write. `--apply` creates and updates Atrium organizations and memberships and writes the EnvSync link rows. Run `--apply` on production only after Jyotirmoy approves that write.

```bash
bun run atrium:backfill -- --apply
bun run atrium:backfill -- --org <tenant-id> --apply
```

The summary line looks like this. `creates` is new Atrium organizations plus member adds. `updates` is slug links, profile repairs, member role updates, and member removals. A second run after a clean apply reports `creates=0` and `updates=0`.

```text
atrium-org-backfill mode=dry-run batch_size=25 delay_ms=200 org=all after_org=none
org id=0123456789ab action=create_atrium_org
member org=0123456789ab user=abcdefabcdef action=add
summary creates=2 updates=0 skips=1 create_atrium_org=1 link_by_slug=0 already_linked=0 update_profile=0 member_add=1 member_remove=0 member_role_update=0 member_already_linked=0 member_skipped_no_atrium_user=1 member_skipped_inactive=0 org_skipped=0 member_skipped_org=0 conflicts=0 failures=0 pages=1 orgs=1
```

Ids in the log are the first 12 hex characters of SHA-256. The log does not include email addresses, tokens, or secrets.

Flags: `--batch-size` (default 25), `--delay-ms` (default 200, the gap between Atrium management HTTP calls), `--rps` (requests per second; when both are set, the slower rate wins), `--org`, `--after-org`. `--delay-ms 0` turns the gap off.

Exit 0 when the summary has no conflicts and no failures. Exit 1 when a failure remains. Exit 2 when a conflict remains (this is checked first). A conflict means the Atrium organization is already linked to another tenant, or a stored Atrium organization id was not found. The other tenant is left as it is. A missing stored id is not replaced by a slug lookup or a new organization.

Resume by re-running the same command. Work that is already linked is skipped, including after a crash or a failed tenant. Failed tenants are retried. There is no checkpoint file. `--after-org <tenant-id>` starts the scan after that id in ascending id order. It does not retry tenants that sort earlier, so a full re-run is the way to finish a failed tenant.

Confirm idempotence with a second apply. The second summary has `creates=0` and `updates=0`, and the process exits 0.

```bash
bun run atrium:backfill -- --apply
bun run atrium:backfill -- --apply
```

Rollback of the EnvSync side is deleting that tenant's rows in `atrium_org_link` and `atrium_org_member_link`, or running migration `042` down. MCP then treats the Atrium organization as unlinked. Deleting those rows does not delete the Atrium organization. Tenant deletion in the API calls `DELETE /api/orgs/{id}` with the stored Atrium id. Member removal and a role change call the member routes. The backfill itself does not delete a `delete_pending` tenant. Those rows stay skipped until the API retry worker runs. The worker also finishes member rows left `unsupported` by an older process that had no removal route. It selects those by the stored error text, applies member changes before organization deletes in the same pass, and records a member removal as done when the organization link is already `deleted`.

An Atrium access token for MCP has to belong to an active EnvSync member of the linked tenant. Deactivating or removing the member returns 403 on the next request. `MCP_MEMBER_INACTIVE` means the membership exists and is turned off. `MCP_NOT_A_MEMBER` means there is no membership row. Agent tokens are not checked this way. This backfill also removes a deactivated member from Atrium when that member is still listed there, and it updates a role that no longer matches.

## Enterprise license (self-host)

Enterprise self-host requires a valid license install (entitlement JWT and/or certificate bundle under the paths configured by deploy). Verify with the enterprise deploy CLI and license controls in the dashboard (`/organisation/license`). Hosted SaaS uses platform billing instead of customer-side license files.
