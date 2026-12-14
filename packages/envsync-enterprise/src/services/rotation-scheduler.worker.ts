import { DB } from "envsync-api/ports/db";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";

import { RotationService } from "./rotation.service";

let workerTimer: ReturnType<typeof setInterval> | null = null;
let isWorkerPassRunning = false;

/** Runs due policies within a minute of next_rotation_at. */
const WORKER_INTERVAL_MS = 30_000;

/**
 * Runs every rotation policy that is due and revokes credentials whose dual
 * window has ended. Scheduled rotation needs nobody to call it.
 */
export class RotationSchedulerWorker {
	public static start() {
		if (workerTimer) {
			return;
		}
		workerTimer = setInterval(() => {
			void this.runOnce().catch(error => {
				infoLogs(
					`Rotation scheduler pass failed: ${error instanceof Error ? error.message : String(error)}`,
					LogTypes.ERROR,
					"RotationSchedulerWorker",
				);
			});
		}, WORKER_INTERVAL_MS);
		void this.runOnce().catch(error => {
			infoLogs(
				`Initial rotation scheduler pass failed: ${error instanceof Error ? error.message : String(error)}`,
				LogTypes.ERROR,
				"RotationSchedulerWorker",
			);
		});
	}

	public static stop() {
		if (workerTimer) {
			clearInterval(workerTimer);
			workerTimer = null;
		}
	}

	/** One scheduler pass: due policies first, then the dual-window revokes. */
	public static async runOnce() {
		if (isWorkerPassRunning) {
			return { rotated: [], revoked: [] };
		}
		isWorkerPassRunning = true;
		try {
			const rotated = await this.runDuePolicies();
			const revoked = await RotationService.revokeExpiredCredentials();
			return { rotated, revoked };
		} finally {
			isWorkerPassRunning = false;
		}
	}

	private static async runDuePolicies() {
		const db = await DB.getInstance();
		const now = new Date();
		const due = await db
			.selectFrom("rotation_policies")
			.select(["id", "org_id", "variable_key"])
			.where("enabled", "=", true)
			.where(eb => eb.or([eb("next_rotation_at", "is", null), eb("next_rotation_at", "<=", now)]))
			.limit(50)
			.execute();

		const rotated: { policy_id: string; version: number }[] = [];
		for (const policy of due) {
			try {
				const result = await RotationService.executeRotation(policy.id, policy.org_id, "scheduler");
				rotated.push({ policy_id: policy.id, version: result.version });
			} catch (error) {
				infoLogs(
					`Rotation for policy ${policy.id} failed: ${error instanceof Error ? error.message : String(error)}`,
					LogTypes.ERROR,
					"RotationSchedulerWorker",
				);
			}
		}
		if (rotated.length > 0) {
			infoLogs(`Ran ${rotated.length} due rotation policy(ies)`, LogTypes.LOGS, "RotationSchedulerWorker");
		}
		return rotated;
	}
}
