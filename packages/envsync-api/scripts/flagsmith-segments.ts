#!/usr/bin/env bun

import { parseFlagsmithSegmentArgs } from "../src/services/flagsmith-segment-sync-args";

const parsed = parseFlagsmithSegmentArgs(process.argv.slice(2));
if (!parsed.ok) {
	if (parsed.exitCode === 0) console.log(parsed.error);
	else console.error(parsed.error);
	process.exit(parsed.exitCode);
}

const { runFlagsmithSegmentSync } = await import("../src/services/flagsmith-segment-sync");
const result = await runFlagsmithSegmentSync(parsed.options);
for (const line of result.lines) console.log(line);
process.exit(result.exitCode);
