---
name: design-tokens
description: Shared design tokens and primitives from packages/envsync-ui. Use when styling any EnvSync surface, picking theme colors, adding primitives, or fixing light/dark contrast.
---

# Design Tokens

Tokens live in MIT `envsync-ui`: `tokens.css` (`:root` / `.dark`), `tailwind-preset.ts`, primitives `button`, `badge`, `card`, `input`, `cn()`.

## Rules

- Consumer Tailwind configs take the `envsync-ui/tailwind-preset` and include `../../packages/envsync-ui/src/**/*.{ts,tsx}` in `content`, or primitive classes don't generate.
- Apps must not fork `:root` / `.dark` blocks. App `src/components/ui/*` are shadcn copies — fix the primitive in `envsync-ui` and re-copy; don't patch copies.
- New code imports the package (`envsync-ui/button`), not app re-exports.

## Color traps

- Light `--primary` is EnvSync green `153 74% 44%` with dark label text.
- Dark `--primary` is near-white `0 0% 98%` with near-black label text — primary buttons on dark stay readable this way.
- Green on dark surfaces is `--accent-ink` / `--accent-tint`, never `--primary`.
- `apps/envsync-landing` forces dark theme (`forcedTheme="dark"`); its design system lives in [DESIGN.md](../../../apps/envsync-landing/DESIGN.md) — no full-bleed green hero with white type; green `#0f7a45` is diagram/status color and the closing band only.
