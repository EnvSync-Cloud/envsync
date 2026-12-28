# Local MCP OAuth end-to-end

Runs the MCP OAuth login flow against an isolated Docker Compose stack. It does not call production and it does not use the default Compose project.

```bash
bun run e2e:mcp-oauth
```

Run it from the monorepo root. The command boots Postgres, Redis, RustFS, Mailpit, OpenFGA, miniKMS, and Atrium `0.2.0-rc.22`, then starts the enterprise API and the MCP server on offset ports. Playwright drives identifier-first login, the consent screen, and the organization selector. The process tears down only the `envsync-mcp-oauth-e2e` project and the API and MCP processes it started.

Assertions are printed as `1 pass` or `1 fail` plus a short redacted status. A JSON report is written to `/tmp/envsync-mcp-oauth-e2e/report.json`. Consent and organization screenshots are written to `/Users/bravo68web/envsync-pm/e2e-shots/`.

The Atrium config used here is a generated copy. It keeps the image pin, turns organization selection on, points the issuer at the offset port, and adds the `token_vault` optional scope that `renderAtriumConfig` already emits. The shared `docker/atrium/config.yaml` is not modified.

Logs and the report keep counts, ids, and error codes. Tokens, client secrets, and key material are redacted.
