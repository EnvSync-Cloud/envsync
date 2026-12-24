import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "bun:test";
import { parse } from "yaml";

const root = path.resolve(import.meta.dir, "../../..");

describe("production compose hygiene", () => {
	test("does not mount committed miniKMS development PEMs", () => {
		const compose = readFileSync(path.join(root, "docker-compose.prod.yaml"), "utf8");
		expect(compose).not.toMatch(/docker\/minikms\/[^:\s]+\.dev\.pem/);
	});

	test("deploy guide does not exclude Hosted from the public deploy CLI in the edition table", () => {
		const guide = readFileSync(path.join(root, "DEPLOY.md"), "utf8");
		expect(guide).not.toContain("not public deploy CLI");
	});

	test("fixture prod-compose-auxiliary-postgres-healthchecks: service_healthy where a healthcheck exists", () => {
		const compose = readFileSync(path.join(root, "docker-compose.prod.yaml"), "utf8");
		expect(compose).toContain('pg_isready -h 127.0.0.1 -U ${POSTGRES_USER:-postgres}');
		expect(compose).toContain('start_period: 90s');
		expect(compose).toContain('pg_isready -h 127.0.0.1 -U atrium');
		expect(compose).toContain('pg_isready -h 127.0.0.1 -U openfga');
		expect(compose).toContain("pg_isready -h 127.0.0.1 -U ${MINIKMS_DB_USER:-postgres}");
		expect(compose).toMatch(/postgres:\n\s+condition: service_healthy/);
		expect(compose).toMatch(/redis:\n\s+condition: service_healthy/);
		expect(compose).toMatch(/atrium_db:\n\s+condition: service_healthy/);
		expect(compose).toMatch(/openfga_db:\n\s+condition: service_healthy/);
		expect(compose).toMatch(/minikms_db:\n\s+condition: service_healthy/);
		expect(compose).toMatch(/rustfs:\n\s+condition: service_started/);
		expect(compose).toMatch(/openfga:\n\s+condition: service_started/);
		expect(compose).toMatch(/minikms:\n\s+condition: service_started/);
		const renderSource = readFileSync(path.join(root, "packages/deploy/src/render.ts"), "utf8");
		expect(renderSource).not.toContain("depends_on");
	});

	test("fixture: prod-config-unchanged", () => {
		const prod = readFileSync(path.join(root, "docker-compose.prod.yaml"), "utf8");
		const dev = readFileSync(path.join(root, "docker-compose.yaml"), "utf8");
		expect(prod).not.toContain("MINIKMS_DPOP_");
		expect(dev).not.toContain("MINIKMS_DPOP_");
	});

	test("prod compose interpolates hybrid KEM mode with default off", () => {
		const prod = readFileSync(path.join(root, "docker-compose.prod.yaml"), "utf8");
		expect(prod).toContain("MINIKMS_HYBRID_KEM_MODE: ${MINIKMS_HYBRID_KEM_MODE:-off}");
	});

	test("prod env example pins current Atrium and documents hybrid KEM", () => {
		const example = readFileSync(path.join(root, ".env.prod.example"), "utf8");
		expect(example).not.toContain("ghcr.io/bravo68web/atrium:");
		expect(example).toContain("ATRIUM_IMAGE=ghcr.io/envsync-cloud/atrium:0.2.0-rc.26");
		expect(example).toContain("MINIKMS_HYBRID_KEM_MODE=off");
	});

	test("hosted production upgrade preserves hybrid KEM on miniKMS", () => {
		const remote = readFileSync(path.join(root, ".github/scripts/production-upgrade-remote.sh"), "utf8");
		const executable = remote
			.split("\n")
			.filter(line => {
				const trimmed = line.trim();
				return trimmed.length > 0 && !trimmed.startsWith("#");
			});
		const setEnvAt = executable.findIndex(line =>
			line.trim() === "envsync-deploy-enterprise set-env MINIKMS_HYBRID_KEM_MODE on --force",
		);
		const upgradeAt = executable.findIndex(line =>
			/^envsync-deploy-enterprise upgrade /.test(line.trim()),
		);
		expect(setEnvAt).toBeGreaterThan(-1);
		expect(upgradeAt).toBeGreaterThan(-1);
		expect(setEnvAt).toBeGreaterThan(upgradeAt);

		const updateStart = executable.findIndex(line => line.trim().startsWith("docker service update"));
		expect(updateStart).toBeGreaterThan(-1);
		const updateLines = [executable[updateStart]];
		for (let i = updateStart; executable[i]?.trimEnd().endsWith("\\"); i += 1) {
			updateLines.push(executable[i + 1]);
		}
		const update = updateLines.join("\n");
		expect(update).toContain('--env-add "MINIKMS_HYBRID_KEM_MODE=on"');
		expect(update).toMatch(/"\$service"\s*$/);
		expect(update).not.toContain("docker service ls");
	});

	test("hosted production upgrade updates only the target stack miniKMS service", () => {
		const remote = readFileSync(path.join(root, ".github/scripts/production-upgrade-remote.sh"), "utf8");
		expect(remote).not.toMatch(/awk '\/_minikms\$\//);
		const executable = remote
			.split("\n")
			.filter(line => {
				const trimmed = line.trim();
				return trimmed.length > 0 && !trimmed.startsWith("#");
			})
			.join("\n");
		expect(executable).toContain('service="${stack_name}_minikms"');
		expect(executable).toContain("docker service inspect");
		expect(executable).toContain("ENVSYNC_STACK_NAME");
	});

	test("fixture prod-compose-log-rotation: every service bounds its json-file logs", () => {
		const compose = parse(readFileSync(path.join(root, "docker-compose.prod.yaml"), "utf8")) as {
			services: Record<string, { logging?: { driver?: string; options?: Record<string, string> } }>;
		};
		const offenders = Object.entries(compose.services).filter(([, service]) => {
			const logging = service.logging;
			return (
				logging?.driver !== "json-file" ||
				logging?.options?.["max-size"] !== "10m" ||
				logging?.options?.["max-file"] !== "3"
			);
		});
		expect(offenders).toEqual([]);
	});
});
