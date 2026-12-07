# Post-Quantum Hybrid Migration

| Field | Value |
| --- | --- |
| Status | Draft |
| Date | 2026-12-07 |
| Author | EnvSync engineering |
| Planning source | DEV-146 |
| Repos inventoried | EnvSync monorepo (`github.com/EnvSync-Cloud/envsync`, tree at `544a7282`, release `0.27.0-rc.23`) and mini KMS (`github.com/EnvSync-Cloud/minikms`, `origin/dev` at `cffb238`, `v0.2.0-rc.16`) |
| Scope of this document | Design only. No code, schema, flag, or dependency change is made here. |

## Overview

EnvSync stores environment variables, secrets, and several other long-lived blobs through mini KMS. mini KMS applies an asymmetric wrap and then an AES-256-GCM envelope. The asymmetric wrap in the vault write path is ECIES on P-384 (`internal/crypto/ecies.go`). A second ECDH wrap (member curve, normally P-256) protects copies of the organization CA private key. Separately, the EnvSync API encrypts project secrets to an application RSA-3072 key before that vault write.

This design moves **new** key-agreement and wrap operations that mini KMS owns onto one hybrid KEM: **X25519 + ML-KEM-768, combined as X-Wing**, then the existing AES-256-GCM data encryption in `internal/crypto/aes256gcm.go`. Classical blobs keep decrypting. With the new mode unset, behavior stays the classical path that ships today. Signatures, DPoP, JWT, and TLS stay on their current algorithms until a later phase. EnvSync API, CLI, and SDKs do not grow a second hybrid implementation for the vault path; they keep calling mini KMS.

The v1 KEM implementation is Cloudflare CIRCL `github.com/cloudflare/circl/kem/xwing` at module `github.com/cloudflare/circl` **v1.6.5** (2026-08-05). That tag's `go.mod` says `go 1.25.0`. mini KMS therefore moves to **Go 1.26** (`go 1.26.0`), which is above CIRCL's go line and matches `packages/envsync-cli/go.mod`. The bump is required for this library.

Harvest-now-decrypt-later is the general reason to put long-lived secret material ahead of short-lived proofs and certificates. This document is a migration plan, not a statement about the classical algorithms in current releases.

## Background and motivation

mini KMS is the only process that holds the root key, derives per-organization keys, wraps data-encryption keys, and runs the vault pipeline. The EnvSync API reaches it over gRPC (`packages/envsync-api/src/libs/kms/client.ts`). The product write that operators mean by an "insert" is `VaultEntryService.create` → `KMSClient.vaultWrite` → `VaultService.Write`.

Today that write has three layers, as `VaultService.Write` states in code:

1. **Layer 1**, applied by the API only for some entry types. Environment values are UTF-8 bytes. Secret values are `RSA:` or `HYB:` from `smartEncrypt` (`packages/envsync-api/src/helpers/key-store.ts`). GPG private-key blobs and token-vault session material are also written as bytes.
2. **Layer 2**, inside mini KMS: ephemeral P-384 ECDH to the organization CA public key, HKDF-SHA256, AES-256-GCM. Salt string `envsync-ecies-v1`.
3. **Layer 3**, inside mini KMS: AES-256-GCM under a per-application DEK. The DEK is itself AES-256-GCM-wrapped by an organization key from HKDF-SHA256(root, org id).

The classical KEM is P-384 ECDH, not X25519. X25519 appears in this estate only as libsodium `crypto_box_seal` for the GitHub Actions secret API, and as an OpenPGP curve option. Those are not the vault wrap. The hybrid target is X25519 + ML-KEM-768 (X-Wing), implemented by CIRCL's `xwing` package, which documents that it implements the final version (-05) of draft-connolly-cfrg-xwing-kem. The P-384 organization CA key remains a signature key. A new per-organization X-Wing key is the wrap recipient. See Hybrid design.

DEV-146's planning note budgets about a 3–5% latency increase on an approximately 90 ms insert path. That 90 ms figure is **not** in either repository. The path it matches is the vault insert above. The benchmark section says how to measure it before any flag is turned on.

## Goals and non-goals

### Goals

- Inventory every cryptographic surface in both trees, and mark which ones this migration hybridizes.
- Define one hybrid KEM, one versioned blob layout, and a read path that still opens current blobs.
- Keep the hybrid implementation inside mini KMS.
- Specify a default-off flag whose unset value is classical-only, matching existing `MINIKMS_*` mode flags.
- Order the work: long-lived vault wraps first, then other wraps, then signatures, then protocol and TLS surfaces.
- Define a latency check against the insert path, with a 3–5% p50/p95 budget relative to classical on that same path.

### Non-goals

- No change to classical outputs when the new flag is unset or `off`.
- No post-quantum-only mode in v1.
- No reimplementation of the hybrid in the API, the CLI, the TypeScript SDK, or the Go SDK.
- No change to Layer 1 `RSA:` / `HYB:` or to CLI `SmartDecrypt` in v1.
- No change to DPoP, access-token JWT algorithms, session JWT algorithms, X.509 signature algorithms, SAML, ACME, OpenPGP, or GitHub sealed boxes in v1.
- TLS terminator replacement is out of scope. Public HTTP is terminated by Traefik (Let's Encrypt) or by an external edge. mini KMS terminates only its own gRPC mTLS. This design does not replace Traefik, nginx, or that edge.
- This document does not implement flags, schema, or code, and it does not open follow-up pull requests.

## Inventory

Paths are relative to the repository that owns them. "Hybrid in this migration" means v1 or a named later phase, not a claim that the surface is in the first pull request.

### KEM, key wrap, and envelope encryption

| Surface | Algorithm today | Where | Hybrid here? | Notes |
| --- | --- | --- | --- | --- |
| Vault layer 2 | P-384 ephemeral ECDH, HKDF-SHA256, AES-256-GCM. Output is 97-byte uncompressed point `\|\|` nonce `\|\|` ciphertext `\|\|` tag. Salt `envsync-ecies-v1`, info and AAD are the org id. | mini KMS `internal/crypto/ecies.go` `ECIESEncrypt` / `ECIESDecrypt`; called from `internal/service/vault_service.go` `Write` | **Yes, v1** | This is the per-insert asymmetric wrap. Recipient today is the org CA P-384 public key. |
| Vault layer 3 | AES-256-GCM under a random 32-byte DEK. AAD is `entryType:org:scope:key` or with env type. | `internal/crypto/aes256gcm.go` `Encrypt`; `VaultService.Write` | No (bulk AEAD stays) | The X-Wing shared secret is the key for a new inner AEAD via the same `Encrypt`. The outer DEK wrap stays AES-256-GCM. |
| DEK wrap | AES-256-GCM under HKDF-SHA256(root, org id), AAD `dek:{orgID}` | `internal/keys/app_dek.go` `encryptDEK`; `internal/crypto/hkdf.go` `DeriveOrgMasterKey`; salt `MINIKMS_HKDF_SALT` default `envsync-minikms-v1` | No in v1 | Symmetric wrap of a 32-byte DEK. Stored in `key_versions.encrypted_key` (`migrations/001_initial_schema.sql`). |
| Direct KMS encrypt | Same DEK AES-256-GCM. Ciphertext is base64. Callers that store a string prefix use `KMS:v1:{keyVersionId}:`. | `internal/service/kms_service.go` `Encrypt` | No in v1 | Used for managed private keys, certificate private keys, env history, and change-request cells. Enterprise credential envelopes call `kms.encrypt` and store JSON, not a `KMS:v1:` string. Not a KEM. |
| Org CA and member private keys at rest | AES-256-GCM under the org master key. `encryptOrgCAKey` / `encryptMemberKey` marshal an ECDSA scalar with `MarshalECPrivateKey`. | `internal/service/pki_service.go` | No in v1 | The X-Wing private key uses `crypto.Encrypt` under the same org master key. It does not call `encryptOrgCAKey`. |
| Member wrap of org CA | ECDH on the member curve (P-256 for member certs), HKDF-SHA256 salt `envsync-orgca-wrap-v1`, AES-256-GCM. Ephemeral public key and wrapped key stored separately. | `internal/crypto/ecies.go` `WrapKeyForMember`; `internal/keys/orgca_wrap.go`; table `org_ca_wraps` in `migrations/002_vault_storage.sql` | **Later, not v1** | Not on the insert hot path. Legacy ECIES and any future client-side decrypt still need this wrap of the org CA private key. Hybrid rows do not treat that wrap as an X-Wing key. |
| Root key | 256-bit value, hex, from `MINIKMS_ROOT_KEY` or `MINIKMS_ROOT_KEY_FILE`. Not written to the database. | `internal/keys/root_key.go` (loaded in `cmd/minikms/main.go`) | No | Rotation already exists: `cmd/minikms-rewrap`. |
| Escrow | Shamir over GF(256), default 3-of-5. Shares sealed with a separate 32-byte AES-256-GCM key. | `internal/crypto/shamir.go`; `internal/escrow/manager.go`; `MINIKMS_ESCROW_ENABLED` default false | No | Seal key is required to be independent of the root key. |
| Layer 1 application secret | RSA-3072 OAEP-SHA256 if the UTF-8 value is ≤ 150 bytes (`RSA:`). Otherwise AES-192-GCM whose 24-byte key is OAEP-wrapped (`HYB:`). | EnvSync `packages/envsync-api/src/helpers/key-store.ts` `smartEncrypt`; CLI mirror `packages/envsync-cli/internal/utils/rsa.go` `SmartDecrypt` | **Not in v1** | CLI decrypts this layer locally for non-managed inject. A hybrid here would be a second implementation outside mini KMS. |
| Secret history rows | The caller string is inserted into `secret_store_pit_change_request`. Where the caller ran `smartEncrypt`, that string is `RSA:` / `HYB:`. | `packages/envsync-api/src/services/secret_store_pit.service.ts` `createSecretStorePiT`. Every caller of that method: `secret.controller.ts` (`createSecret`, `updateSecret`, `deleteSecret`, `batchCreateSecrets`, `batchUpdateSecrets`, `batchDeleteSecrets`, `rollbackSecretsToPitId`, `rollbackSecretsToTimestamp`, `rollbackSecretVariableToPitId`, `rollbackSecretVariableToTimestamp`), `change_request_apply.ts`, and `packages/envsync-api/scripts/cli.ts` | **v1 adjacent, classical seal only** | Env history already uses mini KMS (`envpit:v1:`). Secret history does not. The proposed seal wraps the string the caller already passes, via `KMSService.Encrypt`, with no prefix check inside `createSecretStorePiT`. The seed script stores `definition.value` / `existing.value` with no `smartEncrypt`. Delete stores the current vault cell, which may be plaintext. |
| Env history | AES-256-GCM via `batchEncrypt`, prefix `envpit:v1:{keyVersionId}:`, AAD `env-pit:${orgId}:${appId}:${envTypeId}:${key}` | `packages/envsync-api/src/helpers/env-pit-value.ts` | No new algorithm | Legacy rows without the prefix stay readable and are not rewritten. |
| Change-request cells | Inner `smartEncrypt` for secret items, then `KMS:v1:` via `sealChangeRequestValue` | `change_request.service.ts`, `change_request_crypto.ts` | No new algorithm in v1 | Follows whatever `KMSService` does. |
| Managed app private key | `KMS:v1:` around the RSA PEM, AAD `app:{org}:{app}:managed-private-key` | `key-store.ts` `wrapManagedPrivateKey` | No | Unprefixed PEM still unwraps as a legacy stored value. |
| System certificate private key | `KMS:v1:` via `kms.encrypt` | `certificate.service.ts` | No | |
| GPG private key | OpenPGP armored key inside mini KMS vault (`entry_type` `gpg`) | `gpg_key.service.ts`; vault schema allows `env`, `secret`, `gpg` | Inherits v1 vault layer 2 | OpenPGP algorithms themselves are not hybridized. |
| Token-vault session material | UTF-8 bytes, `vaultWrite` entry type `secret` | `token-vault.service.ts` `writeSessionMaterial` | Inherits v1 vault layer 2 | |
| Enterprise credential envelope | JSON `{ "v": 1, "ciphertext", "key_version_id" }` from `kms.encrypt`. Scope `__kms_config__`. | `packages/envsync-enterprise/src/services/credential-envelope.ts`; `KMS_CONFIG_SCOPE_ID` in `libs/kms/client.ts` | No new algorithm | This row is not a `KMS:v1:` string. |
| Enterprise CMK | 32-byte tenant KEK wrapped by AWS KMS `Encrypt`, GCP KMS `encrypt`, or Azure Key Vault `wrapKey` with algorithm fixed to `RSA-OAEP-256`. DEK rewrap is a worker. | `cmk-cloud.provider.ts`, `cmk.service.ts`, `cmk-rewrap.worker.ts` | **Later, not v1** | Cloud algorithms are chosen by the external KMS. Azure rejects anything other than `RSA-OAEP-256` in this client. |
| GitHub sync seal | libsodium `crypto_box_seal` (X25519 sealed box) to GitHub's repository public key | `enterprise-provider-sync.service.ts` `syncGithub` | No | GitHub defines the wire format. |
| HashiCorp Vault KV | Example client only | mini KMS `examples/vault-docker/main.go`; module `github.com/hashicorp/vault/api v1.22.0` | No | Product storage is `vault_entries`, not Vault KV. |

### Signatures

| Surface | Algorithm today | Where | Hybrid here? | Notes |
| --- | --- | --- | --- | --- |
| Root CA | ECDSA P-384. `CreateRootCA` / `LoadRootCA` require P-384. Go's `x509.CreateCertificate` selects the hash for the curve. | `internal/pki/root_ca.go` | Later | Long-lived. Not v1. |
| Org intermediate CA | ECDSA P-384 | `internal/pki/org_intermediate_ca.go` | Later | Also the current ECIES recipient. Hybrid KEM does **not** reuse this key. |
| Member certificate | ECDSA P-256, clientAuth, signed by the org CA | `internal/pki/member_cert.go` | Later | BYOK path signs a CSR; the member private key stays with the client (`IssueMemberCertFromCSR`). |
| Leaf certificate | `ECDSA_P256` (default) or `RSA_2048` | `internal/pki/leaf_cert.go` `generateLeafKey`; proto comment `RSA_2048 \| ECDSA_P256` | Later | Default validity 90 days, not a latency figure. |
| CRL | Signed by the org CA ECDSA key | `internal/pki/revocation.go` | Later | |
| Session JWT | ES256 (ECDSA P-256). `jwt.SigningMethodES256`. | `internal/auth/token.go`, `internal/auth/signing_key.go`. Env `MINIKMS_SESSION_SIGNING_KEY` or `_FILE`. | Later | README: one long-lived key shared by every replica. `kid` rotation is described as future work and is not this design. |
| Session nonce proof | ECDSA SHA-256, ASN.1 | EnvSync `libs/kms/session-manager.ts` `signMemberNonce`; mini KMS `examples/internal/sessionproof/mint.go` `ecdsa.SignASN1` | Later, with member certificates | Binds a member key to `CreateSession`. |
| API access token | Verify RS256 against the identity JWKS | `packages/envsync-api/src/helpers/jwt.ts` | Later, and not owned by mini KMS | Issuer is Atrium (`docker/atrium`, image `ghcr.io/bravo68web/atrium:0.2.0-rc.17`). |
| OIDC workload tokens | Verify RS256 or ES256 | `packages/envsync-api/src/helpers/oidc.ts` | Later | External IdP. |
| Entitlement JWT | Ed25519 (`EdDSA`) SPKI, `jose` `jwtVerify` | `entitlement.service.ts`; env comment in `utils/env.ts` maps `kid` to an Ed25519 PEM | Later, external issuer | mini KMS does not sign these. Ed25519 hybrid, when that issuer moves, stays with this issuer. |
| SAML | RSASSA-PKCS1-v1_5 with SHA-256. Dev helper can generate a 2048-bit RSA key. | `packages/envsync-api/src/helpers/saml.ts` | Later | Enterprise SAML talks to an external IdP. |
| ACME JWS | `jose` `flattenedVerify` / `importJWK`. Default alg string `ES256` when the header omits one. | `packages/envsync-enterprise/src/services/acme-jws.ts` | Later | External ACME clients. |
| OpenPGP | User-selected `ecc-curve25519`, `ecc-p256`, `ecc-p384`, or RSA 4096. `openpgp` 6.3.0. | `gpg_key.service.ts`; CLI `internal/domain/gpg_key.go` | No in this program | Customer key algorithm. Stored armored key then follows the vault path. |
| Audit chain | SHA-256 over previous hash, timestamp, action, actor, details. Genesis is 64 zero hex chars. JWT stored only as SHA-256. | mini KMS `internal/audit/chain.go`; API `audit_log.service.ts` also SHA-256 | No | Integrity hash, not a signature and not a KEM. `AuditLogger.Log` takes free-text `details`. |
| API key and service token storage | SHA-256 of the token. Generator is `sk-keygen`. | `api_key.service.ts`, `service_token.service.ts`, `mcp/crypto.ts` | No | Lookup hashes, not password hashes. No bcrypt, scrypt, or argon2 in these two trees. Identity passwords are Atrium's, outside both trees. |
| Enterprise license certificates | Parsed with `@peculiar/x509` | `enterprise-certificate-verifier.service.ts` | No in v1 | Verifier only. |

The signature hybrid, when that phase starts, follows what the signers actually are: **ECDSA P-256 and ECDSA P-384 with ML-DSA-65** inside mini KMS. Ed25519 applies only to the external entitlement issuer, not to mini KMS. The on-wire signature encoding is still an open question, so that phase is not an implementable pull request yet. This document does not choose Go 1.27 `crypto/mldsa` or CIRCL `sign/mldsa` as the library.

### TLS, DPoP, and JWT request proofs

| Surface | Algorithm today | Where | Hybrid here? | Notes |
| --- | --- | --- | --- | --- |
| mini KMS gRPC | TLS 1.3 minimum, client cert required. `tls.Config` sets `MinVersion` and client auth only. `CurvePreferences` is nil. | `cmd/minikms/main.go` | **Out of v1** | Terminated by mini KMS, not by Traefik. The Go 1.26 bump in the library section sets `CurvePreferences` to `tls.X25519`, `tls.CurveP256`, `tls.CurveP384`, `tls.CurveP521`. A nil list on Go 1.24+ offers `X25519MLKEM768`, and Go 1.26 also offers `SecP256r1MLKEM768` and `SecP384r1MLKEM1024`. Those three are absent from the allow-list, so they are not offered. Hybrid TLS is a later phase. |
| EnvSync → mini KMS client | mTLS material via `MINIKMS_TLS_*`. Plaintext only when `NODE_ENV=development` and `MINIKMS_TLS_INSECURE=true`. | `libs/kms/tls-policy.ts`, `libs/kms/grpc-credentials.ts`. Client library `@grpc/grpc-js` 1.14.3. | Out of v1 | Deploy forces `MINIKMS_TLS_ENABLED=true` (`packages/deploy/src/render.ts`). |
| Public HTTP | Traefik `certResolver: letsencrypt`, ACME HTTP challenge, storage `acme.json`. nginx configs are rendered for web, landing, maintenance, and optional NetBird VPN. | `packages/deploy/src/render.ts` | Out of scope | External terminator. Hosted UI may sit behind Cloudflare (`DEPLOY.md`). No Caddy config in-repo. This design does not change edge TLS. |
| DPoP proof, API | ES256, JWK `crv` P-256, `typ` `dpop+jwt`. Replay key `dpop:api:jti:` in Redis. Max age 300 seconds. | `packages/envsync-api/src/helpers/dpop.ts` | Later | Required for Atrium web and CLI client ids. |
| DPoP proof, dashboard | P-256 via `crypto.subtle` (ECDSA, SHA-256). On `http://*.lvh.me`, `@noble/curves` `p256` signs instead. Private key in IndexedDB `envsync-dpop`. | `apps/envsync-web/src/lib/dpop-session.ts`. Dependencies `@noble/curves` 2.4.0, `@noble/hashes` 2.4.0. | Later | Cannot be delegated to mini KMS. The browser holds the key. |
| DPoP proof, CLI | ECDSA P-256, PEM at `$UserConfigDir/envsync/dpop-key.pem`, mode 0600. `alg` ES256. `ath` is SHA-256 of the access token. | `packages/envsync-cli/internal/auth/dpop.go` | Later | Cannot be delegated to mini KMS. |
| DPoP at mini KMS | Proofs must be ES256. Access tokens RS256 or ES256. Mode `MINIKMS_DPOP_MODE` default `off` (`off`, `monitor`, `enforce`). | `internal/dpop/proof.go`, `internal/config/config.go` | Later | EnvSync forwards the caller proof on gRPC metadata (`libs/kms/request-proof.ts`). |
| Atrium clients | `dpop_bound_access_tokens: true` for web and CLI clients | `docker/atrium/clients.json`, `clients.prod.example.json`; deploy renderer sets the same | Later | Atrium is an upstream image. EnvSync does not implement its signer. |

### At-rest encryption and backup

Long-lived ciphertext lives in two databases.

- mini KMS Postgres: `vault_entries.encrypted_value` (layer 3 blob), `key_versions.encrypted_key`, `certificates` encrypted private keys, `org_ca_wraps`, escrow share rows. Migrations `001` through `008` (`008_org_bootstrap_grants.sql` is the latest file on both trees). v1 adds `migrations/009_org_wrap_keys.sql`.
- EnvSync Postgres: secret-history cells (the caller string: `RSA:` / `HYB:` where `smartEncrypt` ran, and also plaintext or a historical `KMS:v1:` cell); `envpit:v1:` strings; application public keys; managed private keys only after they have been `KMS:v1:` wrapped. Enterprise credential rows are JSON envelopes, not `KMS:v1:` strings.

One backup rule. Deploy backup (`SELFHOSTING.md`) archives database data and excludes the mini KMS root key, the session-signing key, and private PEMs. The key bundle still excludes raw private keys. Operators do not add the X-Wing private key to that bundle. The key is stored only as `org_wrap_keys.encrypted_private_key`, sealed under HKDF(root), and is recoverable from the root the same way the org CA private key is. Restore needs the database, the root key, the escrow seal key only when escrow is on, and a mini KMS image that understands `MKHW`. Record that image digest in the backup manifest. A hybrid-era dump restored onto image `0.2.0-rc.16` will not open `MKHW` rows.

`cmd/minikms-rewrap` refuses to rotate the root when an active escrow set exists (`ErrActiveRootEscrow`). The release that creates `org_wrap_keys` also rewraps `encrypted_private_key`. See the rewrap contract under In v1.

`client_side_decrypt` on vault read returns the post-layer-3 bytes plus the member wrap, for a BYOK client to finish ECIES. EnvSync passes `clientSideDecrypt: false` from `vault_entry.service.ts` (two call sites), `gpg_key.service.ts`, and `token-vault.service.ts`. `libs/kms/client.ts` sends `client_side_decrypt: req.clientSideDecrypt ?? false`. No in-repo caller passes `true`. `secret.service.ts` notes that managed reveal uses that false path and then `rsaLayerDecrypt`. v1 hybrid reads stay server-side. When the flag is true, an `MKHW` row fails closed with a typed precondition and is not returned as a P-384 blob. Legacy rows keep the current BYOK return shape.

### CLI and SDKs

| Component | Crypto it actually performs | Hybrid |
| --- | --- | --- |
| CLI (`packages/envsync-cli`, `go 1.26.0`) | Local `SmartDecrypt` for `RSA:` / `HYB:`. DPoP ES256. GPG algorithm is sent to the API; the CLI does not generate the OpenPGP key. No ECIES. | None in v1. Must keep decrypting current Layer 1 prefixes. |
| Go SDK (`sdks/envsync-go-sdk`, `go 1.22.3`) | Generated HTTP client. No envelope crypto. | None. |
| TypeScript SDK (`sdks/envsync-ts-sdk`) | Generated HTTP client. DPoP is documented as a caller-supplied header. | None. |
| Dashboard (`apps/envsync-web`) | DPoP as above. `crypto.getRandomValues` / `randomUUID` in `utils/uuid.ts`. No secret encryption in the browser. | DPoP only, later phase. |
| Enterprise web | Reuses the shell DPoP helpers. | Same. |

There is no Python, Java, or Rust SDK in `sdks/`.

### Libraries present today

| Module | Version | Used for |
| --- | --- | --- |
| mini KMS Go | `go 1.23.0` in `go.mod`; builder `golang:1.23-alpine`; runtime `alpine:3.20`; `CGO_ENABLED=0` | stdlib `crypto/aes`, `ecdsa`, `ecdh`, `elliptic`, `x509`, `tls`, `sha256` |
| `golang.org/x/crypto` | v0.40.0 (mini KMS); v0.57.0 indirect (CLI) | HKDF-SHA256. Stays the HKDF module. It is not the KEM. |
| `github.com/golang-jwt/jwt/v5` | v5.2.1 | ES256 session tokens; DPoP parse |
| `github.com/go-jose/go-jose/v4` | v4.1.1 indirect | Transitive of the Vault example client |
| CLI Go | 1.26.0 | stdlib ECDSA, RSA-OAEP, AES-GCM |
| Go SDK | 1.22.3 | No crypto require |
| API `jose` | ^6.1.3 | JWT, DPoP, ACME |
| `libsodium-wrappers` | ^0.8.4 | GitHub `crypto_box_seal` only |
| `openpgp` | ^6.3.0 | GPG keys |
| `@noble/curves`, `@noble/hashes` | ^2.4.0 | Dashboard DPoP fallback |
| `@grpc/grpc-js` | ^1.14.3 | mini KMS channel |
| `@aws-sdk/client-kms`, `@google-cloud/kms`, `@azure/keyvault-keys` | enterprise `package.json` | CMK wrap, external |

No ML-KEM, ML-DSA, CIRCL, or liboqs dependency is present in either tree today. v1 adds `github.com/cloudflare/circl` v1.6.5 to mini KMS only.

The mini KMS README currently says "Go 1.24+" and "Go 1.24 builder → Alpine 3.21 runtime". The Dockerfile is `golang:1.23-alpine` and `alpine:3.20`. The bump PR rewrites those README lines to the versions that file will actually build: Go 1.26 builder and Alpine 3.20 runtime.

## Hybrid design

### Recommendation

Use **X-Wing (X25519 + ML-KEM-768)** from package `github.com/cloudflare/circl/kem/xwing` in module `github.com/cloudflare/circl` **v1.6.5** (2026-08-05). Package docs: <https://pkg.go.dev/github.com/cloudflare/circl/kem/xwing>. That page states that the package implements the final version (-05) of draft-connolly-cfrg-xwing-kem.

Call `xwing.Encapsulate` and `xwing.Decapsulate`. Do not call `Scheme().Encapsulate` or `Scheme().Decapsulate`. CIRCL's generic `kem.Scheme` encapsulate returns ciphertext then shared secret. `xwing.Encapsulate` returns the reverse order.

```text
func Encapsulate(pk, seed []byte) (ss, ct []byte, err error)
func Decapsulate(ct, sk []byte) (ss []byte)
```

Constants on that package: `SeedSize` 32, `PublicKeySize` 1216, `PrivateKeySize` 32, `EncapsulationSeedSize` 64, `SharedKeySize` 32, `CiphertextSize` 1120.

The encapsulation `seed` is 64 bytes (`EncapsulationSeedSize`) from the CSPRNG. `ss` is 32 bytes (`SharedKeySize`). `ct` is 1120 bytes (`CiphertextSize`). Pass `ss` **directly** as the AES-256 key to existing `crypto.Encrypt` / `crypto.Decrypt` in `internal/crypto/aes256gcm.go`. There is no second HKDF. The AES-GCM AAD stays the caller's AAD (for vault layer 2, the org id, matching today's `ECIESEncrypt` call). `Encrypt` still returns a random 12-byte nonce, ciphertext, and 16-byte tag.

`xwing.Decapsulate` panics when `ct` or `sk` has the wrong length. That is a call-site length check, not a property of the stored format. The vault path checks `len(ct) == 1120` and `len(sk) == 32` before the call and returns a decrypt error otherwise.

The per-org private key stored at rest is the 32-byte packed form from `PrivateKey.MarshalBinary` or `Pack` (`PrivateKeySize` / `SeedSize`). Seal those bytes with `crypto.Encrypt` under the org master key (HKDF-SHA256 of the root, the same key `DeriveOrgMasterKey` already produces). AAD is `wrap-key:{orgID}:{suite}`. Do not call `encryptOrgCAKey`. That function marshals an ECDSA scalar.

Do not hand-roll the X-Wing combiner. Do not use `crypto/mlkem` to produce the shared secret. `crypto/mlkem` is ML-KEM alone. Its size constants (ML-KEM-768 ciphertext 1088, encapsulation key 1184) only explain why X-Wing is 1120 and 1216 after the 32-byte X25519 halves. They are not the implementation.

Why this pair, given that the code today uses P-384:

- The vault recipient is an encryption key. The org CA P-384 key is also the certificate signer (`internal/pki/org_intermediate_ca.go`). New wraps should not add a KEM private key onto that signer.
- X25519 + ML-KEM-768 is the combination DEV-146 names. ML-KEM-768 is FIPS 203. ML-DSA-65, for the later signature phase, is FIPS 204.
- The internal suite tag `0x647a` is the same number as Go 1.26 `mlkem768X25519.id` and the X-Wing HPKE KEM id. It labels this construction inside `MKHW`. It does not mean the stored ciphertext is an HPKE blob.
- A P-384 classical half would be a different suite (`0x0051` is the Go id for ML-KEM-1024 + P-384). That can be a later suite id. It is not v1.

**Rejected for v1, and not a second implementation.** On Go 1.26, full HPKE is `hpke.NewSender` with `hpke.MLKEM768X25519()`, `hpke.HKDFSHA256()`, and `hpke.AES256GCM()`, then `Sender.Seal(aad, plaintext)`. The tail is HPKE AEAD output. The nonce is `base_nonce XOR seq`, not the random 12-byte nonce from `aes256gcm.go`. One-shot `hpke.Seal` drops AAD (`Sender.Seal` is called with a nil AAD), so it is not this fallback either. This path is rejected because v1 keeps using `internal/crypto/aes256gcm.go`. Stdlib `crypto/hpke` is not a way to obtain the raw 32-byte X-Wing secret. Encapsulation on that package is unexported (`PublicKey.encap`).

v1 flow:

```mermaid
sequenceDiagram
  participant API as EnvSync API
  participant Vault as miniKMS VaultService
  participant Hybrid as xwing.Encapsulate
  participant AES as aes256gcm.go
  participant DB as miniKMS Postgres

  API->>Vault: Write(layer1 bytes, org, scope, key)
  alt MINIKMS_HYBRID_KEM_MODE unset or off
    Vault->>Vault: ECIESEncrypt P-384 (unchanged)
    Vault->>AES: Encrypt(DEK, ecies blob, AAD)
  else hybrid
    Vault->>Hybrid: xwing.Encapsulate(pk, 64-byte seed)
    Hybrid-->>Vault: ss 32 bytes, then ct 1120 bytes
    Note over Vault: Not Scheme().Encapsulate (that order is reversed)
    Vault->>AES: Encrypt(ss, layer1, org id AAD)
    Note over Vault: Prefix MKHW inside the DEK plaintext
    Vault->>AES: Encrypt(DEK, hybrid blob, vault AAD)
  end
  AES-->>DB: vault_entries.encrypted_value
  DB-->>API: id, version, key_version_id
```

The gRPC `Write` request and response stay as they are. The API still sends Layer 1 bytes and still receives an id and a DEK version. Suite selection is entirely inside mini KMS.

### Wire and storage format

Legacy layer-2 bytes start with `0x04` (uncompressed P-384 point, 97 bytes) and have no version field (`P384PubKeySize` in `ecies.go`). New bytes must not start with `0x04`.

```text
offset  size  field
0       4     ASCII "MKHW"
4       1     version = 1
5       2     suite, big-endian. v1 suite = 0x647a
7       4     kem_ciphertext_length, big-endian = 1120
11      1120  X-Wing ciphertext from xwing.Encapsulate
1131    rest  crypto.Encrypt output: 12-byte nonce || ciphertext || 16-byte tag
```

`0x647a` is an internal suite tag. The number matches Go 1.26 `mlkem768X25519.id` and the X-Wing HPKE KEM id. The 1120-byte field is the raw X-Wing ciphertext from `xwing.Encapsulate`, not an HPKE `Seal` blob. The tail is `crypto.Encrypt` output from `aes256gcm.go`.

Overhead versus today's 97-byte ephemeral point is about 1.0 KB plus an 11-byte header, per vault version, inside the outer DEK ciphertext. `vault_entries.encrypted_value` stays `BYTEA`. No column type change is required for the vault row itself.

Outer layer 3 is unchanged: `nonce || ciphertext || tag` under the DEK, AAD as today. A reader that only understands layer 3 still cannot parse the inner hybrid blob. All replicas must run a binary that understands `MKHW` before any replica is allowed to write it.

New table. The DDL ships as `migrations/009_org_wrap_keys.sql` and is applied with the other migrations even when `MINIKMS_HYBRID_KEM_MODE` is `off`. The table is empty until the first hybrid write for an organization. Latest migration on both trees today is `008_org_bootstrap_grants.sql`.

```text
org_wrap_keys (
  org_id          text primary key,
  suite           smallint not null,          -- 0x647a
  public_key      bytea not null,             -- 1216 bytes (PublicKeySize)
  encrypted_private_key bytea not null,       -- crypto.Encrypt of the 32-byte packed private key
  created_at      timestamptz not null
)
```

Private-key plaintext is `PrivateKey.MarshalBinary` or `Pack` (32 bytes). AAD: `wrap-key:{orgID}:{suite}`. Sealer: `crypto.Encrypt` under the org master key. Not `encryptOrgCAKey`. Not a PEM.

`key_versions`, `KMS:v1:`, and `envpit:v1:` layouts do not change in the KEM pull request.

### Backwards compatibility

- Flag unset or `off`: the writer is `ECIESEncrypt` (same algorithm, salt `envsync-ecies-v1`, org-id info and AAD). `org_wrap_keys` is not read or written. The table may already exist and be empty. Deployments that never set the flag never see `MKHW` bytes. Two `ECIESEncrypt` calls on the same plaintext differ, because the ephemeral key and the AES-GCM nonce are random. The off-mode test is structural, described in the PR plan, not a frozen hex vector.
- Flag `hybrid`: **new** `VaultService.Write` calls `xwing.Encapsulate`. On a unique violation of the `org_wrap_keys` primary key, re-read that row and use it. This is the same loser-reread pattern as `GetOrCreateDEK` when two writers hit `idx_key_versions_active`. The loser does not fail the vault write.
- Read path, after `decryptVaultKMS` has opened the DEK plaintext: branch on `MKHW` **before** `unwrapOrgCAForManagedMember`, `decryptVaultECIES`, and the `clientSideDecrypt` member-wrap return. Today `decryptEntry` opens layer 3, then either returns the inner bytes plus `GetWrapData` or calls `unwrapOrgCAForManagedMember` and `decryptVaultECIES`. If ECIES fails and the unwrap failed, the unwrap error is what the caller sees (including "member key wrapping is not available"). An `MKHW` row must not take that path.
  - `MKHW` version 1 and suite `0x647a`: check `len(ct) == 1120` and `len(sk) == 32`, call `xwing.Decapsulate`, then `crypto.Decrypt` with the org id as AAD. If `client_side_decrypt` is true, return a typed precondition error instead of those bytes.
  - `MKHW` with any other version or suite: fail closed. Do not call `ECIESDecrypt`.
  - Any other prefix, including a leading `0x04`: the current ECIES path, unchanged.
- Retired DEK versions keep opening old rows, as `GetDEKByVersion` already allows.
- Layer 1 `RSA:` and `HYB:` stay valid. CLI `SmartDecrypt` stays valid. `KMS:v1:` and `envpit:v1:` stay valid.
- Root rewrap (`cmd/minikms-rewrap`) learns `org_wrap_keys.encrypted_private_key` in the same release that can create those rows. See the count contract under In v1. `ErrActiveRootEscrow` stays: the command exits without writing when an active root escrow set exists. Dry-run, then confirm, stays.
- Rolling update: `MINIKMS_REPLICAS` is 2 and updates are start-first (`packages/deploy/src/render.ts`). The new image rolls out with the mode still `off` on both replicas. The mode flips for a whole stack only after every replica of that stack is on that image.

### Algorithm agility

The suite field is the agility point. v1 writes only `0x647a`. Readers switch on the suite id. Unknown suite fails closed and does not fall through to `ECIESDecrypt`. Reserved numbers for a later NIST-curve hybrid, matching Go 1.26 HPKE KEM ids, are `0x0050` (ML-KEM-768 + P-256) and `0x0051` (ML-KEM-1024 + P-384). Using one of those later is a new library choice and a new inner layout decision. It does not change the `MKHW` header. X25519 is not a NIST curve. X-Wing is the general-purpose hybrid for v1. Deployments that need a NIST-curve classical half wait for a second suite. v1 is not described as a FIPS-validated module.

## Migration order

```mermaid
flowchart LR
  subgraph v1 [v1]
    A[Flag-off classical path] --> B[CIRCL X-Wing on Go 1.26]
    B --> C[Vault Write and Read opt-in]
    C --> D[Optional rewrap of stored vault rows]
    C --> E[Secret history sealed at createSecretStorePiT]
  end
  subgraph later [Later]
    F[Member ECDH wrap and other KEM callers]
    G[ECDSA plus ML-DSA-65, encoding still open]
    H[DPoP JWT and gRPC TLS]
  end
  v1 --> later
```

### In v1

1. **Vault layer 2 for new writes** of `env`, `secret`, `gpg`, and token-vault session bytes, when the process-wide mode is `hybrid`. This is the long-lived insert path. Environment values have no RSA layer; the vault wrap is their asymmetric layer. Secrets still have `RSA:` / `HYB:` inside that wrap.
2. **Persistent X-Wing key per organization**, 32-byte packed private key sealed under the existing org master key, created on first hybrid write for that org. Concurrent first writers: the unique-violation loser re-reads `org_wrap_keys`.
3. **Read compatibility** for current ECIES blobs for as long as any row still has them. `MKHW` is recognized immediately after the DEK opens.
4. **Secret-history seal, EnvSync side, separate flag, still v1.** Flag `ENVSYNC_SECRET_PIT_KMS_SEAL` lives in `packages/envsync-api/src/utils/env.ts` in the same style as `ENVSYNC_LICENSE_ENFORCEMENT`: `z.string().default("false")`. `"false"` keeps today's insert. `"true"` seals inside `SecretStorePiTService.createSecretStorePiT`, so every caller of `createSecretStorePiT` is covered once. Those callers are `secret.controller.ts` (`createSecret`, `updateSecret`, `deleteSecret`, `batchCreateSecrets`, `batchUpdateSecrets`, `batchDeleteSecrets`, `rollbackSecretsToPitId`, `rollbackSecretsToTimestamp`, `rollbackSecretVariableToPitId`, `rollbackSecretVariableToTimestamp`), `change_request_apply.ts`, and `packages/envsync-api/scripts/cli.ts`. The seal wraps the string the caller already passes. There is no prefix check inside `createSecretStorePiT`. Where the caller ran `smartEncrypt`, that string is `RSA:` / `HYB:`. `packages/envsync-api/scripts/cli.ts` stores `definition.value` on seed and `existing.value` on backfill, with no `smartEncrypt`. Delete stores the current vault cell (`existingSecret.value`), which `revealSecretValue` may already have left as plaintext. The stored cell is `secpit:v1:{keyVersionId}:` plus the existing KMS ciphertext, same prefix shape as `envpit:v1:`. AAD is the literal `secret-pit:${orgId}:${appId}:${envTypeId}:${key}`. That AAD is distinct from the legacy `secret:${org}:${app}:${env}:${key}` string. All four rollback methods use the legacy AAD, and only when the cell still starts with `KMS:v1:`: `rollbackSecretsToPitId`, `rollbackSecretsToTimestamp`, `rollbackSecretVariableToPitId`, and `rollbackSecretVariableToTimestamp`. Open inside the service methods that return `value`, before any compare or vault write: `getSecretStorePiTById`, `getSecretStorePiTsByVariable`, `getCurrentSecretState`, `getEnvsTillPiTId`, `getEnvsTillTimestamp`, `getEnvDiff`, `getEnvDiffByTimestampRange`, `getVariableTimeline`. `getSecretStorePiTs` returns pit metadata and `changes_count` only and is not an opener. Service openers open a `secpit:v1:` cell and leave a historical `KMS:v1:` cell unchanged, so those four rollback methods still see the prefix and open it with the legacy AAD. Rollback compares the opened strings, writes that opened string into the vault, then `createSecretStorePiT` seals the string it was given. Do not extend `plaintext-scrub.service.ts` to rewrite old secret rows for this flag. That job seals `env_store_pit_change_request` via `sealEnvPitValues`. It touches `secret_store_pit` only to rewrite `change_request_message` text (`scrubHistoryMessages`). This does not implement a hybrid in TypeScript.
5. **Root-rewrap coverage** of `org_wrap_keys` in the same release as the table, before hybrid mode is allowed in any environment that rotates the root. `internal/rewrap/rewrap.go` today defines a conclusive check in the `ErrCommitOutcomeUnknown` text as: exits 0, zero failures, and `key_versions + certificates scanned > 0, printed as total scanned`. `scannedCount` sums `key_versions` plus `certificates`. The report lines are `key_versions scanned=%d rewrapped=%d failed=%d` and `certificates cert_type=%s scanned=%d rewrapped=%d failed=%d`. `internal/rewrap/postgres.go` comments that escrow share rows, `vault_entries`, and `org_ca_wraps` are not updated. The implementation adds `org_wrap_keys` to the scanned and rewrapped counts, to those report lines, to `scannedCount`, and to the conclusive-check wording, and updates that comment so `org_wrap_keys` is a table the command does rewrap. `ErrActiveRootEscrow` stays. Dry-run then confirm stays. `internal/rewrap/rewrap_test.go` asserts the current wording and the current count lines; that PR updates those assertions.

### Explicitly later

- Rewriting historical vault rows. Useful, not required for new writes. A job modeled on `cmd/minikms-rewrap` (dry-run, then confirm) opens each version with the legacy branch and writes a new version with `MKHW`. Old versions stay until an operator destroys them. Backups taken before the job still open on a binary that has the legacy branch.
- `WrapKeyForMember` / `org_ca_wraps`. Later, not v1. Legacy ECIES and any future client-side decrypt still need the member wrap of the org CA private key. Hybrid rows do not use that wrap as an X-Wing key. Not on the measured insert path. No pull request is planned until that work is in scope.
- Layer 1 RSA-3072. Stays until a design exists that mini KMS can decrypt for managed apps **and** that the CLI can decrypt for customer-held keys without a second, drifting combiner. That is not v1.
- Cloud CMK (`aws-kms`, `gcp-kms`, `azure-kv`). External algorithms. Azure is pinned to `RSA-OAEP-256` in `cmk-cloud.provider.ts`.
- Signatures: org CA, root CA, member certs, leaf certs, CRLs, session ES256, nonce proofs. The algorithm pair is ECDSA P-256 or P-384 plus ML-DSA-65, both required, inside mini KMS. The encoding (one composite blob versus two independent signatures) is open question 3. Ed25519 entitlement tokens stay with the license issuer in `entitlement.service.ts`. No ML-DSA library is selected here.
- DPoP (API, web, CLI, mini KMS checker), Atrium access tokens, OIDC, SAML, ACME.
- gRPC hybrid groups and Traefik / edge TLS. The Go 1.26 bump already sets the classical allow-list below, in the same PR as the module bump, so the bump does not offer `X25519MLKEM768`, `SecP256r1MLKEM768`, or `SecP384r1MLKEM1024` to `@grpc/grpc-js`. Hybrid TLS is its own later phase. The allow-list is the whole story: a group is offered only when it is on the list.

### Data model notes

| Blob | v1 change |
| --- | --- |
| `vault_entries.encrypted_value` | No DDL. Inner plaintext of the DEK gains an `MKHW` prefix only when the mode is `hybrid`. |
| `org_wrap_keys` | New table via `migrations/009_org_wrap_keys.sql`, applied even when the mode is `off`. Empty until the first hybrid write. |
| `org_ca_wraps.ephemeral_pub` / `wrapped_key` | Unchanged in v1. Comment in `002_vault_storage.sql` says P-384; member certs are P-256 and `WrapKeyForMember` uses the member curve. Leave the comment fix to a later change that touches that file. It is not a v1 hybrid task. |
| `key_versions` | Unchanged. |
| `secret_store_pit_change_request.value` | When `ENVSYNC_SECRET_PIT_KMS_SEAL` is `"true"`, `createSecretStorePiT` seals the caller string as `secpit:v1:{keyVersionId}:` with AAD `secret-pit:${orgId}:${appId}:${envTypeId}:${key}`. No prefix check in that method. Value-returning readers open `secpit:v1:` before compare or vault write and leave a historical `KMS:v1:` cell for `rollbackSecretsToPitId`, `rollbackSecretsToTimestamp`, `rollbackSecretVariableToPitId`, and `rollbackSecretVariableToTimestamp`, which open it with AAD `secret:${org}:${app}:${env}:${key}`. Unprefixed rows stay as stored (`RSA:` / `HYB:` where the caller used `smartEncrypt`; plaintext is possible). Old rows are not rewritten by this flag or by `plaintext-scrub.service.ts`. |
| `envpit:v1:` and `KMS:v1:` | Unchanged. Credential envelopes stay JSON `{ v, ciphertext, key_version_id }`. |

### Migration appliers for `009`

mini KMS does not discover `migrations/*.sql` by itself. These callers, confirmed in the trees, must append `009_org_wrap_keys.sql`. The file runs even when the mode is `off`.

Mini KMS, in the PR that adds the table:

- `scripts/e2e-test.sh` (today applies `001` through `008`)
- `docker-compose.test.yaml` (today applies `001` through `008`)
- `README.md` Database Setup block (today stops at `004_multi_replica_ha.sql`). Extend that block through `009`, which also documents `005` through `008`.

EnvSync, in the deploy/image PR. That PR depends on this copy of the SQL list:

- `docker/minikms/migrations/` (today a copy of `001` through `008`)
- `docker-compose.yaml` and `docker-compose.prod.yaml` (both run `001` through `008` and mount `./docker/minikms/migrations`)
- `packages/deploy/src/cli.ts` `MINIKMS_MIGRATE_SQL` (today `001` through `008`)
- `packages/deploy/src/minikms-migrations.test.ts` (today asserts `008_org_bootstrap_grants.sql` is present)

`docs/kubernetes-ha-deployment.md` samples `001` through `004`. `docs/escrow-recovery-runbook.md` samples `001` through `003`. Both stay off the required applier list.

## Latency budget and benchmark plan

### What the insert path is

The planning note's ~90 ms is **not** in the code. Searches for `90 ms` hit certificate lifetime (`leaf_cert.go`, 90 days), a 90% encryption-count rotation threshold (`internal/crypto/nonce.go`), deploy's `ROLLING_UPDATE_MONITOR = "90s"`, and unrelated UI timings. Nothing labels an insert as 90 ms.

The path that matches "env/secret write through API + mini KMS" is:

1. `EnvController.createEnv` (`packages/envsync-api/src/controllers/env.controller.ts`) or `SecretController.createSecret`.
2. Secret only: `smartEncrypt` (RSA-3072 OAEP, or AES-192-GCM plus OAEP). Env values skip this.
3. `EnvService.createEnv` / `SecretService.createSecret` → `VaultEntryService.create` (`vault_entry.service.ts`).
4. `KMSClient.vaultWrite` (`libs/kms/client.ts`).
5. mini KMS `VaultService.Write`: session check, layer 2 (`ECIESEncrypt` or `xwing.Encapsulate`), `GetOrCreateDEK`, `crypto.Encrypt`, `WriteVaultEntry`.

3–5% of 90 ms is about 2.7–4.5 ms on the full handler. That budget is plausible for one X-Wing encapsulation plus about 1 KB more `BYTEA`, and it is not something this design treats as already measured. The existing timing tool is a different RPC: `examples/dpop-drill/main.go` measures `KMSService.Decrypt` (DEK AES-GCM, not vault ECIES), warmup 100, then 500 samples, and prints p50/p95/p99. `packages/envsync-api/scripts/sim.ts` prints aggregate p50/p95/p99 across mixed routes every 5 seconds. Neither is the insert budget.

Do not run a long benchmark as part of this design.

### How to measure later

1. **Classical baseline, same host, same database.** Quiet local compose. One organization, one app, DEK already created (so the sample is not mixed with first-key generation). Insert a fixed 64-byte env value through the HTTP handler `createEnv`. Warmup 50. Record 1,000 sequential successes. Compute p50 and p95. Repeat for a 64-byte secret (adds Layer 1) as a second series, not mixed into the first.
2. **Crypto-only counter.** `go test -bench` in mini KMS for `ECIESEncrypt` versus `xwing.Encapsulate` plus `crypto.Encrypt`, 64-byte plaintext, at least 1,000 iterations after bench warmup. This explains a miss; it is not the accept criterion.
3. **Hybrid series.** Same binary, `MINIKMS_HYBRID_KEM_MODE=hybrid`, same org after its wrap key exists, same payload, warmup 50, 1,000 sequential HTTP inserts.
4. **Accept.** Hybrid p50 ≤ classical p50 × 1.05 and hybrid p95 ≤ classical p95 × 1.05 on the env insert series. The secret series is recorded and should meet the same ratio. The stretch goal is × 1.03, matching the low end of the planning range.
5. **If it misses.** Leave the mode `off` for the whole process. Do not enable it for one organization. Split the time into handler, gRPC, `VaultService.Write` crypto, and SQL. If the KEM itself is inside the budget and `BYTEA` size is not, the budget is met and no design change is required. If encapsulation dominates, do not turn the mode on. The documented fallback is to hybrid-wrap the DEK (one encapsulation per DEK, not per insert) instead of layer 2, and to keep layer 2 on P-384 ECIES. That fallback misses the "every insert" reading of the planning note, so it needs an explicit decision before it replaces this design. It is not a silent switch.

Sample size below 1,000 is too small for a p95 comparison on a path that includes Postgres. Do not compare a laptop hybrid run against an old production 90 ms anecdote.

## Libraries, rollout, and feature flags

### Libraries

**Go, mini KMS (v1).** Bump the module to **Go 1.26.0**. CIRCL v1.6.5 declares `go 1.25.0`. Go 1.26 is above that line and matches `packages/envsync-cli/go.mod` (`go 1.26.0`). The bump is required. It is not optional, and CIRCL is not a fallback for a skipped bump.

Require `github.com/cloudflare/circl` v1.6.5. Use `github.com/cloudflare/circl/kem/xwing`:

- `xwing.Encapsulate(pk, seed)` → `(ss, ct, err)`. Shared secret, then ciphertext.
- `xwing.Decapsulate(ct, sk)` → `ss`, after the length check above.
- `crypto.Encrypt` / `crypto.Decrypt` in `internal/crypto/aes256gcm.go` for the 32-byte shared secret. No second HKDF.
- `golang.org/x/crypto` remains the HKDF module (`DeriveOrgMasterKey`). It is not the KEM.
- `CGO_ENABLED=0` stays, including the three Dockerfile builds of `minikms`, `minikms-escrow`, and `minikms-rewrap`. CIRCL's X-Wing package is pure Go.
- Do not link liboqs. Do not hand-roll the combiner.

Files the bump PR changes, confirmed under the mini KMS tree:

| File | Today | After the bump |
| --- | --- | --- |
| `go.mod` | `go 1.23.0` | `go 1.26.0`, plus `github.com/cloudflare/circl` v1.6.5 |
| `Dockerfile` | builder `golang:1.23-alpine`, runtime `alpine:3.20`, `CGO_ENABLED=0` | builder `golang:1.26-alpine`. Runtime stays `alpine:3.20`. `CGO_ENABLED=0` stays. |
| `.github/workflows/ci.yml` | `go-version: "1.23"` on five setup-go steps | `go-version: "1.26"` on those steps |
| `.github/workflows/dev-build.yml` | `go-version: "1.23"` | `go-version: "1.26"` |
| `.github/workflows/release.yaml` | `go-version: "1.23"` | `go-version: "1.26"` |
| `.github/workflows/release-bump.yml` | `go-version: "1.23"` | `go-version: "1.26"` |
| `README.md` | "Go 1.24+" and "Go 1.24 builder → Alpine 3.21 runtime" | "Go 1.26+" and "Go 1.26 builder → Alpine 3.20 runtime" |

All four workflow files exist and set `go-version: "1.23"`.

On that same bump, set the gRPC listener in `cmd/minikms/main.go`:

```text
tls.Config.CurvePreferences = []tls.CurveID{
    tls.X25519,
    tls.CurveP256,
    tls.CurveP384,
    tls.CurveP521,
}
```

A nil `CurvePreferences` on Go 1.24+ offers `X25519MLKEM768`. Go 1.26 also offers `SecP256r1MLKEM768` and `SecP384r1MLKEM1024`. The allow-list excludes all three because they are not on the list. Any later default hybrid group is excluded for the same reason. This is the curve pin for the toolchain bump. Hybrid TLS remains a later phase. `@grpc/grpc-js` is the API client.

**Rejected alternative, not a second v1 KEM.** Full HPKE `NewSender` + `Sender.Seal(aad, plaintext)` with `MLKEM768X25519()`, `HKDFSHA256()`, and `AES256GCM()` on Go 1.26. Different tail, as described in Hybrid design. One-shot `hpke.Seal` drops AAD. Stdlib encapsulation is unexported. Go 1.27 `crypto/mldsa` is not part of this bump and is not a selected signature library.

**Go, CLI.** No new module in v1. The CLI is already `go 1.26.0`. Local RSA decrypt stays stdlib. A later DPoP or signature change in the CLI waits on its own decision.

**Go SDK.** No crypto change. `go 1.22.3` is fine while the SDK only speaks HTTP.

**TypeScript / Bun.** No post-quantum dependency in v1. Vault hybrid is a mini KMS flag. The secret-history seal calls `KMSClient.encrypt`, which already exists.

If a later phase must hybridize a key that cannot move to mini KMS (dashboard DPoP, CLI DPoP), the primary candidate is the `@noble` family already imported by `apps/envsync-web` (`@noble/curves`, `@noble/hashes`), provided the chosen package exposes ML-DSA-65 and the DPoP `alg` is one both `jose` (API) and the browser can verify. Fallback is a maintained WASM build, not a native addon, so Bun and the browser stay on one implementation. That evaluation is not v1 and must not add a dependency in the documentation change.

**FIPS.** ML-KEM-768 and ML-DSA-65 are the FIPS 203 and FIPS 204 parameter sets to target when those phases ship. AES-256-GCM stays the AEAD. Suite ids allow a later NIST-curve hybrid without rewriting old `MKHW` rows. X-Wing's classical half is X25519. v1 is not described as a FIPS-validated module.

### Flags

mini KMS loads configuration with `envconfig` and `MINIKMS_` names (`internal/config/config.go`). The closest pattern is `MINIKMS_DPOP_MODE`, default `off`, with a `ValidateDPoP` switch. Boolean opt-ins that default false include `MINIKMS_ESCROW_ENABLED`, `MINIKMS_TLS_ENABLED`, `MINIKMS_ALLOW_INSECURE`, and `MINIKMS_REFLECTION_ENABLED`.

EnvSync validates strings in `packages/envsync-api/src/utils/env.ts`. Examples: `ENVSYNC_LICENSE_ENFORCEMENT` default `"false"`, `ENVSYNC_SINGLE_ORG_MODE` default `"false"`, `MINIKMS_TLS_ENABLED` compared to the string `"true"` in `tls-policy.ts`. Deploy already threads mini KMS DPoP settings through `minikmsDpopEnvironment` in `packages/deploy/src/render.ts`, default `MINIKMS_DPOP_MODE_DEFAULT = "off"`.

Proposed names. Do not add them in the documentation change.

| Variable | Default | Values | Effect |
| --- | --- | --- | --- |
| `MINIKMS_HYBRID_KEM_MODE` | unset means `off` | `off`, `hybrid` | Process-wide. `off`: only `ECIESEncrypt` on write; legacy and any existing `MKHW` on read. `hybrid`: new vault writes use X-Wing for every organization on that process. Any other value fails startup, same as an unknown `MINIKMS_DPOP_MODE`. |
| `ENVSYNC_SECRET_PIT_KMS_SEAL` | `"false"` | `"true"` / `"false"` | `"true"`: `createSecretStorePiT` seals the caller string as `secpit:v1:` via existing KMS encrypt, AAD `secret-pit:...`, with no prefix check. `"false"`: insert that same caller string as today. String default, same style as `ENVSYNC_LICENSE_ENFORCEMENT`. |

No per-request header may turn the mode on. `request-proof.ts` already rejects metadata keys that look like mode switches. The mode is process-wide. An organization allow-list is open question 1. v1 does not add one, and the rollout below does not wait for that answer. Deploy's renderer should pass `MINIKMS_HYBRID_KEM_MODE=off` explicitly once the variable exists, the same way it forces DPoP defaults, so an empty shell environment cannot drift.

### Rollout

`MINIKMS_REPLICAS` is 2. Both replicas share one service environment (`render.ts`, start-first updates). A process-wide flip changes every organization on that stack together.

1. Ship the mini KMS binary that understands `MKHW`, includes migration `009`, and defaults the mode to `off`. Image pin today is `ghcr.io/envsync-cloud/minikms:0.2.0-rc.16` (`render.ts`). The pin moves only in a later release PR, together with the EnvSync copy of `009`.
2. Roll both replicas of a stack with the mode still `off`. Confirm reads of existing vault rows. `org_wrap_keys` exists and is empty.
3. Enable `hybrid` on one dev stack, both replicas together. Run the 1,000-sample insert comparison.
4. After that comparison passes, enable `hybrid` on one production stack, both replicas together. New writes on that stack use X-Wing. Old rows stay on the legacy read branch. There is no per-organization enable in v1.
5. Run the historical-row rewrap job when an operator wants stored vault rows on one suite. Dry-run first, as `minikms-rewrap` does. This job rewrites ciphertext. It is not a second mode flag.
6. Rollback of the **mode** is: set `off` on that stack. New writes return to ECIES. Rows already written as `MKHW` still require a binary that can read them. Rolling the image back to `0.2.0-rc.16` after any hybrid write is not a safe rollback. Take a database snapshot before the first `hybrid` enable, and keep the new binary available to read it.

## Security and privacy

This section is limited to algorithm choice, versioning, compatibility, and how ciphertext is handled.

- **Choice.** v1 hybrid is X-Wing (ML-KEM-768 + X25519) from CIRCL `kem/xwing` v1.6.5, plus AES-256-GCM from `aes256gcm.go`. The 32-byte shared secret is the AES-256 key. Classical P-384 ECIES remains the writer when the flag is off and remains a reader for non-`MKHW` blobs. Signatures stay on the algorithms in the inventory until the ML-DSA-65 phase, and that phase still needs an encoding decision.
- **Versioning.** Magic `MKHW`, version byte, suite id `0x647a` as an internal tag. Unknown version or suite does not fall through into `ECIESDecrypt`. The decapsulate call site checks ciphertext length 1120 and private-key length 32 and returns a decrypt error otherwise.
- **Keys.** The X-Wing decapsulation key is stored only as the 32-byte packed form, sealed with `crypto.Encrypt` under the org master key, AAD `wrap-key:{orgID}:{suite}`. The root key remains memory-only, loaded the way `cmd/minikms/main.go` loads it today. Escrow's seal key stays a separate 32-byte key. Logs and traces must not contain plaintext, private keys, shared secrets, or ciphertext bytes. The structured counter line below carries `op`, `suite`, and `result` only. Audit already stores a SHA-256 of the JWT, not the JWT. Audit `details` may append a suite label and nothing else cryptographic.
- **Compatibility.** Old blobs decrypt on the new binary. New blobs decrypt only on a binary that knows `MKHW`. Client Layer 1 prefixes are stable in v1. `client_side_decrypt` does not return a hybrid blob to a caller that expects a P-384 point.
- **Backups.** One rule. The key bundle still excludes raw private keys. The X-Wing private key is not placed in the bundle. Restore needs the database, the root key, the escrow seal key only when escrow is on, and a mini KMS image that understands `MKHW`. The private key is recoverable from the root because it is sealed under HKDF(root). Record the image digest in the backup manifest. Database dumps gain about 1 KB per new vault version and, once the historical rewrap runs, per rewritten version.
- **TLS and tokens.** Unchanged algorithms in v1. gRPC stays TLS 1.3. `CurvePreferences` is exactly `tls.X25519`, `tls.CurveP256`, `tls.CurveP384`, `tls.CurveP521`, which leaves out `X25519MLKEM768`, `SecP256r1MLKEM768`, and `SecP384r1MLKEM1024`. DPoP remains ES256. Access tokens remain RS256 at the API verifier.

## Observability

mini KMS `go.mod` has no metrics client. A new OpenTelemetry exporter is out of v1. The API already counts `secretOperations` and `variableOperations` and exports OTel (`@opentelemetry/sdk-metrics` in `packages/envsync-api/package.json`). `sim.ts` is the local latency printer. `examples/dpop-drill/main.go` is the mini KMS decrypt timer. The API does not parse ciphertext to guess a suite, and v1 adds no `kms.wrap_suite` span attribute.

On the pull request that wires `VaultService` (PR 3), emit structured log counters. No new module. Labels, when a counter is logged: `op`, `suite`, `result`.

- `op`: `encaps`, `decaps`, `legacy_open`
- `suite`: `ecies-p384` or `xwing-mlkem768`
- `result`: `ok` or `err`

That line has no org id and no ciphertext. `legacy_open` is how operators see whether old blobs are still being read after a historical rewrap reports completion. Failure lines count decrypt errors by suite and do not include the failing input.

Audit `details` is the free-text argument of `AuditLogger.Log` (`internal/audit/chain.go`), not a separate column. Vault write and read may append `suite=ecies-p384` or `suite=xwing-mlkem768`. Do not log the value, the AAD, or the blob.

The benchmark harness prints p50 and p95 for classical and hybrid and the ratio. It is a manual gate, not a production alert.

## Alternatives considered

### Hybrid versus post-quantum only

Post-quantum-only ML-KEM-768 would drop X25519. DEV-146 asks for hybrid. PQ-only is rejected for v1. A suite id can add an ML-KEM-only value later if a profile ever wants it. AES-256-GCM remains the data encryption in every alternative, because the payload is not the KEM.

### X-Wing versus concatenation-plus-KDF versus a composite signature

Three combiners were considered:

1. **X-Wing (chosen).** One shared secret, 32 bytes, SHA3-256 combiner specified in draft-connolly-cfrg-xwing-kem, final version -05, implemented by `github.com/cloudflare/circl/kem/xwing` v1.6.5 via `xwing.Encapsulate` / `xwing.Decapsulate`. Matches the requested X25519 + ML-KEM-768 pair. Does not reuse the P-384 CA key. The shared secret feeds `aes256gcm.go` with no second HKDF. Full HPKE `NewSender` + `Sender.Seal` on Go 1.26 is a different framing (HPKE AEAD, nonce `base_nonce XOR seq`) and is rejected for v1 because it would stop using `aes256gcm.go`. One-shot `hpke.Seal` drops AAD. Stdlib `PublicKey.encap` is unexported, so `crypto/hpke` is not a source of this 32-byte secret. The combiner is not hand-rolled.
2. **Concatenate P-384 ECDH and ML-KEM secrets, then HKDF (SP 800-56C style), or a P-384 hybrid KEM.** Stays on the current curve family and the current recipient key. Rejected for v1 because it couples the KEM private key to the CA signing key, and because the requested classical half is X25519, not P-384. SP 800-56C is the right reference if a later suite uses a NIST curve and a two-step KDF. It is not what v1 implements. The TLS hybrid `X25519MLKEM768` concatenates secrets and relies on the TLS transcript. The X-Wing draft says that TLS construction is not a general-purpose KEM. Vault blobs do not have a TLS transcript, so that concatenation is the wrong fit. The gRPC allow-list also leaves `X25519MLKEM768` unoffered.
3. **Composite signatures (ECDSA and ML-DSA-65) for v1.** Rejected for v1 because certificate verifiers, Atrium, browsers, and `@grpc/grpc-js` are not in this phase. It remains a candidate for the signature phase, with both signatures required. Whether the encoding is one composite blob or two independent signatures is open question 3. Until that is decided, the signature pull request is not implementable. Ed25519 stays on the external entitlement issuer only.

### mini KMS-owned hybrid versus one hybrid per SDK

Reimplementing X-Wing in `key-store.ts`, `rsa.go`, and both SDKs would fork the combiner and the byte layout. The CLI and the SDKs do not see layer 2 today: the API unwraps on the server (`clientSideDecrypt: false` at the vault, GPG, and token-vault call sites) and the CLI only removes `RSA:` / `HYB:`. Keeping the hybrid in `VaultService` means a flag flip does not ship a new CLI. The exception list is real and stays outside mini KMS: DPoP keys on the device, Traefik and edge TLS, Atrium RS256, GitHub `crypto_box_seal`, cloud CMK algorithms, and customer OpenPGP keys.

## Risks and open questions

Risks are migration, compatibility, and operability items.

| Risk | Severity | Mitigation |
| --- | --- | --- |
| A replica on the old image reads a row written as `MKHW` | High | Mode stays `off` until both replicas of that stack run the new image. Database snapshot before the first enable. Image rollback after hybrid writes is not supported. |
| Root rewrap misses `org_wrap_keys` | High | Same release as `009` adds the table to scanned and rewrapped counts, the report lines, `scannedCount`, and the `ErrCommitOutcomeUnknown` conclusive-check text. Keep `ErrActiveRootEscrow`. Update `rewrap_test.go`. |
| `009` missing from a hardcoded psql list | High | Mini KMS e2e script, test compose, and README setup block gain `009`. EnvSync `docker/minikms/migrations`, both compose files, `cli.ts`, and `minikms-migrations.test.ts` gain it in the deploy/image PR. The migration runs while the mode is `off`. |
| Insert p95 ratio above 1.05 | Medium | Gate in the benchmark section. Mode stays `off` process-wide. Fallback (DEK-level hybrid only) needs a fresh decision. |
| Backup restored onto an older mini KMS | Medium | One backup rule: database, root key, escrow seal key only when escrow is on, and an image that understands `MKHW`. Record the image digest in the backup manifest. The X-Wing private key stays out of the key bundle. |
| Go 1.26 default TLS groups on the gRPC listener | Medium | `CurvePreferences` is exactly `tls.X25519`, `tls.CurveP256`, `tls.CurveP384`, `tls.CurveP521`. That allow-list excludes `X25519MLKEM768`, `SecP256r1MLKEM768`, and `SecP384r1MLKEM1024`. Hybrid TLS is a later phase. |
| `client_side_decrypt` caller appears outside this repo | Medium | Hybrid rows return a precondition error, not a P-384-shaped blob. In-repo callers pass false. |
| Secret-history flag and vault flag enabled on different schedules | Low | They are independent. `secpit:v1:` does not require `MKHW`. Document both in the release notes when each ships. |
| Cloud CMK still wraps the tenant KEK with the cloud algorithm | Low for v1 | Out of v1. Azure client allows only `RSA-OAEP-256`. A cloud PQ wrap is a provider feature, not a mini KMS combiner. |
| Blob growth on large histories | Low | About 1 KB per new version. Historical rewrap multiplies that until old versions are destroyed. Capacity check is part of the rewrap dry-run (count of rows, estimated bytes). |

### Open questions

1. Does a later release need an organization allow-list on top of `MINIKMS_HYBRID_KEM_MODE`? v1 does not add one. The flag stays process-wide (`off` or `hybrid`, unset means `off`). Rollout is one dev stack, then one production stack, both replicas together. The rollout does not depend on this answer.
2. Should the secret-history seal (`ENVSYNC_SECRET_PIT_KMS_SEAL`) ship in the same release as the first hybrid write, or immediately before it? The seal does not depend on X-Wing. The call site is `createSecretStorePiT` either way.
3. For the signature phase, is the encoding the LAMPS composite signature draft, or two independent signatures under one version prefix? PR 7 is blocked on this question. It is not implementable from this document. The algorithm pair stays ECDSA P-256/P-384 plus ML-DSA-65 inside mini KMS. Ed25519 stays on the external entitlement issuer only. Neither Go 1.27 `crypto/mldsa` nor CIRCL `sign/mldsa` is a selected library.
4. Do any external BYOK clients set `client_side_decrypt`? In-repo callers pass false (`vault_entry.service.ts`, `gpg_key.service.ts`, `token-vault.service.ts`; `client.ts` defaults false). If an external caller exists, it needs a client KEM design before hybrid rows are enabled on a stack that serves it. v1 fails those reads closed for `MKHW`.
5. Should `org_wrap_keys` be escrowed under the existing Shamir flow (`KeyTypeOrgCA` is already a key type in `internal/escrow/manager.go`)? Recommendation: not in v1. The key is recoverable from the root via HKDF, the same way the org CA private key is. Confirm with operators who turn escrow on. The key bundle still does not hold the raw private key.
6. Hosted edge TLS (Cloudflare, as mentioned in `DEPLOY.md`) is outside this repository. Who tracks hybrid key exchange there is not decided by this design.

## References

- NIST FIPS 203, Module-Lattice-Based Key-Encapsulation Mechanism (ML-KEM). v1 parameter set ML-KEM-768.
- NIST FIPS 204, Module-Lattice-Based Digital Signature Standard (ML-DSA). Later phase, parameter set ML-DSA-65. Not used in v1. No library selected.
- draft-connolly-cfrg-xwing-kem (X-Wing: X25519 + ML-KEM-768, SHA3-256 combiner). The v1 construction. CIRCL implements final version -05.
- `github.com/cloudflare/circl` v1.6.5 (2026-08-05), package `github.com/cloudflare/circl/kem/xwing`. Docs: <https://pkg.go.dev/github.com/cloudflare/circl/kem/xwing>. This is the v1 implementation. That tag's `go.mod` says `go 1.25.0`.
- draft-irtf-cfrg-concrete-hybrid-kems, construction MLKEM768-X25519, which that draft identifies with X-Wing. HPKE KEM id `0x647a` is the number used as the internal `MKHW` suite tag. The stored bytes are the CIRCL ciphertext plus `crypto.Encrypt` output.
- Go 1.26 `crypto/hpke`, `mlkem768X25519.id` = `0x647a`. Cited for that id and for the rejected full-HPKE alternative (`NewSender`, `Sender.Seal`, `MLKEM768X25519()`, `HKDFSHA256()`, `AES256GCM()`). Not the v1 KEM API. Encapsulation is unexported (`PublicKey.encap`). One-shot `hpke.Seal` drops AAD.
- RFC 9180, HPKE. Not the v1 framing.
- NIST SP 800-56C, one-step/two-step KDF. Not used in v1. The reference if a later NIST-curve suite combines two shared secrets with HKDF instead of the X-Wing combiner.
- DEV-146 planning note: hybrid classical plus post-quantum, mini KMS owns the hybrid, long-lived secrets at rest first, about 3–5% on the insert path.

## Key Decisions

1. **mini KMS owns the hybrid.** EnvSync keeps calling `vaultWrite` / `encrypt`. CLI and SDKs do not implement X-Wing in v1. Device DPoP, edge TLS, Atrium, GitHub sealed boxes, cloud CMK, and OpenPGP stay outside that ownership.
2. **v1 KEM calls are `xwing.Encapsulate` and `xwing.Decapsulate` from CIRCL v1.6.5.** Return order is shared secret, then ciphertext. The 32-byte shared secret is the AES-256-GCM key in `aes256gcm.go`, with no second HKDF. The stored private key is the 32-byte `MarshalBinary` / `Pack` form, sealed with `crypto.Encrypt` under the org master key, AAD `wrap-key:{orgID}:{suite}`. The P-384 org CA key is not the hybrid recipient. `Scheme().Encapsulate` and `encryptOrgCAKey` are the wrong functions for this path.
3. **Flag off is the current ECIES writer.** Same algorithm, salt `envsync-ecies-v1`, org-id info, and org-id AAD. It is not a frozen ciphertext vector. `MINIKMS_HYBRID_KEM_MODE` defaults to `off` (unset means `off`), on the same pattern as `MINIKMS_DPOP_MODE`, and it is process-wide.
4. **Legacy blobs keep opening.** After the DEK opens, `MKHW` is handled before member or org-CA unwrap. A leading `0x04` stays on `ECIESDecrypt`. Unknown `MKHW` version or suite fails closed. No rewrite is required to deploy the reader.
5. **v1 stops at vault layer 2 plus an optional classical seal for secret history.** The seal is inside `createSecretStorePiT`. The value-returning readers open it. Signatures, DPoP, JWT, and hybrid TLS are a later phase. Layer 1 RSA stays so the CLI does not fork a combiner. Member wrap is later, not v1.
6. **The Go bump to 1.26.0 is required for CIRCL v1.6.5**, whose go line is 1.25.0, and it matches the CLI. The same PR sets `CurvePreferences` to `tls.X25519`, `tls.CurveP256`, `tls.CurveP384`, and `tls.CurveP521`, which excludes `X25519MLKEM768`, `SecP256r1MLKEM768`, and `SecP384r1MLKEM1024`. `golang.org/x/crypto` stays HKDF. `CGO_ENABLED=0` stays. Full HPKE `Sender.Seal` is rejected for v1 because it would stop using `aes256gcm.go`. The X-Wing combiner is not hand-rolled.
7. **The 90 ms figure is a planning input.** Acceptance is a same-host 1,000-sample p50/p95 ratio of at most 1.05 on `createEnv`, not a comparison against an undocumented production number. A miss leaves the mode `off` for the whole process.

## PR Plan

This task is the documentation step only. The pull requests below are proposed future work. None of them are opened by this document. PRs 2 through 6 are additive and classical by default. PR 7 is blocked on open question 3 and is not implementable from this document. PR 8 stays flag-off and waits on that same signature decision.

1. **Docs (this document).** Design only. No production code, no `go.mod` edit, no flag wired into deploy, no schema migration. Depends on nothing.
2. **mini KMS toolchain, X-Wing primitive, flag default `off`.** One PR, because the library requires the bump. Set `go 1.26.0` in `go.mod` and require `github.com/cloudflare/circl` v1.6.5. Change the `Dockerfile` builder from `golang:1.23-alpine` to `golang:1.26-alpine`, keep runtime `alpine:3.20`, and keep `CGO_ENABLED=0`. Set `go-version: "1.26"` in `.github/workflows/ci.yml`, `dev-build.yml`, `release.yaml`, and `release-bump.yml` (each of those files is `go-version: "1.23"` today; `ci.yml` has five steps). Update the README Go prerequisite and the Dockerfile sentence from "Go 1.24+" / "Go 1.24 builder → Alpine 3.21 runtime" to Go 1.26 and Alpine 3.20. `golang.org/x/crypto` stays the HKDF module. Add `xwing.Encapsulate` / `xwing.Decapsulate` behind `MINIKMS_HYBRID_KEM_MODE`, with the `MKHW` layout. The off-mode test asserts: output does not start with `MKHW`; `ECIESDecrypt` under the org CA succeeds with salt `envsync-ecies-v1` and org-id info and AAD; the leading byte is `0x04`. No frozen hex vector and no test-only RNG hook. In `cmd/minikms/main.go`, set `CurvePreferences` to exactly `tls.X25519`, `tls.CurveP256`, `tls.CurveP384`, `tls.CurveP521`. No vault call site switches yet, or the call site switches only under `hybrid` while tests prove `off` never emits `MKHW`. Depends on PR 1 for the layout. Reviewable without EnvSync.
3. **mini KMS vault opt-in, migration `009`, rewrap counts, log counters.** `VaultService.Write` uses `xwing.Encapsulate` when the mode is `hybrid`. On a unique violation, re-read `org_wrap_keys`. After `decryptVaultKMS`, branch on `MKHW` before `unwrapOrgCAForManagedMember` and before the `client_side_decrypt` wrap return. Unknown version or suite fails closed. Check `len(ct) == 1120` and `len(sk) == 32` before `xwing.Decapsulate`. Store the 32-byte packed private key with `crypto.Encrypt`, AAD `wrap-key:{orgID}:{suite}`. Add `migrations/009_org_wrap_keys.sql` and append it in `scripts/e2e-test.sh`, `docker-compose.test.yaml`, and the README Database Setup block (through `009`). The migration runs when the mode is `off`. Extend `cmd/minikms-rewrap` so `org_wrap_keys` is in `scannedCount`, the report lines, and the `ErrCommitOutcomeUnknown` conclusive-check wording, and so the `postgres.go` comment no longer omits it from the updated tables. Keep `ErrActiveRootEscrow` and dry-run-then-confirm. Update `rewrap_test.go`. `client_side_decrypt` on `MKHW` returns a precondition error. Add the structured log counters (`op`, `suite`, `result`) and the audit `details` suite suffix. No new metrics module. Depends on PR 2.
4. **EnvSync secret-history seal, flag default `"false"`.** Add `ENVSYNC_SECRET_PIT_KMS_SEAL` in `packages/envsync-api/src/utils/env.ts`. Seal inside `SecretStorePiTService.createSecretStorePiT` with prefix `secpit:v1:` and AAD `secret-pit:${orgId}:${appId}:${envTypeId}:${key}`. Open in `getSecretStorePiTById`, `getSecretStorePiTsByVariable`, `getCurrentSecretState`, `getEnvsTillPiTId`, `getEnvsTillTimestamp`, `getEnvDiff`, `getEnvDiffByTimestampRange`, and `getVariableTimeline`, before compare or vault write. Leave `getSecretStorePiTs` as metadata. The seal wraps the string the caller already passes (`RSA:` / `HYB:` where that caller ran `smartEncrypt`; `definition.value` / `existing.value` in `packages/envsync-api/scripts/cli.ts`; the current vault cell on delete, which may be plaintext). No prefix check inside `createSecretStorePiT`. Service openers open `secpit:v1:` and leave a historical `KMS:v1:` cell unchanged. `rollbackSecretsToPitId`, `rollbackSecretsToTimestamp`, `rollbackSecretVariableToPitId`, and `rollbackSecretVariableToTimestamp` open that cell with AAD `secret:${org}:${app}:${env}:${key}`, which stays distinct from `secret-pit:${orgId}:${appId}:${envTypeId}:${key}`. Rollback writes the opened string into the vault, then the pit insert seals again. Do not extend `plaintext-scrub.service.ts` to rewrite secret values. No X-Wing code in TypeScript. Depends on the KMS encrypt RPC that already exists. Can merge in parallel with PR 2. Should merge before or with the first production `hybrid` enable so new secret history is not left as the raw caller string. It is not a technical blocker for PR 3.
5. **Deploy wiring and the EnvSync copy of `009`, mode still `off`.** Copy `009_org_wrap_keys.sql` into `docker/minikms/migrations`. Append it in `docker-compose.yaml`, `docker-compose.prod.yaml`, and `packages/deploy/src/cli.ts` `MINIKMS_MIGRATE_SQL`. Assert the filename in `packages/deploy/src/minikms-migrations.test.ts`. This PR depends on that EnvSync SQL list: the image pin bump that can write `org_wrap_keys` ships with these appliers, or it depends on an EnvSync change that contains them. `packages/deploy/src/render.ts` passes `MINIKMS_HYBRID_KEM_MODE=off` the way `minikmsDpopEnvironment` passes DPoP mode. Does not enable `hybrid`. Depends on PR 2's variable existing in the pinned image and on PR 3's SQL file to copy.
6. **Rewrap of existing vault rows.** New `minikms` admin command, dry-run then confirm, modeled on `cmd/minikms-rewrap`. Rewrites legacy inner blobs to `MKHW` as new versions. Does not run unless the mode is `hybrid` and the operator confirms. Depends on PR 3. This is separate from root rewrap of `org_wrap_keys`, which is in PR 3.
7. **Signatures. Blocked.** Not an implementable PR until open question 3 chooses an encoding (LAMPS composite versus two independent signatures). The algorithm choice, once that encoding exists, is ECDSA P-256 and P-384 plus ML-DSA-65 inside mini KMS, both required, flag `MINIKMS_HYBRID_SIGN_MODE` default `off`. Ed25519 is only for the external entitlement issuer. Go 1.27 `crypto/mldsa` and CIRCL `sign/mldsa` are not selected here. Session JWT and PKI are the intended first signers after the encoding is chosen. Does not depend on vault hybrid being enabled.
8. **Protocol surfaces.** DPoP (web, CLI, API, mini KMS), Atrium token algorithms, then hybrid gRPC groups and edge TLS. The classical `CurvePreferences` allow-list is already in PR 2 and is not this PR. Each sub-step is its own review. Anything that adds a mini KMS signer waits on the signature-encoding decision and stays flag-off. Edge TLS may proceed on its own schedule because Traefik and Cloudflare are not mini KMS. No client in this phase may require a hybrid proof while the server default is still ES256.

PR 4 can proceed beside PR 3. PR 5 waits on the `009` file from PR 3 and on the image that contains PR 2's flag. PR 6 waits for PR 3. PR 7 is blocked. PR 8 stays flag-off. The documentation PR contains none of their code.
