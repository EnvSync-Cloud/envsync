import { expect, test } from "bun:test";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chainOf, splitCertificates } from "./certificate-chain";

/** Makes root → organization → environment → service with the openssl on this machine. */
function makeChain() {
  const dir = mkdtempSync(join(tmpdir(), "chain-"));
  const at = (name: string) => join(dir, name);
  const run = (...args: string[]) => {
    const { exitCode, stderr } = Bun.spawnSync(["openssl", ...args], { stderr: "pipe" });
    if (exitCode) throw new Error(stderr.toString());
  };
  writeFileSync(at("ca.ext"), "basicConstraints=critical,CA:TRUE\n");
  writeFileSync(at("leaf.ext"), "basicConstraints=CA:FALSE\n");
  const names = ["root", "organization", "environment", "service"];
  for (const [index, name] of names.entries()) {
    run("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", at(`${name}.key`));
    run("req", "-new", "-key", at(`${name}.key`), "-subj", `/CN=${name}`, "-out", at(`${name}.csr`));
    const above = names[index - 1];
    run(
      ...["x509", "-req", "-in", at(`${name}.csr`), "-days", "1", "-out", at(`${name}.pem`)],
      ...["-extfile", at(name === "service" ? "leaf.ext" : "ca.ext")],
      ...(above
        ? ["-CA", at(`${above}.pem`), "-CAkey", at(`${above}.key`), "-CAcreateserial"]
        : ["-signkey", at(`${name}.key`)]),
    );
  }
  const pems = names.map((name) => readFileSync(at(`${name}.pem`), "utf8").trim());
  rmSync(dir, { recursive: true });
  return pems as [string, string, string, string];
}

const [root, organization, environment, service] = makeChain();
const names = (chain: string) =>
  splitCertificates(chain).map((pem) => new X509Certificate(pem).subject.replace("CN=", ""));

test("follows the signatures, whatever order the authorities come in", () => {
  const known = [organization, root, environment].join("\n");
  expect(names(chainOf(service, known))).toEqual(["service", "environment", "organization", "root"]);
});

test("leaves out authorities that didn't sign it", () => {
  expect(names(chainOf(environment, [environment, root, organization].join("\n")))).toEqual([
    "environment",
    "organization",
    "root",
  ]);
});

test("stops where an authority is missing", () => {
  expect(names(chainOf(service, root))).toEqual(["service"]);
  expect(chainOf("", root)).toBe("");
});
