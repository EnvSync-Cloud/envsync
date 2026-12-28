export type ApiMigrationCommandResult = {
	ok?: boolean;
	currentHead?: string | null;
	results?: unknown;
	executedMigrations?: Array<{ name: string; executedAt: string | null }>;
};

export function migrationResultError(results: unknown): string | null {
	if (!results || typeof results !== "object" || !("error" in results)) {
		return null;
	}
	const error = (results as { error?: unknown }).error;
	if (error == null) return null;
	if (typeof error === "string") {
		const trimmed = error.trim();
		return trimmed.length > 0 ? trimmed : null;
	}
	if (typeof error === "object") {
		const message = (error as { message?: unknown }).message;
		if (typeof message === "string" && message.trim()) return message.trim();
		return "API migration returned an error without a message";
	}
	const text = String(error).trim();
	return text.length > 0 ? text : null;
}

export function apiMigrationCommandFailure(response: ApiMigrationCommandResult): string | null {
	const resultError = migrationResultError(response.results);
	if (response.ok === false) {
		return resultError ?? "API migration command reported ok: false";
	}
	return resultError;
}

export function pendingMigrationWhileHeadUnchanged(input: {
	beforeHead: string | null | undefined;
	afterHead: string | null | undefined;
	executedMigrations?: Array<{ name: string; executedAt: string | null }> | null;
}): string | null {
	const beforeHead = input.beforeHead ?? null;
	const afterHead = input.afterHead ?? null;
	if (beforeHead !== afterHead) return null;
	const migrations = input.executedMigrations ?? [];
	const executed = migrations.filter(migration => migration.executedAt).length;
	const pending = migrations.length - executed;
	if (pending <= 0) return null;
	return `API migration head stayed at ${afterHead ?? "none"} but ${pending} migration file(s) on disk are not executed (${executed} executed, ${migrations.length} on disk)`;
}

export function migrationProcessFailure(input: {
	status: number | null;
	stdout: string;
	stderr: string;
	parsed: ApiMigrationCommandResult | null;
	parseError?: string | null;
	args: string[];
}): string | null {
	if (input.status === 0) return null;
	const parsedFailure = input.parsed ? apiMigrationCommandFailure(input.parsed) : null;
	const detail = parsedFailure
		?? (input.stderr.trim() || input.stdout.trim() || input.parseError || `exit ${input.status ?? "unknown"}`);
	return `API migration ${input.args.join(" ")} failed: ${detail}`;
}
