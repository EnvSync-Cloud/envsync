import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";

import { expect, test } from "bun:test";

const appDir = `${import.meta.dir}/../..`;
const dockerfile = `${appDir}/../../docker/web.Dockerfile`;
const bundlePath = `${appDir}/dist/standalone/server.js`;

/** The production bundle may import only these. Node builtins need no install. */
const ALLOWED = ["./dist/server/server.js", "crypto", "path"];

function specifiers(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
    found.add(match[1].replace(/^node:/, ""));
  }
  return [...found].sort();
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

test("web image copies the standalone bundle and not loose server sources", async () => {
  const source = await Bun.file(dockerfile).text();
  expect(source).toContain("COPY dist/standalone/server.js ./server.js");
  expect(source).toContain('CMD ["bun", "server.js"]');
  expect(source).not.toContain("COPY server.ts");
  expect(source).not.toContain("csp.server.ts");
  expect(source).not.toContain("dashboard-headers.ts");
});

test("standalone server bundle serves health and html with no node_modules", async () => {
  const build = Bun.spawn([process.execPath, "run", "bundle:server"], {
    cwd: appDir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [buildOut, buildErr, buildCode] = await Promise.all([
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
    build.exited,
  ]);
  if (buildCode !== 0) {
    throw new Error(`bundle:server exited ${buildCode}\n${buildOut}\n${buildErr}`);
  }

  const bundle = await Bun.file(bundlePath).text();
  expect(specifiers(bundle)).toEqual(ALLOWED);
  expect(bundle).not.toContain("node_modules");
  expect(bundle).not.toContain("@tanstack/react-start");
  expect(bundle).not.toContain('from "./src/');
  expect(bundle).not.toContain("/Users/");

  const dir = `${tmpdir()}/envsync-web-standalone-${process.pid}-${Date.now()}`;
  await Bun.write(
    `${dir}/dist/server/server.js`,
    [
      "export default {",
      "  fetch() {",
      "    return new Response(",
      '      "<!doctype html><html><body>ready<script>window.__ready = true</script></body></html>",',
      '      { headers: { "content-type": "text/html; charset=utf-8" } },',
      "    );",
      "  },",
      "};",
      "",
    ].join("\n"),
  );
  await Bun.write(`${dir}/dist/client/ping.txt`, "pong\n");
  await Bun.write(`${dir}/server.js`, bundle);
  expect(await Bun.file(`${dir}/node_modules`).exists()).toBe(false);

  const port = await freePort();
  const child = Bun.spawn([process.execPath, "server.js"], {
    cwd: dir,
    env: { PATH: process.env.PATH ?? "", PORT: String(port), NODE_ENV: "production" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdoutTask = new Response(child.stdout).text();
  const stderrTask = new Response(child.stderr).text();
  const stop = async () => {
    if (child.exitCode !== null) return;
    child.kill();
    const exited = await Promise.race([child.exited.then(() => true), Bun.sleep(1000).then(() => false)]);
    if (!exited && child.exitCode === null) child.kill(9);
    await child.exited;
  };

  try {
    let ready = false;
    let last = "";
    for (let attempt = 0; attempt < 50; attempt++) {
      if (child.exitCode !== null) break;
      try {
        const health = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(500) });
        if (health.ok) {
          ready = true;
          break;
        }
        last = `status ${health.status}`;
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
      }
      await Bun.sleep(100);
    }
    if (!ready) {
      await stop();
      throw new Error(`standalone server did not start (${last})\n${await stdoutTask}\n${await stderrTask}`);
    }

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.text()).toBe("ok");

    const page = await fetch(`http://127.0.0.1:${port}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("ready");
    const policy = page.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self' 'sha256-");
    expect(policy).not.toContain("unsafe-inline");

    const file = await fetch(`http://127.0.0.1:${port}/ping.txt`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe("pong\n");

    const again = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(again.status).toBe(200);
    expect(child.exitCode).toBeNull();
  } finally {
    await stop();
    await Promise.all([stdoutTask, stderrTask]);
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);
