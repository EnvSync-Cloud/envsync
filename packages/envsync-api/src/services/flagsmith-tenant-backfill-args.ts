export type FlagsmithBackfillOptions = {
	dryRun: boolean;
	batchSize: number;
	delayMs: number;
	/** Null scans every tenant. */
	orgId: string | null;
	afterOrgId: string | null;
};

const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_DELAY_MS = 200;
const MAX_BATCH_SIZE = 500;
const MAX_DELAY_MS = 60_000;
const ORG_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const HELP = [
	"Usage: bun run flagsmith:backfill [--dry-run] [--apply] [--org-id UUID] [--batch-size N] [--delay-ms N] [--rps N] [--after-org ID]",
	"",
	"Reads existing organisations and their current plan from the database and",
	"syncs Flagsmith identities + traits (plan, org_id, org_slug, org_name).",
	"Does not change the stored plan. Identities then match Developer / Pro / Enterprise segments.",
	"Default is dry-run. --apply writes to Flagsmith. Never run --apply against production from CI.",
	`--batch-size   default ${DEFAULT_BATCH_SIZE}, maximum ${MAX_BATCH_SIZE}`,
	`--delay-ms     default ${DEFAULT_DELAY_MS}. Gap between Flagsmith admin requests. 0 disables it.`,
	"--rps          requests per second cap. With --delay-ms, the slower rate is used.",
	"--org-id       one EnvSync tenant id",
	"--after-org    start after this tenant id in ascending id order",
].join("\n");

export function parseFlagsmithBackfillArgs(
	argv: string[],
): { ok: true; options: FlagsmithBackfillOptions } | { ok: false; exitCode: number; error: string } {
	let dryRun = true;
	let batchSize = DEFAULT_BATCH_SIZE;
	let delayMs = DEFAULT_DELAY_MS;
	let delayExplicit = false;
	let rps: number | null = null;
	let orgId: string | null = null;
	let afterOrgId: string | null = null;
	const seen = new Set<string>();

	const take = (index: number): string | null => {
		const value = argv[index + 1];
		if (!value || value.startsWith("--")) return null;
		return value;
	};

	for (let index = 0; index < argv.length; index += 1) {
		const flag = argv[index];
		if (!flag || !flag.startsWith("--")) {
			return { ok: false, exitCode: 1, error: "Unexpected argument. Pass --help for usage." };
		}
		if (seen.has(flag)) return { ok: false, exitCode: 1, error: `${flag} was passed more than once` };
		seen.add(flag);
		if (flag === "--help") return { ok: false, exitCode: 0, error: HELP };
		if (flag === "--dry-run") {
			dryRun = true;
			continue;
		}
		if (flag === "--apply") {
			dryRun = false;
			continue;
		}
		const value = take(index);
		if (value === null) return { ok: false, exitCode: 1, error: `${flag} needs a value` };
		index += 1;
		if (flag === "--batch-size") {
			if (!/^\d+$/.test(value)) return { ok: false, exitCode: 1, error: "--batch-size must be a whole number" };
			batchSize = Number(value);
			if (batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
				return { ok: false, exitCode: 1, error: `--batch-size must be from 1 to ${MAX_BATCH_SIZE}` };
			}
			continue;
		}
		if (flag === "--delay-ms") {
			if (!/^\d+$/.test(value)) return { ok: false, exitCode: 1, error: "--delay-ms must be a whole number" };
			delayMs = Number(value);
			delayExplicit = true;
			if (delayMs > MAX_DELAY_MS) {
				return { ok: false, exitCode: 1, error: `--delay-ms must be from 0 to ${MAX_DELAY_MS}` };
			}
			continue;
		}
		if (flag === "--rps") {
			if (!/^\d+(\.\d+)?$/.test(value)) return { ok: false, exitCode: 1, error: "--rps must be a positive number" };
			rps = Number(value);
			if (rps <= 0) return { ok: false, exitCode: 1, error: "--rps must be greater than 0" };
			continue;
		}
		if (flag === "--org-id" || flag === "--org") {
			if (!ORG_ID.test(value)) return { ok: false, exitCode: 1, error: `${flag} is not a valid organisation id` };
			orgId = value;
			continue;
		}
		if (flag === "--after-org") {
			if (!ORG_ID.test(value)) return { ok: false, exitCode: 1, error: "--after-org is not a valid organisation id" };
			afterOrgId = value;
			continue;
		}
		return { ok: false, exitCode: 1, error: `Unknown flag ${flag}. Pass --help for usage.` };
	}

	if (seen.has("--dry-run") && seen.has("--apply")) {
		return { ok: false, exitCode: 1, error: "Pass either --dry-run or --apply, not both." };
	}
	if (rps != null) {
		const fromRps = Math.ceil(1000 / rps);
		delayMs = delayExplicit ? Math.max(delayMs, fromRps) : fromRps;
	}

	return { ok: true, options: { dryRun, batchSize, delayMs, orgId, afterOrgId } };
}
