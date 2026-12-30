import { spawn } from "node:child_process";

import { tokenVaultExecEnabled } from "./token-vault.contract";

const EXEC_TIMEOUT_MS = 4000;

export type ChildRunResult = {
	code: number;
	stdout: string;
	stderr: string;
};

/**
 * Spawn on this API host. PATH plus one env var, or stdin. SIGKILL after 4000ms.
 * Laptop exec is `envsync broker --access <NAME> run`.
 */
export function runReferenceChild(input: {
	command: string[];
	envName: string;
	value: string;
	useStdin: boolean;
}): Promise<ChildRunResult> {
	if (!tokenVaultExecEnabled()) {
		return Promise.reject(new Error("Token vault execution is disabled."));
	}
	const env: NodeJS.ProcessEnv = {};
	if (process.env.PATH) env.PATH = process.env.PATH;
	if (!input.useStdin) {
		env[input.envName] = input.value;
	}

	return new Promise((resolve, reject) => {
		const child = spawn(input.command[0]!, input.command.slice(1), {
			env,
			stdio: ["pipe", "pipe", "pipe"],
		});
		const stdout: Buffer[] = [];
		const stderr: Buffer[] = [];
		let settled = false;
		const finish = (fn: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			fn();
		};
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
		}, EXEC_TIMEOUT_MS);

		child.stdout?.on("data", chunk => stdout.push(Buffer.from(chunk)));
		child.stderr?.on("data", chunk => stderr.push(Buffer.from(chunk)));
		child.on("error", error => {
			finish(() => reject(error));
		});
		child.on("close", code => {
			finish(() =>
				resolve({
					code: code ?? 1,
					stdout: Buffer.concat(stdout).toString("utf8"),
					stderr: Buffer.concat(stderr).toString("utf8"),
				}),
			);
		});

		if (input.useStdin) {
			child.stdin?.end(input.value);
		} else {
			child.stdin?.end();
		}
	});
}
