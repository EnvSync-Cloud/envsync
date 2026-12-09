# Agent platform

Product plan for the credential broker, MCP agent guide, AI gateway, and first-visit setup.
The current MCP, agent, and token-vault code can change in place. No install depends on the old write tools.

## What we learned

Infisical Agent Vault keeps the real credential on a proxy. An orchestrator opens a session, the agent holds only that session token, and every outbound call is intercepted so the proxy can attach the secret. Varlock does the same job on one host: the agent sees placeholders, and the broker injects the real value at the network boundary. Both products exist so a prompt-injected agent cannot read the key.

NetBird Agent Network is the audit model, not the transport. A provider key stays on the server. Each request has a caller, an auth group, a provider, token counts, a cost, and a reason. Requests roll up into sessions. Usage is recorded even when the long access log is trimmed. The screenshot in this work is that sessions view: activity, user or agent, auth group, provider, requests, tokens, cost, and reason.

EnvSync already has a different secret shape. Token Vault gives the model a reference, and `envsync token-vault exec` injects the value into a child process. MCP tools can list projects and secrets, and `create_secret` stages a change request. Self-host creates the first organization only through the deploy CLI setup token.

## Decisions

1. **Direct API, no intercept proxy.** EnvSync calls the upstream itself. The agent sends a service id, a method, and a path to `/api/broker/call`. It never receives the upstream credential, and it does not set `HTTP_PROXY`. A proxy would mean a new TLS intercept CA, a sidecar, and a VPN-shaped product. The session token is enough.

2. **Broker sessions are a new credential.** A session token (`evb_…`) is hashed at rest, bound to an org and a bundle of services, and expires within 24 hours. It is not an Atrium user session and not an `mcp_agent_token`.

3. **Step-up is a short human confirmation.** A service or a gateway provider can require it. The agent call returns `STEP_UP_REQUIRED` until an org manager confirms that session (`step_up_until`, five minutes) or presents a step-up grant (`evs_…`). MCP create, update, and delete tools require the same grant in `X-EnvSync-Step-Up`.

4. **Env and secret writes stay on the CLI.** MCP still lists `create_secret`, `update_secret`, and `delete_secret` so the agent can see the contract. A call is validated, attributed, and written to `mcp_tool_audit` without the secret value. It does not stage or apply a change. With step-up, the result is `cli_only`. Without step-up, the result is `STEP_UP_REQUIRED`. Token Vault already rejects a value on `token_vault_request_secret`; that attempt is now audited too.

5. **MCP is a full server, not only a tool list.** `initialize` advertises tools, resources, and prompts. `envsync://agent-guide` and one resource per tool are the agent guide. The `agent_guide` prompt and the `get_agent_guide` tool return the same text.

6. **The AI gateway is a broker service with usage.** An AI provider stores its key sealed on the server, plus allowed models, prices, an auth group, and an optional step-up flag. Agents call `/api/ai/v1/chat/completions` with the session token. EnvSync attaches the provider key, forwards to the provider base URL, and records tokens and cost. Prompts are not stored. The dashboard page is Usage & Logs, with requests and sessions.

7. **First organization can be created from the dashboard.** Only when the install is self-hosted and no organization exists. Later organizations stay on the deploy CLI and entitlement claims. Hosted signup is unchanged. `scripts/bootstrap-first-org.ts` calls the same endpoint. The deploy CLI setup token still works.

8. **Sealing.** Provider and service credentials use AES-256-GCM. The key is `ENVSYNC_BROKER_DATA_KEY` when set (32 bytes, base64 or hex). Otherwise the API generates one install key and stores it in `broker_install_key`. The plaintext is not returned after create. A later change can wrap that key with miniKMS.

## Call flow

```text
orchestrator (org member)
  POST /api/broker/sessions          -> evb_ session token
agent
  POST /api/broker/call              -> EnvSync attaches the credential and calls upstream
  POST /api/ai/v1/chat/completions   -> same, plus token and cost rows
manager
  POST /api/broker/sessions/:id/step-up
```

A denied call is still a row: decision, reason, caller, provider. An allowed AI call adds model, input tokens, output tokens, and cost.

## Stack

| PR | Branch | Delivers |
|----|--------|----------|
| 1 | `feat/agent-broker` | Broker services, bundles, sessions, direct call, step-up, sealed credentials |
| 2 | `feat/mcp-agent-guide` | Agent-guide resources and prompts, CLI-only secret writes, step-up on CUD, audit |
| 3 | `feat/ai-gateway` | AI providers, chat gateway, usage and access logs, dashboard page |
| 4 | `feat/first-visit-onboarding` | First-visit org create, bootstrap script, edition docs |

Each branch starts from the previous one. The base of PR 1 is `native/ai`.
