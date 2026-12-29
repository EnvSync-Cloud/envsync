# EnvSync landing site

TanStack Start on Bun, prerendered to `dist/` and served by Cloudflare. Dev server: `bun run dev` → http://localhost:8002.

## Skills: load before working

| Task | Skill |
| ---- | ----- |
| Pages, copy, SEO, redirects, cookies, build | `landing-pages` |
| Interactive demos, the dashboard demo, the agent story | `landing-demos` |

[README.md](./README.md) has the setup and configuration, [DESIGN.md](./DESIGN.md) how it should look and read.

## Where things go

| Folder | Holds | May import |
| ------ | ----- | ---------- |
| `src/routes` | One file per address: its head, its loader and the order of its sections | Anything but telemetry |
| `src/content` | Words, prices, links and sample data | `lib` |
| `src/lib` | Logic without markup, tests beside it | `content` |
| `src/telemetry` | PostHog, HyperDX, OpenTelemetry | `lib`, `content` |
| `src/components/ui` | Controls any page can use: buttons, fields, tabs, icons | `lib`, `content` |
| `src/components/drawings` | The logo, the robot, rings, glow and logo wall | `ui`, `lib`, `content` |
| `src/components/site` | Header, footer, phone menu, 404 | Any component |
| `src/components/{home,product,use-case,onboarding,cookies,dashboard}` | One feature each | Everything above, never each other |
| `src/components/*.ts(x)` | Page layout parts, and `nearby-parts.ts`, which joins the features | Any component |

`src/layers.test.ts` checks this. Types may come from anywhere. If it fails, move the shared piece down a folder instead of widening the list.

## Rules

- One component people would look for by name per file. Small helpers used only there stay with it.
- Split a file when it holds parts that change for different reasons, not at a line count. `src/content` files are long on purpose.
- Import from the file itself. The only index files are the ones that decide what loads together.
- Comments say why, or give a unit or limit. Never what the code already says.
- Never import `@/telemetry` statically.
