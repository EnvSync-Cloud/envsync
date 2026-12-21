---
name: edition-policy
description: Edition, deployment mode, entitlements, and org-create channel rules. Use when touching env config, license or entitlement logic, multi-org limits, org creation, self-host behavior, or changes that must work across Hosted / self-host OSS / self-host Enterprise.
---

# Edition Policy

Product matrix: [EDITIONING.md](../../../EDITIONING.md). Policy source of truth: `packages/envsync-api/src/services/edition-policy.service.ts`.

## Configuration

- `ENVSYNC_EDITION` (`oss` | `enterprise`) is **required — no default**. Docker, deploy, and `.env.example` must set it explicitly.
- `ENVSYNC_DEPLOYMENT_MODE` (`hosted` | `selfhosted`) is optional; unset maps OSS → `selfhosted`, enterprise → `hosted` in `EditionPolicyService`. Self-host enterprise installs **must** set `selfhosted`, or they behave as Hosted.
- Entitlements are verified when `ENVSYNC_LICENSE_ENFORCEMENT=true`; license modes: `none | lease | certificate | entitlement` (`ENVSYNC_LICENSE_MODE`, certificate default). Entitlement JWTs verify against configured public keys (`ENVSYNC_LICENSE_TRUSTED_KEYS` / `..._PUBLIC_KEY_*`).

## Rules

- **Multi-org** comes from entitlement claims. `ENVSYNC_MAX_ORGS` is ignored unless `ENVSYNC_MAX_ORGS_SUPPORT_OVERRIDE=true` (stranded support installs only). Self-host EE adds orgs via CLI + entitlement — not cookie sessions.
- **Org-create channels** are enumerated in `OrgProvisionSource` (hosted_signup, hosted_dashboard, hosted_ops, selfhost_bootstrap, selfhost_cli, dev). Self-host **web** never creates organizations, any edition. Org create API is `POST /auth/create-organization` only.
- **Feature gates** — core gates (entitlement, license-state, lock middleware) stay in `envsync-api`; EE features register via the manage modules. Gate platform/flag-only UI in the parent before mounting or fetching; verify both states.
- **Vocabulary** — **Organization** is the tenant boundary (DB `orgs`); "workspace" is deprecated; Project/App is the work unit (`product-copy` skill).

## Runtime matrix before merging

Verify platform vs self-hosted, edition, flag on/off, license state, and permissions. When relaxing a guard, subtract only the exact condition — never the whole check. Self-host checklist: [SELFHOSTING.md](../../../SELFHOSTING.md); per-edition deploys: [DEPLOY.md](../../../DEPLOY.md).
