export function formatErrorMessage(error: unknown) {
	if (error instanceof Error) {
		return error.message;
	}
	return String(error);
}

export type MigrationCommandOutcome = {
	ok: boolean;
	results: unknown;
	exitCode: 0 | 1;
};

/**
 * Kysely returns `{ error }` instead of throwing. `Error.message` is not
 * enumerable, so putting that object in JSON drops the text and the deploy
 * CLI sees a successful migrate.
 */
export function migrationCommandOutcome(response: { error?: unknown; results?: unknown }): MigrationCommandOutcome {
	if (response.error) {
		return {
			ok: false,
			results: {
				error: formatErrorMessage(response.error),
				results: response.results ?? [],
			},
			exitCode: 1,
		};
	}
	return {
		ok: true,
		results: response,
		exitCode: 0,
	};
}
