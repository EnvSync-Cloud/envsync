import {
	DEFAULT_MIGRATION_TABLE,
	Migrator,
	sql,
	type Kysely,
	type Migration,
	type MigrationProvider,
	type MigrationResult,
	type MigrationResultSet,
} from "kysely";

/**
 * Kysely 0.28 runs every pending migration inside one transaction when the
 * dialect supports transactional DDL. Postgres rejects `CREATE INDEX
 * CONCURRENTLY` in that transaction. A migration module opts out by exporting
 * `disableTransactions = true`. FileMigrationProvider keeps that export on the
 * module object Kysely returns from `getMigrations()`.
 *
 * Those migrations run on a pooled connection in autocommit, under the same
 * session advisory lock id Kysely's Postgres adapter uses for
 * `pg_advisory_xact_lock`, so they cannot overlap a transactional migration.
 * `statement_timeout` is cleared for the session and restored before the
 * connection goes back to the pool. A server-side timeout would abort
 * `CREATE INDEX CONCURRENTLY` and leave an invalid index.
 */
const MIGRATION_ADVISORY_LOCK_ID = BigInt("3853314791062309107");

/**
 * `20261230120000_audit_outbox` sorts before `20261230120000_hot_path_indexes`.
 * Kysely requires every new name to sort after the latest executed migration.
 * A database that already applied the hot-path migration (the lower stack PR)
 * cannot take the outbox file until that row exists and sorts with the hot-path
 * row. Copying the hot-path timestamp makes the equal-timestamp name order
 * `audit_outbox`, then `hot_path_indexes`, which matches the file order.
 * Databases that already recorded the outbox name are left untouched.
 */
export const AUDIT_OUTBOX_MIGRATION = "20261230120000_audit_outbox";
export const HOT_PATH_INDEXES_MIGRATION = "20261230120000_hot_path_indexes";

export function needsLegacyAuditOutboxBackfill(
	fileNames: readonly string[],
	executedNames: readonly string[],
): boolean {
	if (!fileNames.includes(AUDIT_OUTBOX_MIGRATION) || !fileNames.includes(HOT_PATH_INDEXES_MIGRATION)) {
		return false;
	}
	if (!executedNames.includes(HOT_PATH_INDEXES_MIGRATION) || executedNames.includes(AUDIT_OUTBOX_MIGRATION)) {
		return false;
	}
	return AUDIT_OUTBOX_MIGRATION.localeCompare(HOT_PATH_INDEXES_MIGRATION) < 0;
}

type MigrationInfoLike = {
	name: string;
	executedAt?: Date;
	migration: Migration;
};

type NoMigrations = { readonly __noMigrations__: true };

export function migrationDisablesTransactions(migration: Migration): boolean {
	return "disableTransactions" in migration
		&& (migration as Migration & { disableTransactions?: boolean }).disableTransactions === true;
}

export function pendingUpNames(
	infos: ReadonlyArray<{ name: string; executedAt?: Date }>,
	target: string | null,
	maxSteps: number | null,
): string[] {
	const pending = infos.filter(info => !info.executedAt).map(info => info.name);
	let selected = pending;
	if (target) {
		const pendingIndex = pending.indexOf(target);
		if (pendingIndex < 0) {
			throw new Error(`migration "${target}" isn't executed or pending`);
		}
		selected = pending.slice(0, pendingIndex + 1);
	}
	if (maxSteps != null && Number.isFinite(maxSteps)) {
		selected = selected.slice(0, maxSteps);
	}
	return selected;
}

export async function runUpNames(
	names: readonly string[],
	disablesTransactions: (name: string) => boolean,
	migrateTo: (name: string) => Promise<MigrationResultSet>,
	runOutside: (name: string) => Promise<void>,
): Promise<MigrationResultSet> {
	const results: MigrationResult[] = [];
	let index = 0;
	while (index < names.length) {
		const name = names[index];
		if (!name) break;
		if (disablesTransactions(name)) {
			try {
				await runOutside(name);
				results.push({ migrationName: name, direction: "Up", status: "Success" });
			} catch (error) {
				results.push({ migrationName: name, direction: "Up", status: "Error" });
				for (const skipped of names.slice(index + 1)) {
					results.push({ migrationName: skipped, direction: "Up", status: "NotExecuted" });
				}
				return { error, results };
			}
			index += 1;
			continue;
		}

		let end = index;
		while (end < names.length && !disablesTransactions(names[end] ?? "")) end += 1;
		const target = names[end - 1];
		if (!target) break;
		const response = await migrateTo(target);
		if (response.results) results.push(...response.results);
		if (response.error) {
			for (const skipped of names.slice(end)) {
				results.push({ migrationName: skipped, direction: "Up", status: "NotExecuted" });
			}
			return { error: response.error, results };
		}
		index = end;
	}
	return { results };
}

/**
 * Same checks Kysely runs before migrateToLatest. `getMigrations()` omits
 * executed rows whose files are gone, so a runner that only looks at that
 * list would report "up to date" on a corrupted history.
 */
export function migrationHistoryError(fileNames: readonly string[], executedNames: readonly string[]): string | null {
	const files = [...fileNames].sort((left, right) => left.localeCompare(right));
	for (const executed of executedNames) {
		if (!files.includes(executed)) {
			return `corrupted migrations: previously executed migration ${executed} is missing`;
		}
	}
	for (let index = 0; index < executedNames.length; index += 1) {
		if (files[index] !== executedNames[index]) {
			return `corrupted migrations: expected previously executed migration ${executedNames[index]} to be at index ${index} but ${files[index]} was found in its place. New migrations must always have a name that comes alphabetically after the last executed migration.`;
		}
	}
	return null;
}

function withAuditOutboxBackfill(backfilled: boolean, result: MigrationResultSet): MigrationResultSet {
	if (!backfilled) return result;
	return {
		...result,
		results: [
			{ migrationName: AUDIT_OUTBOX_MIGRATION, direction: "Up", status: "Success" },
			...(result.results ?? []),
		],
	};
}

export class TransactionAwareMigrator {
	readonly #db: Kysely<any>;
	readonly #provider: MigrationProvider;
	readonly #stock: Migrator;

	constructor(db: Kysely<any>, provider: MigrationProvider) {
		this.#db = db;
		this.#provider = provider;
		this.#stock = new Migrator({ db, provider });
	}

	getMigrations() {
		return this.#stock.getMigrations();
	}

	async migrateToLatest(): Promise<MigrationResultSet> {
		try {
			const backfilled = await this.#reconcileLegacyAuditOutbox();
			const history = await this.#historyError();
			if (history) return { error: new Error(history) };
			return withAuditOutboxBackfill(backfilled, await this.#applyUp(null, null));
		} catch (error) {
			return { error };
		}
	}

	async migrateUp(): Promise<MigrationResultSet> {
		try {
			const backfilled = await this.#reconcileLegacyAuditOutbox();
			const history = await this.#historyError();
			if (history) return { error: new Error(history) };
			return withAuditOutboxBackfill(backfilled, await this.#applyUp(null, 1));
		} catch (error) {
			return { error };
		}
	}

	async migrateDown(): Promise<MigrationResultSet> {
		try {
			const backfilled = await this.#reconcileLegacyAuditOutbox();
			const history = await this.#historyError();
			if (history) return { error: new Error(history) };
			return withAuditOutboxBackfill(backfilled, await this.#applyDown(1));
		} catch (error) {
			return { error };
		}
	}

	async migrateTo(target: string | NoMigrations): Promise<MigrationResultSet> {
		try {
			const backfilled = await this.#reconcileLegacyAuditOutbox();
			const history = await this.#historyError();
			if (history) return { error: new Error(history) };
			if (isNoMigrations(target)) {
				return withAuditOutboxBackfill(backfilled, await this.#applyDown(Number.POSITIVE_INFINITY));
			}
			const infos = await this.#stock.getMigrations();
			if (!infos.some(info => info.name === target)) {
				return { error: new Error(`migration "${target}" doesn't exist`) };
			}
			const executed = infos.filter(info => info.executedAt);
			const executedIndex = executed.findIndex(info => info.name === target);
			if (executedIndex !== -1) {
				return withAuditOutboxBackfill(backfilled, await this.#applyDown(executed.length - executedIndex - 1));
			}
			return withAuditOutboxBackfill(backfilled, await this.#applyUp(target, null));
		} catch (error) {
			return { error };
		}
	}

	async #applyUp(target: string | null, maxSteps: number | null): Promise<MigrationResultSet> {
		const infos = await this.#stock.getMigrations();
		const names = pendingUpNames(infos, target, maxSteps);
		const byName = new Map(infos.map(info => [info.name, info]));
		return runUpNames(
			names,
			name => {
				const info = byName.get(name);
				return info ? migrationDisablesTransactions(info.migration) : false;
			},
			name => this.#stock.migrateTo(name),
			async name => {
				const info = byName.get(name);
				if (!info) throw new Error(`migration "${name}" doesn't exist`);
				await this.#runOutside(info, "up");
			},
		);
	}

	async #applyDown(step: number): Promise<MigrationResultSet> {
		const results: MigrationResult[] = [];
		for (let index = 0; index < step; index += 1) {
			const infos = await this.#stock.getMigrations();
			const last = infos.filter(info => info.executedAt).at(-1);
			if (!last) break;
			if (!migrationDisablesTransactions(last.migration)) {
				const response = await this.#stock.migrateDown();
				if (response.results) results.push(...response.results);
				if (response.error) return { error: response.error, results };
				if (!response.results?.length) break;
				if (response.results.every(result => result.status === "NotExecuted")) break;
				continue;
			}
			if (!last.migration.down) {
				results.push({ migrationName: last.name, direction: "Down", status: "NotExecuted" });
				break;
			}
			try {
				await this.#runOutside(last, "down");
				results.push({ migrationName: last.name, direction: "Down", status: "Success" });
			} catch (error) {
				results.push({ migrationName: last.name, direction: "Down", status: "Error" });
				return { error, results };
			}
		}
		return { results };
	}

	async #runOutside(info: MigrationInfoLike, direction: "up" | "down"): Promise<void> {
		await this.#db.connection().execute(async connection => {
			let locked = false;
			let changedTimeout = false;
			let previousTimeout = "0";
			try {
				await sql`select pg_advisory_lock(${sql.lit(MIGRATION_ADVISORY_LOCK_ID)})`.execute(connection);
				locked = true;
				const current = await sql<{ statement_timeout: string }>`
					select current_setting('statement_timeout') as statement_timeout
				`.execute(connection);
				previousTimeout = current.rows[0]?.statement_timeout ?? "0";
				await sql`select set_config('statement_timeout', '0', false)`.execute(connection);
				changedTimeout = true;
				await this.#ensureMigrationTable(connection);
				const recorded = await this.#isRecorded(connection, info.name);
				if (direction === "up") {
					if (recorded) return;
					await info.migration.up(connection);
					await sql`
						insert into ${sql.table(DEFAULT_MIGRATION_TABLE)} (name, timestamp)
						values (${info.name}, ${new Date().toISOString()})
					`.execute(connection);
					return;
				}
				if (!recorded || !info.migration.down) return;
				await info.migration.down(connection);
				await sql`
					delete from ${sql.table(DEFAULT_MIGRATION_TABLE)}
					where name = ${info.name}
				`.execute(connection);
			} finally {
				try {
					if (changedTimeout) {
						await sql`select set_config('statement_timeout', ${previousTimeout}, false)`.execute(connection);
					}
				} finally {
					if (locked) {
						await sql`select pg_advisory_unlock(${sql.lit(MIGRATION_ADVISORY_LOCK_ID)})`.execute(connection);
					}
				}
			}
		});
	}

	async #reconcileLegacyAuditOutbox(): Promise<boolean> {
		const files = Object.keys(await this.#provider.getMigrations());
		const executed = await this.#executedNames();
		if (!needsLegacyAuditOutboxBackfill(files, executed)) return false;

		const migrations = await this.#provider.getMigrations();
		const audit = migrations[AUDIT_OUTBOX_MIGRATION];
		if (!audit) return false;

		return this.#db.transaction().execute(async connection => {
			await sql`select pg_advisory_xact_lock(${sql.lit(MIGRATION_ADVISORY_LOCK_ID)})`.execute(connection);
			await this.#ensureMigrationTable(connection);
			if (await this.#isRecorded(connection, AUDIT_OUTBOX_MIGRATION)) return false;
			if (!(await this.#isRecorded(connection, HOT_PATH_INDEXES_MIGRATION))) return false;

			const hot = await sql<{ timestamp: string }>`
				select timestamp from ${sql.table(DEFAULT_MIGRATION_TABLE)}
				where name = ${HOT_PATH_INDEXES_MIGRATION}
			`.execute(connection);
			const timestamp = hot.rows[0]?.timestamp;
			if (!timestamp) return false;

			// Same timestamp as the hot-path row. Kysely breaks timestamp ties by name,
			// and `audit_outbox` sorts first, so the recorded order matches the files.
			await audit.up(connection);
			await sql`
				insert into ${sql.table(DEFAULT_MIGRATION_TABLE)} (name, timestamp)
				values (${AUDIT_OUTBOX_MIGRATION}, ${timestamp})
			`.execute(connection);
			return true;
		});
	}

	async #executedNames(): Promise<string[]> {
		const present = await sql<{ reg: string | null }>`
			select to_regclass(${DEFAULT_MIGRATION_TABLE}) as reg
		`.execute(this.#db);
		if (!present.rows[0]?.reg) return [];

		const recorded = await sql<{ name: string; timestamp: string }>`
			select name, timestamp from ${sql.table(DEFAULT_MIGRATION_TABLE)}
		`.execute(this.#db);
		return recorded.rows
			.slice()
			.sort((left, right) => {
				if (left.timestamp === right.timestamp) return left.name.localeCompare(right.name);
				return new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime();
			})
			.map(row => row.name);
	}

	async #historyError(): Promise<string | null> {
		const executed = await this.#executedNames();
		const files = Object.keys(await this.#provider.getMigrations());
		return migrationHistoryError(files, executed);
	}

	async #ensureMigrationTable(connection: Kysely<any>): Promise<void> {
		await sql`
			create table if not exists ${sql.table(DEFAULT_MIGRATION_TABLE)} (
				name varchar(255) primary key,
				timestamp varchar(255) not null
			)
		`.execute(connection);
	}

	async #isRecorded(connection: Kysely<any>, name: string): Promise<boolean> {
		const existing = await sql<{ name: string }>`
			select name from ${sql.table(DEFAULT_MIGRATION_TABLE)} where name = ${name}
		`.execute(connection);
		return existing.rows.length > 0;
	}
}

function isNoMigrations(value: unknown): value is NoMigrations {
	return !!value && typeof value === "object" && (value as NoMigrations).__noMigrations__ === true;
}
