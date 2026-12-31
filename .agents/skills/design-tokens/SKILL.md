---
name: design-tokens
description: Shared design tokens and primitives from packages/envsync-ui. Use when styling any EnvSync surface, picking theme colors, adding primitives, or fixing light/dark contrast.
---

# Design Tokens

**The dashboard doesn't use this package.** Its tokens and classes are in `apps/envsync-web/src/styles/design.css` and its components in `apps/envsync-web/src/components/ui`. Neither does `apps/envsync-landing`. What follows is for a new surface that takes `envsync-ui`.

Tokens live in MIT `envsync-ui`: `tokens.css` (`:root` / `.dark`), `tailwind-preset.ts`, primitives `button`, `badge`, `card`, `input`, `cn()`.

## Rules

- Consumer Tailwind configs take the `envsync-ui/tailwind-preset` and include `../../packages/envsync-ui/src/**/*.{ts,tsx}` in `content`, or primitive classes don't generate.
- Apps must not fork `:root` / `.dark` blocks. Fix a primitive in `envsync-ui`, not in a copy.
- New code imports the package (`envsync-ui/button`), not app re-exports.

## Color traps

- Light `--primary` is EnvSync green `153 74% 44%` with dark label text.
- Dark `--primary` is near-white `0 0% 98%` with near-black label text — primary buttons on dark stay readable this way.
- Green on dark surfaces is `--accent-ink` / `--accent-tint`, never `--primary`.
- `apps/envsync-landing` has its own tokens and does not use this package. See the `landing-pages` skill and its [DESIGN.md](../../../apps/envsync-landing/DESIGN.md).
