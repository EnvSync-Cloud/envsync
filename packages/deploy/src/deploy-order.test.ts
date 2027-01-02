import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

function blockAfter(source: string, marker: string): string {
	const at = source.indexOf(marker);
	if (at < 0) throw new Error(`missing marker: ${marker}`);
	const open = source.indexOf("{", at);
	let depth = 0;
	for (let i = open; i < source.length; i += 1) {
		const char = source[i];
		if (char === "{") depth += 1;
		else if (char === "}") {
			depth -= 1;
			if (depth === 0) return source.slice(open + 1, i);
		}
	}
	throw new Error(`unclosed block after ${marker}`);
}

describe("cmdDeploy rolling convergence placement", () => {
	const source = readFileSync(path.join(import.meta.dir, "cli.ts"), "utf8");
	const deploy = blockAfter(source, "async function cmdDeploy(");

	test("an API upgrade waits inside the candidate try before promotion and snapshot removal", () => {
		const candidate = blockAfter(deploy, "try {");
		const migrate = candidate.indexOf("runMiniKmsMigrate(config, renderHelpers.buildRuntimeEnv(config, candidateState))");
		const wait = candidate.indexOf("waitForRequestedRollingServices(config)");
		const promote = candidate.indexOf("createPromotedApiDeploymentState(config, candidateState)");
		const promoted = candidate.indexOf("promoted = true");
		const snapshot = candidate.lastIndexOf("removeSealedSnapshot(snapshotPath)");
		expect(migrate).toBeGreaterThan(-1);
		expect(wait).toBeGreaterThan(migrate);
		expect(promote).toBeGreaterThan(wait);
		expect(promoted).toBeGreaterThan(promote);
		expect(snapshot).toBeGreaterThan(promoted);
	});

	test("promotion redeploys the stack so MCP and the dashboard follow the new active slot", () => {
		const candidate = blockAfter(deploy, "try {");
		const promote = candidate.indexOf("createPromotedApiDeploymentState(config, candidateState)");
		const write = candidate.indexOf("writeDeployArtifacts(config, currentState)");
		const redeploy = candidate.indexOf('deployActiveImages(config, currentState.deployment, "promoted")');
		const promoted = candidate.indexOf("promoted = true");
		expect(write).toBeGreaterThan(promote);
		expect(redeploy).toBeGreaterThan(write);
		expect(promoted).toBeGreaterThan(redeploy);
	});

	test("rollback recovery waits before it reports that the previous release was restored", () => {
		const recovery = blockAfter(deploy, "} catch (error) {");
		const redeploy = recovery.indexOf("deployRenderedStack(config, \"rollback recovery\")");
		const wait = recovery.indexOf("waitForRequestedRollingServices(config)");
		const notConverged = recovery.indexOf("rollback recovery did not converge");
		const apiWait = recovery.indexOf("waitForApiSlotHealthy(config, recoveredState.deployment.active_slot)");
		const snapshot = recovery.indexOf("removeSealedSnapshot(snapshotPath)");
		const restored = recovery.indexOf("Previous release was restored");
		expect(redeploy).toBeGreaterThan(-1);
		expect(wait).toBeGreaterThan(redeploy);
		expect(notConverged).toBeGreaterThan(wait);
		expect(apiWait).toBeGreaterThan(notConverged);
		expect(snapshot).toBeGreaterThan(apiWait);
		expect(restored).toBeGreaterThan(snapshot);
	});

	test("upgrade render ensures a flagsmith db password before the stack is rendered", () => {
		const upgrade = blockAfter(source, "async function cmdUpgrade(");
		expect(upgrade).toContain("await cmdDeploy()");
		const deploy = blockAfter(source, "async function cmdDeploy(");
		expect(deploy).toContain("writeDeployArtifacts(config, originalState)");
		const write = blockAfter(source, "function writeDeployArtifacts(");
		const ensure = write.indexOf("ensureFlagsmithDbPassword");
		const render = write.indexOf("renderHelpers.renderStack");
		expect(ensure).toBeGreaterThan(-1);
		expect(render).toBeGreaterThan(ensure);
	});

	test("a failed API migration aborts the upgrade before the slot is promoted", () => {
		const candidate = blockAfter(deploy, "try {");
		const latest = candidate.indexOf('["latest"]');
		const failure = candidate.indexOf("apiMigrationCommandFailure");
		const stalled = candidate.indexOf("pendingMigrationWhileHeadUnchanged");
		const promote = candidate.indexOf("createPromotedApiDeploymentState");
		expect(latest).toBeGreaterThan(-1);
		expect(failure).toBeGreaterThan(latest);
		expect(stalled).toBeGreaterThan(failure);
		expect(promote).toBeGreaterThan(stalled);
		const recovery = blockAfter(deploy, "} catch (error) {");
		expect(recovery).toContain("Rolling schema back");
		expect(recovery.indexOf("deployRenderedStack(config, \"rollback recovery\")")).toBeGreaterThan(-1);
	});

	test("the steady path deploys, migrates, then waits", () => {
		const steady = blockAfter(deploy, "if (!promoted) {");
		const deployAt = steady.indexOf("deployRenderedStack(config, \"steady\")");
		const migrate = steady.indexOf("runMiniKmsMigrate(config, renderHelpers.buildRuntimeEnv(config, currentState))");
		const wait = steady.indexOf("waitForRequestedRollingServices(config)");
		expect(deployAt).toBeGreaterThan(-1);
		expect(migrate).toBeGreaterThan(deployAt);
		expect(wait).toBeGreaterThan(migrate);
		const steadyEnd = deploy.indexOf(steady) + steady.length;
		const beforeReplicaWait = deploy.slice(steadyEnd, deploy.indexOf("waitForHealthyServices(config, ["));
		expect(beforeReplicaWait).not.toContain("waitForRequestedRollingServices");
		expect(beforeReplicaWait).not.toContain("runMiniKmsMigrate");
	});
});

describe("normalizeConfig atrium pin on deploy vs upgrade", () => {
	const source = readFileSync(path.join(import.meta.dir, "cli.ts"), "utf8");

	test("plain deploy resolves atrium through resolvePinnedAtriumImage so official tags stay persisted", () => {
		const normalize = blockAfter(source, "function normalizeConfig(");
		expect(normalize).toContain("atrium: renderHelpers.resolvePinnedAtriumImage(raw.images?.atrium, derivedImages.atrium)");
		expect(normalize).not.toContain("atrium: raw.images?.atrium || derivedImages.atrium");
	});

	test("upgrade overwrites images from versionedImages which includes the current atrium pin", () => {
		const upgrade = blockAfter(source, "async function cmdUpgrade(");
		expect(upgrade).toContain("...versionedImages(desiredVersion");
		const versioned = blockAfter(source, "function versionedImages(");
		expect(versioned).toContain("atrium: renderHelpers.ATRIUM_IMAGE");
	});
});

describe("hosted swarm dashboard wiring", () => {
	const source = readFileSync(path.join(import.meta.dir, "cli.ts"), "utf8");

	test("deploy.yaml deployment_mode is parsed and explicit values override deploy.env", () => {
		const normalize = blockAfter(source, "function normalizeConfig(");
		expect(normalize).toContain("renderHelpers.parseDeploymentMode(rawDeploymentMode)");
		const write = blockAfter(source, "function writeDeployArtifacts(");
		expect(write).toContain("runtimeEnv.ENVSYNC_DEPLOYMENT_MODE = config.deployment_mode");
		expect(write).toContain("renderHelpers.renderTraefikDynamicConfig(config, generated, runtimeEnv)");
	});

	test("upgrade and deploy do not gate health on the hosted dashboard and remove only that service", () => {
		const deploy = blockAfter(source, "async function cmdDeploy(");
		expect(deploy).toContain("deployReplicaGateLabels");
		expect(deploy).toContain("removeHostedSwarmWeb(config)");
		const recovery = blockAfter(deploy, "} catch (error) {");
		const redeploy = recovery.indexOf('deployRenderedStack(config, "rollback recovery")');
		const remove = recovery.indexOf("removeHostedSwarmWeb(config)");
		expect(remove).toBeGreaterThan(redeploy);
		const upgrade = blockAfter(source, "async function cmdUpgrade(");
		expect(upgrade).toContain("await cmdDeploy()");
		const removal = blockAfter(source, "function removeHostedSwarmWeb(");
		expect(removal).toContain("planHostedWebRemoval");
		expect(removal).toContain('["service", "rm", plan.service]');
		expect(removal).not.toContain("docker service ls");
		expect(removal).toContain("swarmRendersDashboard");
	});

	test("rollback follows the slot image list and does not wait on a removed dashboard", () => {
		const rollback = blockAfter(source, "async function cmdRollback(");
		expect(rollback).toContain('deployActiveImages(config, rollbackState.deployment, "rollback")');
		expect(rollback).not.toContain("waitForServiceImage");
		expect(rollback).not.toContain("envsync_envsync_web");
		const images = blockAfter(source, "function deployActiveImages(");
		expect(images).toContain("slotFollowServices");
		expect(images).toContain("removeHostedSwarmWeb(config)");
		expect(images).not.toContain('waitForServiceImage(config, "envsync_web"');
		const promote = blockAfter(source, "async function cmdPromote(");
		expect(promote).toContain("deployActiveImages");
		expect(promote).not.toContain("waitForServiceImage");
	});
});
