#!/usr/bin/env bun

import { parseFlagsmithBackfillArgs } from "../src/services/flagsmith-tenant-backfill-args";

const parsed = parseFlagsmithBackfillArgs(process.argv.slice(2));
if (!parsed.ok) {
	if (parsed.exitCode === 0) console.log(parsed.error);
	else console.error(parsed.error);
	process.exit(parsed.exitCode);
}

const { runFlagsmithTenantBackfill } = await import("../src/services/flagsmith-tenant-backfill");
const result = await runFlagsmithTenantBackfill(parsed.options);
for (const line of result.lines) console.log(line);
process.exit(result.exitCode);
