import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

const appDir = join(import.meta.dir, "../..");
const outDir = join(appDir, ".tmp/boundary");
const files = (pattern: string, cwd: string) => [...new Bun.Glob(pattern).scanSync({ cwd })];

const BUILD_MS = 120_000;
let bundle: { name: string; text: string }[] = [];

beforeAll(async () => {
  const build = Bun.spawn(
    ["bun", "--bun", "vite", "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"],
    {
      cwd: appDir,
      env: { ...process.env, NODE_ENV: "production", VITE_SERVER_LICENSE: "enterprise" },
      stderr: "pipe",
    },
  );
  if ((await build.exited) !== 0) throw new Error(await new Response(build.stderr).text());
  const assets = join(outDir, "client/assets");
  bundle = await Promise.all(
    files("**/*.js", assets).map(async (name) => ({
      name,
      text: await Bun.file(join(assets, name)).text(),
    })),
  );
}, BUILD_MS);

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

const withText = (pattern: RegExp) =>
  bundle.filter(({ text }) => pattern.test(text)).map(({ name }) => name);

test("the browser gets no address of the API", () => {
  expect(bundle.length).toBeGreaterThan(10);
  // Addresses as the API spells them. PostHog has some of its own under `/api/`, and so does OpenRouter.
  const paths =
    /(?<!openrouter\.ai)\/api\/(v1|auth|access|app|env|secret|onboard|onboarding|machine_vault|token_vault|saml|setup|user|org|role|team|api_key|webhook|audit_log|certificate|gpg_key|change_request|permission|feature_flags?)\b/;
  expect(withText(paths)).toEqual([]);
});

test("the browser gets no server secret and no session id", () => {
  // The device proof (`dpop+jwt`) is signed in the browser. The private key stays in IndexedDB.
  expect(withText(/WEB_SESSION_SECRET|API_INTERNAL_URL|envsync_session/)).toEqual([]);
});

test("zone.js stays out, because it replaces Promise and server functions then answer with nothing", () => {
  expect(withText(/ZoneAwarePromise|__zone_symbol__/)).toEqual([]);
});

test("pages ask the server, never another address", async () => {
  const roots = [join(appDir, "src"), join(appDir, "../../packages/envsync-enterprise-web/src")];
  const asking: string[] = [];
  for (const root of roots) {
    for (const name of files("**/*.{ts,tsx}", root)) {
      if (/(^|\/)(server|telemetry)\/|\.functions\.ts$|\.test\.tsx?$|^lib\/dpop-channel\.ts$/.test(name)) continue;
      const text = await Bun.file(join(root, name)).text();
      if (/(?<![.\w])fetch\(|new (XMLHttpRequest|EventSource|WebSocket)\(|sendBeacon\(/.test(text)) {
        asking.push(name);
      }
    }
  }
  expect(asking).toEqual([]);
});
