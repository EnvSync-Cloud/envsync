---
name: landing-demos
description: Interactive parts of apps/envsync-landing - product and use case demos, the homepage rule cards, the agent story and the dashboard demo. Use when adding, changing or debugging one of these, or adding a dashboard screen.
---

# Landing demos

Where files go and what may import what is in [AGENTS.md](../../../apps/envsync-landing/AGENTS.md).

## Add a demo to a page

1. Write it in `src/components/product` or `src/components/use-case`. Its first state has to make sense untouched.
2. Put anything that can be computed in `src/lib` with a test, as `spend.ts` and `agent-rule.ts` do.
3. Wrap it with `nearby()` in `src/components/nearby-parts.ts`, in `DEMOS` for a use case or beside the body of its product.
4. Check that its words are in the built HTML. If they are missing, the route's `loader` does not preload it.

`nearby()` puts a `div` around the part. If the part was a grid or flex child, stretch or unwrap that `div` as `minikms.tsx` and `routes/index.tsx` do.

## Homepage

- **Rule cards**: one file per card in `home/rules`. `home/rule-cards.tsx` holds only their titles and order.
- **Agent story**: the script is data in `src/content/story.ts`, the player is `src/lib/story.ts`, and `home/agent-story.tsx` draws it. Change what happens in the first, not the last. Moving parts are written straight to the page by `use-beat-clock.ts`, so do not put them in React state.

## The dashboard

| Part | File |
| ---- | ---- |
| Sample data | `src/content/dashboard.ts` |
| Screen names, icons, buttons, sidebar links | `dashboard/views.ts` |
| Which component is which screen | `dashboard/screens.tsx` |
| Screens that are one table | `dashboard/tables`, sharing `cells.tsx` |
| Buttons, badges, menus, cards | `dashboard/parts` |
| Moving between screens, toasts, request states | `dashboard/dashboard-context.ts` |

To add a screen: add it to `DashboardView` and `VIEWS`, write the component, then add it to `SCREENS` and `LATER`. TypeScript complains about the first and third. Nothing complains about a screen missing from `LATER`; it just loads late.

- Use `phone:` and `slim:`, which follow the window of the demo, and `dash-*` colors. The page's own breakpoints and colors are wrong in here.
- Controls that only work in the real product call `later()`.
- Keep keyboard shortcuts on the demo's window, never on `document`.
- No sample value may look like a real key. Gitleaks runs on every PR.

## Traps

- When a pressed button disappears, move focus to what replaces it, or a keyboard user starts again at the top.
- State that depends on time or screen size starts at a fixed value and changes in an effect. The page is prerendered.
- Never put a context provider that changes above a `nearby()` part. React then drops that part's HTML.
