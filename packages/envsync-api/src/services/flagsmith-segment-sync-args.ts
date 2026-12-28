export type FlagsmithSegmentSyncOptions = {
	dryRun: boolean;
	delayMs: number;
};

const DEFAULT_DELAY_MS = 100;
const MAX_DELAY_MS = 60_000;

const HELP = [
	"Usage: bun run flagsmith:segments [--dry-run] [--apply] [--delay-ms N]",
	"",
	"Idempotent Flagsmith provisioner for plan segments and their feature states.",
	"Keeps Developer Plan, Pro Plan (plan id plus), and Enterprise Plan in sync with plan.catalog.",
	"Default is dry-run. --apply writes to the Flagsmith admin API.",
	"Requires FLAGSMITH_ADMIN_API_KEY and FLAGSMITH_API_URL. Never prints the admin key.",
	`--delay-ms   default ${DEFAULT_DELAY_MS}, gap between Flagsmith admin requests. 0 disables it.`,
].join("\n");

export function parseFlagsmithSegmentArgs(
	argv: string[],
): { ok: true; options: FlagsmithSegmentSyncOptions } | { ok: false; exitCode: number; error: string } {
	let dryRun = true;
	let delayMs = DEFAULT_DELAY_MS;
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
		if (flag === "--delay-ms") {
			if (!/^\d+$/.test(value)) return { ok: false, exitCode: 1, error: "--delay-ms must be a whole number" };
			delayMs = Number(value);
			if (delayMs > MAX_DELAY_MS) {
				return { ok: false, exitCode: 1, error: `--delay-ms must be from 0 to ${MAX_DELAY_MS}` };
			}
			continue;
		}
		return { ok: false, exitCode: 1, error: `Unknown flag ${flag}. Pass --help for usage.` };
	}

	if (seen.has("--dry-run") && seen.has("--apply")) {
		return { ok: false, exitCode: 1, error: "Pass either --dry-run or --apply, not both." };
	}

	return { ok: true, options: { dryRun, delayMs } };
}
