---
name: product-copy
description: User-facing text and naming conventions across the monorepo. Use when writing or reviewing UI copy, error messages, CLI output strings, or naming org-related features.
---

# Product Copy

- Say **Organization** in product UI and copy. "Workspace" is deprecated (`/auth/create-workspace` and the create-workspace dialog are removed); Project/App is the work unit.
- Match existing feature naming (applications, environments, secrets, integrations, sync runs) — check neighboring screens before inventing a term.
- Error messages state what failed and the next action. Never leak secrets, tokens, key material, or request/response bodies — including in logs and span attributes (`cli-commands` skill).
- CLI: human text goes through `presentation/formatters`; `--json` output is machine-consumable and must stay stable.
- Sentence case for UI labels; CLI commands/flags follow the existing kebab/snake conventions.
- Analytics events and audit mapping live in `packages/envsync-analytics`; never put secret values, tokens, or key material in event properties.
