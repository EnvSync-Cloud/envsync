#!/usr/bin/env bun

import { parseAtriumBackfillArgs, runAtriumOrgBackfill } from "../src/services/atrium-org-backfill";

const parsed = parseAtriumBackfillArgs(process.argv.slice(2));
if (!parsed.ok) {
	if (parsed.exitCode === 0) console.log(parsed.error);
	else console.error(parsed.error);
	process.exit(parsed.exitCode);
}

const result = await runAtriumOrgBackfill(parsed.options);
for (const line of result.lines) console.log(line);
process.exit(result.exitCode);
