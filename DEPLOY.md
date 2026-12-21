# Deploying EnvSync (all editions)

This guide covers **how to deploy** EnvSync for every product edition:

| Edition | Mode | Who deploys | Tooling |
|---------|------|-------------|---------|
| **Hosted Enterprise** | SaaS multi-tenant | EnvSync platform operators | Cloudflare frontend workflow and operator Compose on the API host |
| **Self-host OSS** | Single-org | Customer / operator | `@envsync-cloud/deploy` (`envsync-deploy`) |
| **Self-host Enterprise** | Licensed self-host | Customer / operator | `@envsync-cloud/deploy-enterprise` (`envsync-deploy-enterprise`) |

Production Compose (`docker-compose.prod.yaml`) does not mount `docker/minikms/*.dev.pem` and does not fill in default passwords or client secrets. Copy `.env.prod.example` to `.env`, set every blank password, client secret, and key path, then start Compose. It exits with the missing variable name when one of those values is empty. Point `ATRIUM_CONFIG_PATH` and `ATRIUM_CLIENTS_PATH` at operator files (see `docker/atrium/config.prod.example.yaml` and `docker/atrium/clients.prod.example.json`), not the local Atrium config or `clients.json`.

miniKMS TLS is required when `NODE_ENV` is not `development`. Set `MINIKMS_TLS_ENABLED=true` and provide CA and client certificate material. `MINIKMS_TLS_INSECURE=true` is honored only when `NODE_ENV=development`. Files named `*.dev.pem` under `docker/minikms/` are development and test fixtures: [docker/minikms/README.md](./docker/minikms/README.md).

The API client certificate must have the common name `envsync-api`, or a DNS
SAN of that name. `CreateOrgCA` rejects a verified certificate with another
identity. The deploy CLI issues the certificate with that common name. If you
supply `MINIKMS_GRPC_CLIENT_CERT_PATH` yourself and the certificate uses
another name, reissue it before you upgrade miniKMS.

Edition matrix and package graph: [EDITIONING.md](./EDITIONING.md).  
OSS-focused long form (legacy title): [SELFHOSTING.md](./SELFHOSTING.md).  
Agent product facts: [AGENTS.md](./AGENTS.md).

---

## Architecture constants (all editions)

- **One API process** serves product routes at `/api/*`.
- **Enterprise manage** (when edition/modules allow) is on the **same** process at `/api/v1/manage/{module}/...` — license, integrations, rotation, OIDC/SAML, dynamic secrets, log forwarding.
- **No** separate `envsync-management-api` process and **no** `manage-api.*` public host.
- **One OpenAPI** document: `GET /openapi` (docs UI: `/docs`).
- **SDKs:** `@envsync-cloud/envsync-ts-sdk` and `envsync-go-sdk` only — set base URL to the **API origin** (not a manage host).
- **Dashboard:** single shell `envsync-web`; Enterprise/Hosted builds inject `envsync-enterprise-web`. There is no management SPA.

```text
Browser / CLI / SDKs
        │
        ▼
   api.<domain>  ── /api/*              (product)
                 └── /api/v1/manage/*   (Enterprise only)
   t.<domain>    ── /ph/*               (PostHog first-party proxy)
                 └── /obs/*             (OTLP first-party proxy)
   app.<domain>  ── dashboard
   auth.<domain> ── Atrium
```

---

## 1. Hosted Enterprise (SaaS)

### Audience

Platform operators running EnvSync Cloud (multi-org, public signup, platform billing).

### Hybrid topology (recommended)

Most Hosted installs split **frontend** and **API/data plane**:

```text
                    Cloudflare
         ┌─────────────┴─────────────┐
         ▼                           ▼
   app.* / marketing              (static / Workers)
   envsync-web build:hosted       envsync-landing
         │                           │
         │  browser → API (CORS + cookies / OIDC)
         └─────────────┬─────────────┘
                       ▼
              Your API host (VPS / k8s)
         Traefik → api.*  / mcp.*  / t.*  / auth.*  / obs.*  / s3.*
         envsync-api (+ manage /api/v1/manage)
         envsync-mcp (same image, entrypoint.mcp.ts) at mcp.*
         Postgres, Redis, Atrium, OpenFGA, miniKMS, RustFS, …
```

| Surface | Where it runs | How you deploy |
|---------|---------------|----------------|
| Dashboard | **Cloudflare** | `.github/workflows/deploy-fe.yaml` → `build:hosted` + Wrangler |
| Landing | **Cloudflare** | same workflow, `envsync-landing` job |
| API + infra | **Your server** | Swarm stack / compose (or `envsync-deploy*` for full self-host; for Hosted often monorepo-managed stack) |
| Auth (Atrium) | **Your server** (or managed IdP) | Behind `auth.<domain>` |

**Do not** put the React apps on the VPS if CF is the source of truth for UI. Swarm may still run a `web_nginx` service for self-host; for Hosted hybrid you can leave it unused or remove it and point DNS only at CF.

#### DNS example

| Host | Target |
|------|--------|
| `app.envsync.example` | Cloudflare (Workers/Pages) |
| Apex / marketing | Cloudflare (landing) |
| `api.envsync.example` | VPS A-record / LB → Traefik |
| `mcp.envsync.example` | VPS → Traefik → MCP process (`/`, `/mcp`, `/token_vault`) |
| `t.envsync.example` | VPS → Traefik → API `/ph` (PostHog) and `/obs` (OTLP) |
| `auth.envsync.example` | VPS → Atrium |
| `obs.` / `s3.` | VPS (optional) |

#### CF web build / runtime

```bash
# CI (already in deploy-fe.yaml)
bun run --filter envsync-web build:hosted
# secrets: VITE_API_BASE_URL=https://api.<domain>
#          VITE_SERVER_LICENSE=enterprise
```

Runtime config served to the browser (or baked at build):

```js
{
  apiBaseUrl: "https://api.<domain>",
  appBaseUrl: "https://app.<domain>",
  authBaseUrl: "https://auth.<domain>",
  managementApiUrl: "https://api.<domain>/api/v1/manage",
  edition: "enterprise",
  dashboardVariant: "enterprise",
  managementEnabled: true,
  deploymentMode: "hosted",
  canCreateOrganization: true
}
```

#### API host env (Hosted policy)

Same table as below, plus CORS/cookie origins must include CF app/landing URLs:

- `DASHBOARD_URL=https://app.<domain>`
- `LANDING_PAGE_URL=https://<marketing-domain>`
- Atrium web redirect / callback URLs must use **API** callback + **CF app** callback (not localhost)

#### Migrate off legacy management-api container

Older stacks may still run `envsync-management-api` on port 4001. Current product:

1. Use **enterprise API image** (`envsync-api-enterprise`) with manage at `/api/v1/manage`.
2. Stop/remove the separate management-api service.
3. Point CF `managementApiUrl` at `https://api.<domain>/api/v1/manage` only.

### Policy env (API)

| Variable | Value |
|----------|--------|
| `ENVSYNC_DEPLOYMENT_MODE` | `hosted` |
| `ENVSYNC_EDITION` | `enterprise` |
| `ENVSYNC_LANDING_ENABLED` | `true` |
| `ENVSYNC_MANAGEMENT_ENABLED` | `true` |
| `ENVSYNC_LICENSE_ENFORCEMENT` | typically `false` (platform billing, not customer cert files) |
| `ENVSYNC_MAX_ORGS` | unset (unlimited Hosted multi-org via policy) |
| `DASHBOARD_URL` | Hosted app origin |
| `LANDING_PAGE_URL` | Hosted landing origin |
| `MANAGEMENT_API_URL` | `{API origin}/api/v1/manage` |
| `MINIKMS_DPOP_MODE` | `monitor` during the hosted watch. Leave self-host at `off`. Do not set `enforce` in this step. |

Do **not** mount customer entitlement PEMs on Hosted API for product multi-org.

### Images / artifacts

| Artifact | Notes |
|----------|--------|
| API | Enterprise-capable image (monorepo `docker/api-enterprise.Dockerfile` / `envsync-api-enterprise` tag) with manage modules |
| Web | **`build:hosted`** (or `build:enterprise`) — **never** `build:oss` for Hosted CF |
| Landing | `envsync-landing` on Cloudflare (Hosted-only) |

CI reference: `.github/workflows/deploy-fe.yaml` must use `bun run --filter envsync-web build:hosted`.  
Boundary CI fails Hosted FE if it uses OSS build.

### Release deploy

A tag push (`vX.Y.Z`) runs `.github/workflows/release.yml`. That workflow
publishes the CLI, packages, and images first. The **Deploy production** job
then waits for a reviewer on the GitHub `production` environment. Nothing in
that job runs until the deployment is approved.

After approval, the job does three things in order:

1. Run `envsync-deploy-enterprise backup` on the API host. The command stops
   the Swarm stack, writes an age-encrypted archive, and starts the current
   release again.
2. Upload that archive, its age identity, and the manifest to Cloudflare R2.
   The object prefix is `envsync/production/<tag>/` unless
   `CLOUDFLARE_R2_PREFIX` is set.
3. Install `@envsync-cloud/deploy-enterprise` at the tag on the host, run
   `upgrade` for that version, then dispatch `deploy-fe.yaml` for the same tag
   and wait for the hosted dashboard and landing deploy.

Store these on the `production` environment. The workflow fails closed when
one is missing.

| Secret | Use |
|--------|-----|
| `PROD_SSH_HOST` | API host name |
| `PROD_SSH_USER` | SSH user with passwordless `sudo` |
| `PROD_SSH_KEY` | Private key for that user |
| `CLOUDFLARE_R2_ACCOUNT_ID` | Cloudflare account that owns the bucket |
| `CLOUDFLARE_R2_ACCESS_KEY_ID` | R2 S3 access key |
| `CLOUDFLARE_R2_SECRET_ACCESS_KEY` | R2 S3 secret |
| `CLOUDFLARE_R2_BUCKET` | Bucket name |
| `CLOUDFLARE_R2_PREFIX` | Optional key prefix |

The host's root npm config must already be able to read
`@envsync-cloud/deploy-enterprise` from GitHub Packages. Add at least one
required reviewer on the `production` environment. Without a reviewer, GitHub
does not pause the job. Allow tag names that match `v*`, or leave the
deployment branch policy empty so tag pushes can deploy.

### Runtime config (web)

```js
// illustrative — values from deploy secrets / CF env
{
  apiBaseUrl: "https://api.envsync.cloud",
  appBaseUrl: "https://app.envsync.cloud",
  managementApiUrl: "https://api.envsync.cloud/api/v1/manage",
  edition: "enterprise",
  dashboardVariant: "enterprise",
  managementEnabled: true,
  deploymentMode: "hosted",
  canCreateOrganization: true
}
```

### Org create

- Dashboard / landing: **Organization** create allowed (`POST /auth/create-organization`).
- No self-host setup-token path required for Hosted first org.

### Cutover checklist (high level)

1. Set Hosted API env (table above) before traffic.
2. Deploy API image with enterprise modules.
3. Deploy web with `build:hosted` + `envsync-enterprise-web` path filters.
4. Deploy landing separately.
5. Verify `/health`, `/openapi` (manage tags present), dashboard Integrations/License/Sync pages.

---

## 2. Self-host OSS

### Audience

Operators on a single public Linux host (Ubuntu/Debian) with Docker Swarm.

### Tooling

```bash
# Install
npm i -g @envsync-cloud/deploy
# or one-shot
npx @envsync-cloud/deploy --help

# Binary name
envsync-deploy
```

Package: public MIT `@envsync-cloud/deploy` (engine in `packages/deploy`).  
Does **not** pull enterprise packages or spawn `deploy-enterprise`.

### Requirements

- Swarm manager node, sudo/root
- Public DNS for `app`, `api`, `auth` (and optional `obs`, `s3`, `console.s3`)
- Ports `80` / `443` free
- Exact release version to pin

### DNS

| Host | Role |
|------|------|
| `app.<root>` | Dashboard |
| `api.<root>` | Product API only (no manage modules on OSS) |
| `auth.<root>` | Atrium |
| `obs.<root>` | Observability (if enabled) |
| `s3.<root>` / `console.s3.<root>` | Object storage |

No landing host. No `manage-api` host.

### Install flow

```bash
# 1. Host prep (Docker, Swarm, packages)
npx @envsync-cloud/deploy preinstall

# 2. Write /etc/envsync/deploy.yaml (edition forced OSS by package)
npx @envsync-cloud/deploy setup

# 3. Destructive infra bootstrap + secrets/state
npx @envsync-cloud/deploy bootstrap
# automation:
# npx @envsync-cloud/deploy bootstrap --force

# 4. Roll out pinned release (blue/green API)
npx @envsync-cloud/deploy deploy
```

Status with no subcommand: `envsync-deploy` shows bootstrap state and next step.

### First organization (required)

Self-host has **no** public signup and **no** dashboard “Create organization”.

Setup token: `/etc/envsync/setup.token` (generated by deploy).

```bash
envsync-deploy org create --interactive

# or non-interactive
envsync-deploy org create \
  --name "Acme" \
  --email "admin@example.com" \
  --password 'Str0ng!Pass'

envsync-deploy org status
envsync-deploy health --json   # first_org.ready
```

OSS: **at most one** organization forever (via product policy).

### Runtime policy (API)

| Variable | Value |
|----------|--------|
| `ENVSYNC_DEPLOYMENT_MODE` | `selfhosted` |
| `ENVSYNC_EDITION` | `oss` |
| `ENVSYNC_LANDING_ENABLED` | `false` |
| `ENVSYNC_MANAGEMENT_ENABLED` | `false` |
| `ENVSYNC_LICENSE_ENFORCEMENT` | `false` / mode `none` |

Images: OSS web static (`envsync-web-oss-static`), standard API image **without** proprietary modules.

### Day-2 ops

```bash
# Upgrade (pin version of the deploy package + release)
bunx @envsync-cloud/deploy@<version> upgrade
bunx @envsync-cloud/deploy@<version> upgrade <version>

envsync-deploy promote
envsync-deploy rollback

envsync-deploy backup
envsync-deploy restore /path/to/envsync-backup.tar.gz.age --identity /path/to/envsync-backup.identity
envsync-deploy restore /path/to/envsync-backup.tar.gz.age --deploy

envsync-deploy health
envsync-deploy health --json
```

Blue/green: inactive API slot updates first; promote only when healthy; previous slot kept for rollback.

### Swarm service topology

Self-host Swarm runs two miniKMS replicas. They share one Postgres service and one Redis service. Each database service is one container with a data volume. miniKMS and Atrium update start-first and roll back automatically when a new task fails its healthcheck. Atrium stays at one replica. API blue/green is the API slot pair.

Postgres is pinned to `postgres:17.12` and Redis to `redis:7.4.12` on every database service and CLI helper. Recorded digests live in `packages/deploy/versions.lock.json`.

### Infra logs to ClickStack

The stack ships every container's logs to ClickStack through `otel-agent`, which runs as a Swarm **global** service (`deploy.mode: global`) so every manager and worker node collects its own containers.

- `otel-agent` mounts `/var/lib/docker/containers` and `/var/run/docker.sock` read-only and tails the Docker `json-file` logs (`filelog/docker` with the Docker JSON parser) alongside the existing OTLP receivers. App traces, metrics, and logs keep flowing through the same collector.
- Log records are enriched with Swarm metadata before export: `service.name` from the Docker Swarm service label (falling back to the container name, then the container id), `host.name` from the node, and `deployment.environment`.
- A `transform/redact_secrets` processor scrubs secret-shaped values (`API_KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `Bearer `, private key headers) from log bodies and auth attributes before anything reaches ClickStack.
- Every service logs with the `json-file` driver and rotation (`max-size: 10m`, `max-file: 3`), so node disks stay bounded if ClickStack is temporarily unreachable.
- Export is OTLP/HTTP to the in-stack ClickStack (`http://clickstack:<otlp-http-port>`). For an external ClickStack set `CLICKSTACK_OTLP_ENDPOINT` and `CLICKSTACK_INGEST_KEY` in `deploy.env` (see `.env.prod.example`); the ingest key is rendered into `otel-agent.yaml` as the `Authorization` header, so that file is written with restricted permissions. Production Compose (`docker-compose.prod.yaml`) mounts `docker/otel-agent/otel-agent-config.yaml`, which carries the same log pipeline.

Verify after deploy:

```bash
docker service ls | grep otel-agent        # one task per Swarm node
docker service logs <stack>_otel-agent    # tailing container logs and exporting
```

Then query the shipped logs in the ClickStack UI (`CLICKSTACK_URL`) or through the ClickStack MCP — for example by `service.name` (`envsync-api`, `minikms`) or `host.name`. Local development mirrors this: `bun run clickstack:sync` renders `docker/otel-agent/otel-agent-config.local.yaml` from its template with the same pipeline.

### Maintainer smoke (monorepo)

```bash
bun run selfhost:smoke:oss
```

---

## 3. Self-host Enterprise

### Audience

Operators deploying licensed Enterprise on their own Swarm host.

### Tooling

```bash
# Private GitHub Packages (auth required)
npm i -g @envsync-cloud/deploy-enterprise --registry=https://npm.pkg.github.com
envsync-deploy-enterprise --help
```

Thin entry over the OSS engine: forces `ENVSYNC_DEPLOY_FORCE_EDITION=enterprise`.  
Sources: `packages/deploy-cli` → published as `@envsync-cloud/deploy-enterprise`.

**Never** use public `@envsync-cloud/deploy` alone for a full EE install (wrong edition force + OSS image set).

### Flow (same shape as OSS)

```bash
envsync-deploy-enterprise preinstall
envsync-deploy-enterprise setup      # edition enterprise in deploy.yaml
envsync-deploy-enterprise bootstrap  # --force for automation
envsync-deploy-enterprise deploy
```

### DNS

Same hosts as OSS. **API host** also serves manage:

```text
https://api.<root>/api/...
https://api.<root>/api/v1/manage/...
```

Frontend runtime:

```json
"managementApiUrl": "https://api.<root>/api/v1/manage"
```

### Images / stack differences vs OSS

| Component | Enterprise self-host |
|-----------|----------------------|
| API | `ghcr.io/envsync-cloud/envsync-api-enterprise:<version>` (bundles manage modules) |
| Web | Enterprise static dashboard (`envsync-web-static` / `build:enterprise`) |
| Landing | **Not** deployed |
| License volume | Mount under `/etc/envsync/license` (cert/JWT paths from deploy) |
| Manage service | **None** (routes on API) |

### Runtime policy (API)

| Variable | Value |
|----------|--------|
| `ENVSYNC_DEPLOYMENT_MODE` | **`selfhosted`** (required — missing defaults enterprise→hosted policy) |
| `ENVSYNC_EDITION` | `enterprise` |
| `ENVSYNC_MANAGEMENT_ENABLED` | `true` |
| `ENVSYNC_LANDING_ENABLED` | `false` |
| `ENVSYNC_LICENSE_ENFORCEMENT` | `true` |
| `ENVSYNC_LICENSE_MODE` | `certificate` / entitlement as configured |
| License paths | e.g. bundle/cert/key/root CA under `/etc/envsync/license/` |
| `MANAGEMENT_API_URL` | `https://api.<root>/api/v1/manage` |

### License

- Install entitlement JWT and/or certificate material via deploy / operator process (private license-server signs entitlements; **keys never in the public monorepo**).
- Dashboard: **Organization → License** (`/organisation/license`) — activate / verify against manage routes.
- Multi-org on self-host EE: **only** via deploy CLI `org create` when entitlement `max_orgs` allows — **never** via web.

### First and further orgs

```bash
# First org (required)
envsync-deploy-enterprise org create --interactive

# Further orgs only if license claims allow
envsync-deploy-enterprise org create --name "Second" --email "..." --password '...'

envsync-deploy-enterprise org status
envsync-deploy-enterprise health --json
```

### Day-2

Same subcommands as OSS (`upgrade`, `promote`, `rollback`, `backup`, `restore`, `health`) via `envsync-deploy-enterprise`. The Swarm service topology above applies to Enterprise self-host as well: two miniKMS replicas, one Atrium replica, start-first updates with automatic rollback, and the same pinned Postgres and Redis tags.

---

## 4. Side-by-side comparison

| Concern | Hosted | Self-host OSS | Self-host Enterprise |
|---------|--------|---------------|----------------------|
| Deploy CLI | Platform CI/CD | `envsync-deploy` | `envsync-deploy-enterprise` |
| `ENVSYNC_DEPLOYMENT_MODE` | `hosted` | `selfhosted` | `selfhosted` |
| `ENVSYNC_EDITION` | `enterprise` | `oss` | `enterprise` |
| API image | Enterprise modules | OSS / no EE package | `envsync-api-enterprise` |
| Web build | `build:hosted` | `build:oss` | `build:enterprise` |
| Landing | Yes (Cloudflare) | No | No |
| `/api/v1/manage` | Yes | No | Yes |
| Dashboard create org | Yes | No | No |
| First org | Landing / dashboard | Deploy `org create` | Deploy `org create` |
| Further orgs | Dashboard | Never | CLI + `max_orgs` claim |
| License | Platform billing | N/A | Cert / entitlement JWT |
| Public signup | Yes | No | No |

---

## 5. Local development (not production)

Monorepo root — **not** a substitute for Swarm deploy. `docker compose up` uses `docker-compose.yaml`, which may mount `docker/minikms/*.dev.pem`. Those files stay on the local and CI path only. Local Compose and `docker-compose.prod.yaml` pin Postgres to `postgres:17.12` and Redis to `redis:7.4.12`. They do not set Swarm replica counts.

```bash
cp .env.example .env
bun install
docker compose up -d
bun run cli init
bun run clickstack:sync
bun run dev
```

| Service | Local URL |
|---------|-----------|
| Dashboard | `http://app.lvh.me:8001` |
| API | `http://api.lvh.me:4000` |
| Manage (if EE enabled locally) | `http://api.lvh.me:4000/api/v1/manage/...` |
| Atrium | `http://auth.lvh.me:8080` |

Defaults often favor Hosted-like enterprise for DX. For self-host policy locally set:

```bash
ENVSYNC_DEPLOYMENT_MODE=selfhosted
ENVSYNC_EDITION=oss   # or enterprise
```

---

## 6. Common pitfalls

1. **Self-host EE without `ENVSYNC_DEPLOYMENT_MODE=selfhosted`** — policy behaves like Hosted multi-org.
2. **Hosted web built with `build:oss`** — Integrations / License / Sync pages missing.
3. **Pointing clients at a manage-api host or `:4001`** — obsolete; use API origin + `/api/v1/manage`.
4. **Using management SDKs** — removed; use core TS/Go SDKs.
5. **Dashboard org-create on self-host** — blocked by product policy; use deploy `org create`.
6. **OSS deploy package for full EE** — wrong edition force and image plan.

---

## 7. Related packages

| Path / package | Role |
|----------------|------|
| `packages/deploy` | OSS deploy engine + public npm package |
| `packages/deploy-cli` | EE thin entry → private `deploy-enterprise` |
| `packages/deploy-core` | Topology / runtime-env planning |
| `docker/api-enterprise.Dockerfile` | EE API image (core + manage modules) |
| `packages/envsync-api` | API process |
| `packages/envsync-enterprise` | Proprietary manage modules |
| `packages/envsync-enterprise-web` | EE dashboard modules |
| Private `license-server` repo | Entitlement signing (keys never in monorepo) |

---

## 8. Quick decision tree

```text
Deploying EnvSync Cloud SaaS?
  └─ Hosted Enterprise (section 1) — platform CI + build:hosted

Customer self-host, open-source only?
  └─ Self-host OSS (section 2) — envsync-deploy

Customer self-host with paid Enterprise license?
  └─ Self-host Enterprise (section 3) — envsync-deploy-enterprise
       + license files + api-enterprise image
```
