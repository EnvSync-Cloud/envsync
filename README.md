<p align="center">
  <a href="https://envsync.cloud">
    <img src="brand/envsync-banner-solid-dark.png" alt="EnvSync" width="480" />
  </a>
</p>

<h3 align="center">Give agents access to your secrets. Not the secrets.</h3>

<p align="center">
  The open-source platform for environment variables and secrets, <br />
  shared by your AI agents, CI jobs and developers.
</p>

<p align="center">
  <a href="https://docs.envsync.cloud">Docs</a> ·
  <a href="https://envsync.cloud">Website</a> ·
  <a href="https://app.envsync.cloud">EnvSync Cloud</a> ·
  <a href="https://docs.envsync.cloud/envsync/self-hosting/overview">Self-hosting</a> ·
  <a href="https://api.envsync.cloud/docs">API</a>
</p>

<p align="center">
  <a href="https://github.com/EnvSync-Cloud/envsync/releases"><img src="https://img.shields.io/github/v/release/EnvSync-Cloud/envsync?include_prereleases" alt="Latest release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT%20%2B%20Enterprise-blue" alt="License: MIT and Enterprise" /></a>
  <a href="https://github.com/EnvSync-Cloud/envsync"><img src="https://img.shields.io/github/stars/EnvSync-Cloud/envsync" alt="GitHub stars" /></a>
</p>

## Features

- **[Secrets and variables](https://docs.envsync.cloud/envsync/core-concepts/secrets-and-variables)**: One source of truth for every project and environment, with rollback.
- **[Change requests](https://docs.envsync.cloud/envsync/core-concepts/approvals-and-change-requests)**: Human-in-the-loop reviews for every agent change to your secrets—nothing applies without approval.
- **[Agent access](https://envsync.cloud/llms.txt)**: Let your agents talk to your apps and services—never your secrets.
- **[Audit log](https://docs.envsync.cloud/envsync/security/audit-logging)**: Full auditability for every action—whether taken by an agent or a human.
- **[Encryption](https://docs.envsync.cloud/envsync/security/encryption-and-kms)**: Keys are handled by our miniKMS service using quantum-resistant AES-256-GCM envelope encryption with isolated per-tenant key hierarchies and zero plaintext at rest.
- **[Integrations](https://docs.envsync.cloud/envsync/integrations/provider-integrations)**: Sync secrets to 28 providers — GitHub, GitLab, Vercel, AWS, and the rest — plus Slack and Discord webhooks and log forwarding.

Some features, including agent access and integrations, are not in the open-source edition. [Compare editions](./EDITIONING.md).

## Quick start

```bash
curl -fsSL https://cli.envsync.cloud/install.sh | sh

envsync onboard                       # create an account or sign in
envsync app create --name my-app
envsync init                          # link this directory to the project
envsync push                          # upload your local values
envsync pull                          # fetch them anywhere else
```

Next: [CLI guide](https://docs.envsync.cloud/cli) · [CI/CD](https://docs.envsync.cloud/envsync/integrations/ci-cd) · [TypeScript and Go SDKs](https://docs.envsync.cloud/envsync/integrations/sdks)

## Self-hosting

Run the open-source edition on your own Linux server with the [deploy CLI](https://docs.envsync.cloud/envsync/self-hosting/deploy-cli). Start with the [self-hosting overview](https://docs.envsync.cloud/envsync/self-hosting/overview).

## Contributing

Contributions are always welcome. See [developer guide](https://docs.envsync.cloud/envsync/developer/contributing) to run EnvSync locally.

## Security

Please report vulnerabilities to [security@envsync.cloud](mailto:security@envsync.cloud), not in public issues.

## License

The core is [MIT](./LICENSE). Enterprise packages are covered by [LICENSE.enterprise](./LICENSE.enterprise).
