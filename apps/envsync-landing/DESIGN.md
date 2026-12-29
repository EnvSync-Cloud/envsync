# Landing design

The site explains a security product to people who are deciding whether to trust it. It should feel calm and exact. It shows how things work and lets people try them, and it says what the product does not do.

Tokens live in [`src/styles/app.css`](./src/styles/app.css). That file is the source for every value; this one explains the choices.

## Two looks

Dark is the default. The toggle in the footer switches to light, and the choice is remembered.

Both looks use the same tokens with different values. Use `bg-frame` or `text-muted` and both work. Never write a hex color in a component, and never write a `dark:` class.

## Color

The page is near black or near white, and gray does most of the work. Green means one of three things: this is the action to take, this is allowed, or this is EnvSync.

| Token               | Use                                                      |
| ------------------- | -------------------------------------------------------- |
| `ground`            | The page                                                 |
| `frame`             | A panel on the page                                      |
| `surface`, `raised` | Something on top of a panel                              |
| `ink`, `muted`      | Main text, supporting text                               |
| `line`              | Borders. `line-strong` for form fields                   |
| `accent`            | Green fills, always with `on-accent` text                |
| `accent-ink`        | Green text and icons. It is darker in light, to be legible |
| `danger`, `warn`    | Refused or exposed, and waiting for someone              |

Color never carries meaning alone. A word or an icon says it too.

## Type

- **Funnel Display** for headings and large numbers, weight 500, tightly spaced.
- **Funnel Sans** for everything else. Body text is 18px, or 17px on phones.
- **EnvSync Sans** (`font-dash`) only inside the dashboard, at 13px, because the product uses it.
- **EnvSync Mono** for code, commands and key names only.

Headings are sentence case. There are no small uppercase labels above them.

## Layout

- The page is up to 1360px wide. Reading sections stop at 1120px.
- Sections are `--section-gap` apart. Space separates them, not lines or alternating backgrounds.
- Corners: 8px controls, 12px cards, 16px panels, 24px for the large stage. Buttons are pills.
- Classes start from the wide layout and narrow with `max-*`: `max-lg` (1020px) stacks columns, `max-md` (760px) is a phone, `max-sm` and `max-xs` are small phones. Nothing may scroll sideways at 320px.
- The dashboard follows the width of its own window, not the page: use `phone:` (820px and under) and `slim:` (1000px and under) in `src/components/dashboard`. Its colors are the `dash-*` tokens and stay separate from the page colors.
- Targets are at least 44px on touch screens. `pointer-coarse:min-h-11` does that.

## Parts to reuse

- `button(tone, size)`: `main` for the one main action in a view, `go` for the green header button, `soft` and `key` for the rest.
- `PageHead`, `Section`, `H2`: the frame of every page.
- `Steps`, `Duo`, `Choices`, `GoodToKnow`, `NextPages`: the parts of an article page.
- `CardPage`, `Field`, `Submit`, `FormError`: the forms.
- `CookieBanner`: the corner card. Reject and accept always look the same, and nothing is ticked in advance.
- `Haze`: the grainy green glow. One per panel, behind a demo, never behind plain text.

The rings come from the logo. They stand for layers of protection: a lit ring is a lock that holds. Do not use them as decoration.

## Demos

Every demo answers one question, and people can operate it. It starts in a state that already makes sense, because many will not touch it. Example data says it is an example.

## Motion

Motion explains a change of state. Most of it takes 150 to 350ms and uses `ease-quint`. Nothing moves in a loop next to text someone is reading, and demos pause when out of view.

Blocks below the fold fade in and rise 24px over 700ms the first time they are scrolled to. `src/lib/reveal.ts` does this for every page, so a new section needs nothing. Add `data-reveal-each` to a grid whose items should come in one by one.

With reduced motion on, everything jumps to its end state and the page still makes sense. For motion driven by script, check `useReducedMotion()`.

## Writing

- Short, plain sentences. Say what happens: "The key joins the call on its way out."
- Say **Organization**, never workspace.
- Every number has its source next to it.
- Every product and use case page ends with its limits, under "Good to know before you start".
- Never claim a certificate we do not hold. `/trust` lists what is pending.
