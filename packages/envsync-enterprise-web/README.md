# envsync-enterprise-web

**License:** Proprietary. See [LICENSE](./LICENSE).

The enterprise pages of the dashboard. `apps/envsync-web` (MIT) adds them when it is built for the
enterprise edition. An open source build leaves them out and never reads this package.

| Folder           | What it holds                                                                    |
| ---------------- | -------------------------------------------------------------------------------- |
| `src/routes`     | The pages. A file's place is its address, next to the dashboard's own routes     |
| `src/modules.ts` | `extraPages`: where each page sits in the sidebar, and who sees it               |
| `src/data`       | Server functions. `*.server.ts` never reaches the browser                        |
| `src/components` | Parts of the pages, by subject                                                   |

- Everything shared comes from the dashboard through `@shell/*` (`apps/envsync-web/src/*`).
- Only the dashboard's server calls the API, with `@envsync-cloud/envsync-ts-sdk`. Manage calls go to
  `/api/v1/manage/...` on the same address.
- A page and its line in `extraPages` come and go together. `tests/package-boundary.test.ts` checks that.

How to add a page: `.agents/skills/web-modules/SKILL.md`.
